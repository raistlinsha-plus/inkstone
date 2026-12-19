//! Space-local studio transfer. Each part remains a standard work ZIP. The
//! folder manifest restores relationships across parts and groups shared assets.
use super::*;
const MANIFEST_LIMIT: usize = 16 * 1024 * 1024;
const SCHEMA: &str = "inkstone-studio-v1";

struct Inventory {
    works: Vec<Work>,
    assets: BTreeSet<String>,
    videos: usize,
    pending: usize,
    non_portable: usize,
    issues: Vec<String>,
}

fn inventory(dir: &Path) -> Result<Inventory> {
    let (works, mut issues) = scan::<Work>(dir)?;
    let (images, bad) = scan::<Value>(dir)?;
    issues.extend(bad);
    let (jobs, bad) = scan::<Record>(dir)?;
    issues.extend(bad);
    let mut assets = BTreeSet::new();
    for image in images {
        let id = image["id"].as_str().ok_or(BAD)?;
        if ordinary(&dir.join(format!("{id}.image")), IMAGE_MAX).is_ok()
            && !dir.join(format!("{id}.job")).exists()
        {
            assets.insert(id.to_owned());
        } else {
            issues.push(format!("{id}.image"));
        }
    }
    let mut videos = 0;
    let mut pending = 0;
    let mut non_portable = 0;
    for job in jobs {
        let id = job.run.id;
        match job.run.status.as_str() {
            "downloaded" => {
                if ordinary(&dir.join(format!("{id}.mp4")), VIDEO_MAX).is_ok()
                    && !dir.join(format!("{id}.card")).exists()
                {
                    assets.insert(id);
                    videos += 1;
                } else {
                    issues.push(format!("{id}.mp4"));
                }
            }
            "queued" | "in_progress" | "completed" => pending += 1,
            _ => non_portable += 1,
        }
    }
    // A crash can leave a completed binary without its card or job. It
    // cannot be restored safely without metadata. Report it, never move it.
    for entry in fs::read_dir(dir).map_err(|_| "无法读取创作目录")? {
        let file = entry.map_err(|_| "无法读取创作目录")?;
        let name = file.file_name();
        let Some((id, ext)) = name.to_str().and_then(|n| n.rsplit_once('.')) else {
            continue;
        };
        if valid_id(id).is_err() {
            continue;
        }
        let metadata = match ext {
            "image" => "card",
            "mp4" => "job",
            _ => continue,
        };
        if !dir
            .join(format!("{id}.{metadata}"))
            .try_exists()
            .map_err(|_| BAD)?
        {
            issues.push(format!("{id}.{ext}"));
        }
    }
    Ok(Inventory {
        works,
        issues,
        assets,
        videos,
        pending,
        non_portable,
    })
}
fn incomplete(w: &Work, assets: &BTreeSet<String>) -> bool {
    w.assets.iter().any(|id| !assets.contains(id))
}
pub(super) fn require_complete(dir: &Path, w: &Work) -> Result<()> {
    if incomplete(w, &inventory(dir)?.assets) {
        return Err("当前作品有版本无法读取，请保留原记录并恢复副本。".into());
    }
    Ok(())
}
pub(super) fn coverage(dir: &Path) -> Result<Value> {
    let inv = inventory(dir)?;
    let mut issues = inv.issues;
    let mut grouped = BTreeSet::<&String>::new();
    let mut blocked = vec![];
    for w in &inv.works {
        if incomplete(w, &inv.assets) {
            issues.push(format!("{}.work", w.id));
            blocked.push(&w.id);
        } else {
            grouped.extend(w.assets.iter());
        }
    }
    Ok(json!({
        "works":inv.works.len()-blocked.len(),"images":inv.assets.len()-inv.videos,
        "videos":inv.videos,"loose":inv.assets.len()-grouped.len(),"pending":inv.pending,
        "local":inv.non_portable,"issues":issues,"blocked":blocked
    }))
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Transfer {
    schema: String,
    // Only hashes, never arbitrary paths. Each digest checks the
    // corresponding part's work.json, which records every asset checksum.
    parts: Vec<String>,
    groups: Vec<Work>,
}

fn part(dir: &Path, index: usize) -> PathBuf {
    dir.join(format!("Inkstone-{:04}.zip", index + 1))
}

struct Volume {
    out: ZipWriter<fs::File>,
    entries: BTreeMap<String, Entry>,
    size: usize,
}

impl Volume {
    fn create(path: PathBuf) -> Result<Self> {
        Ok(Self {
            out: ZipWriter::new(fs::File::create_new(path).map_err(|_| SAVE)?),
            entries: BTreeMap::new(),
            size: 0,
        })
    }
    fn save(mut self) -> Result<String> {
        let work = Work {
            id: Uuid::new_v4().to_string(),
            name: "Inkstone".to_owned(),
            assets: self.entries.keys().cloned().collect(),
            adopted: None,
            revision: 1,
            updated_at: now(),
        };
        work.validate()?;
        let bytes = serde_json::to_vec(&Package {
            schema: "inkstone-work-v1".into(),
            work,
            entries: self.entries,
        })
        .map_err(|_| SAVE)?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err(BAD.into());
        }
        zip_entry(&mut self.out, "work.json", &bytes)?;
        self.out
            .finish()
            .map_err(|_| SAVE)?
            .sync_all()
            .map_err(|_| SAVE)?;
        Ok(files::hash(bytes))
    }
}
pub(super) fn backup(dir: &Path, parent: &Path, work: Option<Work>, limit: usize) -> Result<Value> {
    let single = work.is_some();
    let (works, selected, mut issues) = if let Some(work) = work {
        let w = work.current(dir)?;
        let ids = w.assets.iter().cloned().collect::<BTreeSet<_>>();
        (vec![w], ids, vec![])
    } else {
        let inv = inventory(dir)?;
        (inv.works, inv.assets, inv.issues)
    };
    if selected.is_empty() {
        return Err("暂无可导出的本机创作素材".into());
    }
    let stage = tempfile::tempdir_in(parent).map_err(|_| SAVE)?;
    let mut parts = vec![];
    let mut assets = BTreeSet::new();
    let mut volume: Option<Volume> = None;
    for id in &selected {
        let encoded = encoded_asset(dir, id, BAD.to_owned(), |p| selected.contains(p));
        let (bytes, clip) = match encoded {
            Ok(v) => v,
            Err(err) if single => return Err(err),
            Err(_) => {
                issues.push(id.clone());
                continue;
            }
        };
        if volume
            .as_ref()
            .is_some_and(|v| v.size + bytes.len() > limit || v.entries.len() >= 64)
        {
            parts.push(volume.take().ok_or(SAVE)?.save()?);
        }
        if volume.is_none() {
            volume = Some(Volume::create(part(stage.path(), parts.len()))?);
        }
        let v = volume.as_mut().ok_or(SAVE)?;
        zip_entry(&mut v.out, &entry_name(id, clip.is_some()), &bytes)?;
        v.size += bytes.len();
        v.entries.insert(
            id.clone(),
            Entry {
                hash: files::hash(bytes),
                clip,
            },
        );
        assets.insert(id.clone());
    }
    parts.push(volume.ok_or("没有可完整读取的创作素材")?.save()?);
    let mut groups = vec![];
    for w in works {
        if incomplete(&w, &assets) {
            issues.push(format!("{}.work", w.id));
        } else {
            groups.push(w);
        }
    }
    let transfer = Transfer {
        schema: SCHEMA.into(),
        parts,
        groups,
    };
    let bytes = serde_json::to_vec(&transfer).map_err(|_| SAVE)?;
    if bytes.len() > MANIFEST_LIMIT {
        return Err(BAD.into());
    }
    files::write_atomic(&stage.path().join("studio.json"), &bytes)?;
    let name = format!(
        "Inkstone-Studio-{}-{}",
        now(),
        &Uuid::new_v4().to_string()[..8]
    );
    fs::rename(stage.path(), parent.join(&name)).map_err(|_| SAVE)?;
    Ok(
        json!({"folder":name,"digest":files::hash(bytes),"assets":assets.len(),"works":transfer.groups.len(),"parts":transfer.parts.len(),"issues":issues}),
    )
}

fn checked_part(path: &Path, hash: &str, index: usize) -> Result<(ZipArchive<fs::File>, Package)> {
    let (zip, p, actual) = read_package(&part(path, index))
        .map_err(|_| format!("分卷 {} 无法读取，请检查文件是否齐全", index + 1))?;
    if actual != hash {
        return Err(format!("分卷 {} 校验失败", index + 1));
    }
    Ok((zip, p))
}
pub(super) fn recover(dir: &Path, path: &Path) -> Result<Value> {
    let manifest = path.join("studio.json");
    ordinary(&manifest, MANIFEST_LIMIT).map_err(|_| "请选择含有 studio.json 的创作分卷文件夹")?;
    let bytes = fs::read(manifest).map_err(|_| BAD)?;
    let transfer: Transfer = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
    if transfer.schema != SCHEMA || transfer.parts.is_empty() || transfer.parts.len() > 10000 {
        return Err(BAD.into());
    }
    let mut copies = Copies::new();
    for (i, hash) in transfer.parts.iter().enumerate() {
        let (_, p) = checked_part(path, hash, i)?;
        copies.register(&p)?;
    }
    let stage = tempfile::tempdir_in(dir).map_err(|_| SAVE)?;
    for (i, hash) in transfer.parts.iter().enumerate() {
        let (zip, p) = checked_part(path, hash, i)?;
        unpack(stage.path(), zip, &p, &copies)?;
    }
    let mut groups = BTreeSet::new();
    let mut focus = None;
    for group in transfer.groups {
        if !groups.insert(group.id.clone()) {
            return Err(BAD.into());
        }
        let saved = copies.group(group)?.save(stage.path())?;
        focus.get_or_insert(saved.id);
    }
    publish(dir, stage.path())?;
    Ok(
        json!({"focus":focus,"digest":files::hash(bytes),"assets":copies.ids.len(),"works":groups.len(),"parts":transfer.parts.len(),"issues":[]}),
    )
}
#[cfg(test)]
mod tests {
    use super::super::tests::fixture;
    use super::*;
    #[test]
    fn orphan_media_are_reported_but_never_published_as_complete_assets() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fixture(dir);
        let orphan = format!("{}.image", Uuid::new_v4());
        let clip = format!("{}.mp4", Uuid::new_v4());
        for name in [&orphan, &clip] {
            fs::write(dir.join(name), b"unpaired").unwrap();
        }
        let report = backup(dir, dir, None, 512 * 1024 * 1024).unwrap();
        for name in [orphan, clip] {
            assert!(report["issues"]
                .as_array()
                .unwrap()
                .iter()
                .any(|x| x == &name));
            assert_eq!(fs::read(dir.join(name)).unwrap(), b"unpaired");
        }
    }
    #[test]
    fn studio_split_roundtrip_preserves_groups_and_loose_assets_without_order_ids() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let first = fixture(dir);
        let mut other = fixture(dir);
        delete(&other.path(dir)).unwrap();
        other.assets[1] = first.assets[1].clone();
        other.adopted = Some(other.assets[1].clone());
        other.revision = 0;
        other.save(dir).unwrap();
        let mut pending = Record::load(dir, &first.assets[2]).unwrap();
        pending.run.id = Uuid::new_v4().to_string();
        pending.run.status = "completed".into();
        pending.save(dir).unwrap();
        assert_eq!(coverage(dir).unwrap()["pending"], 1);
        assert_eq!(coverage(dir).unwrap()["loose"], 1);
        let restored = tempfile::tempdir().unwrap();
        // A tiny part target forces a split without allocating 512 MiB.
        let report = backup(dir, dir, None, 1).unwrap();
        assert_eq!(report["assets"], 6);
        assert_eq!(report["parts"], 6);
        let folder = dir.join(report["folder"].as_str().unwrap());
        for i in 0..6 {
            assert!(
                !String::from_utf8_lossy(&fs::read(part(&folder, i)).unwrap()).contains("PRIVATE")
            );
        }
        let result = recover(restored.path(), &folder).unwrap();
        assert_eq!(result["digest"], report["digest"]);
        assert_eq!(coverage(restored.path()).unwrap()["pending"], 0);
        assert_eq!(result["assets"], 6);
        assert_eq!(result["works"], 2);
        assert_eq!(coverage(restored.path()).unwrap()["loose"], 1);
        let groups = scan::<Work>(restored.path()).unwrap().0;
        assert_eq!(groups[0].adopted, groups[1].adopted);
        assert_ne!(groups[0].adopted, first.adopted);
        let videos = scan::<Record>(restored.path()).unwrap().0;
        assert!(videos
            .iter()
            .all(|v| v.remote.is_none() && v.run.parent_request.is_some()));
        fs::remove_file(part(&folder, 4)).unwrap();
        assert!(recover(restored.path(), &folder).is_err());
        assert_eq!(scan::<Work>(restored.path()).unwrap().0.len(), 2);
    }
    #[test]
    fn damaged_metadata_does_not_hide_healthy_assets_but_preserves_delete_guard() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let healthy = fixture(root);
        for ext in ["work", "job", "card"] {
            fs::write(root.join(format!("{}.{ext}", Uuid::new_v4())), b"{").unwrap();
        }
        let snapshot = coverage(root).unwrap();
        assert_eq!(snapshot["works"], 1);
        assert_eq!(snapshot["issues"].as_array().unwrap().len(), 3);
        assert!(ensure_unused(root, &Uuid::new_v4().to_string()).is_err());
        export(root, healthy.clone(), &root.join("healthy.zip")).unwrap();
        let report = backup(root, root, None, LIMIT).unwrap();
        assert_eq!(report["assets"], 3);
        assert_eq!(report["works"], 1);
        assert_eq!(report["issues"].as_array().unwrap().len(), 3);
        delete(&root.join(format!("{}.image", healthy.assets[0]))).unwrap();
        assert!(require_complete(root, &healthy).is_err());
        assert_eq!(coverage(root).unwrap()["blocked"][0], healthy.id);
        let report = backup(root, root, None, LIMIT).unwrap();
        assert_eq!(report["assets"], 2);
        assert_eq!(report["works"], 0);
    }
}
