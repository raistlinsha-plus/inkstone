//! A work groups explicitly selected candidates from one studio. Packages never
//! contain credentials, source paths, task/chat references or remote order IDs.
use super::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Seek},
};
use tauri_plugin_dialog::DialogExt;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

mod transfer;
const LIMIT: usize = 512 * 1024 * 1024;
const BAD: &str = "作品包损坏、格式不支持或超出限制";
const SAVE: &str = "无法写入作品包，请检查可用空间";
pub(super) static WORKS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Work {
    id: String,
    name: String,
    assets: Vec<String>,
    adopted: Option<String>,
    revision: u64,
    updated_at: u64,
}
impl IndexEntry for Work {
    const EXT: &'static str = ".work";
    fn matches(&self, id: &str) -> bool {
        self.id == id && self.validate().is_ok()
    }
}
impl Work {
    fn validate(&self) -> Result<()> {
        valid_id(&self.id)?;
        if self.name.trim().is_empty()
            || self.name.len() > 384
            || self.assets.is_empty()
            || self.assets.len() > 64
            || self.name.chars().any(char::is_control)
            || self
                .adopted
                .as_ref()
                .is_some_and(|id| !self.assets.contains(id))
            || self.assets.iter().collect::<BTreeSet<_>>().len() != self.assets.len()
        {
            return Err("填写作品名称，并勾选 1 到 64 个不同版本".into());
        }
        for id in &self.assets {
            valid_id(id)?;
        }
        Ok(())
    }
    fn path(&self, dir: &Path) -> PathBuf {
        dir.join(format!("{}.work", self.id))
    }
    fn current(&self, dir: &Path) -> Result<Self> {
        valid_id(&self.id)?;
        let prior: Self = read(&self.path(dir), 128 * 1024)?;
        if prior.id != self.id || prior.revision != self.revision {
            return Err("作品记录已变化，请刷新重试".into());
        }
        prior.validate()?;
        Ok(prior)
    }
    fn save(mut self, dir: &Path) -> Result<Self> {
        self.validate()?;
        if self.revision > 0 {
            self.current(dir)?;
        } else if self.path(dir).exists() {
            return Err("作品编号已存在".into());
        }
        for (index, id) in self.assets.iter().enumerate() {
            let image = ordinary(&dir.join(format!("{id}.image")), IMAGE_MAX).is_ok()
                && read::<Value>(&dir.join(format!("{id}.card")), 128 * 1024)
                    .is_ok_and(|card| card.matches(id));
            let video = Record::load(dir, id).is_ok_and(|v| v.run.status == "downloaded")
                && ordinary(&dir.join(format!("{id}.mp4")), VIDEO_MAX).is_ok();
            if image == video {
                return Err(format!("第 {} 个版本缺失或视频尚未下载", index + 1));
            }
        }
        self.revision = self.revision.checked_add(1).ok_or(BAD)?;
        self.updated_at = now();
        self.name = self.name.trim().to_owned();
        files::write_atomic(
            &self.path(dir),
            &serde_json::to_vec(&self).map_err(|_| SAVE)?,
        )?;
        Ok(self)
    }
}
pub(super) fn ensure_unused(dir: &Path, id: &str) -> Result<()> {
    let (works, damaged) = scan::<Work>(dir)?;
    if !damaged.is_empty() {
        return Err("部分作品无法读取，无法确认引用。请保留原素材并检查作品记录。".into());
    }
    if let Some(w) = works
        .into_iter()
        .find(|w| w.assets.iter().any(|item| item == id))
    {
        return Err(format!(
            "请先从作品「{}」中移除这一版，再删除记录。",
            w.name
        ));
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct Package {
    schema: String,
    work: Work,
    entries: BTreeMap<String, Entry>,
}
#[derive(Serialize, Deserialize)]
struct Entry {
    hash: String,
    clip: Option<Clip>,
}
#[derive(Serialize, Deserialize)]
struct Clip {
    model: String,
    prompt: String,
    duration: u32,
    size: String,
    has_image: bool,
    parent: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct Recipe {
    name: String,
    image: String,
    video: String,
    edit: bool,
    duration: u32,
    size: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Frame {
    url: String,
    thumb: Option<String>,
    prompt: String,
    origin: Origin,
    recipe: Option<Recipe>,
    review_full_image: Option<bool>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Origin {
    request_id: String,
    model: String,
    mode: String,
    parent_request: Option<String>,
}

fn entry_name(id: &str, video: bool) -> String {
    format!("assets/{id}.{}", if video { "mp4" } else { "json" })
}
pub(super) fn zip_entry<W: Write + Seek>(out: &mut ZipWriter<W>, name: &str, bytes: &[u8]) -> Result<()> {
    out.start_file(
        name,
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
    )
    .map_err(|_| SAVE)?;
    out.write_all(bytes).map_err(|_| SAVE.into())
}
fn encoded_asset(
    dir: &Path,
    id: &str,
    missing: String,
    keep: impl Fn(&String) -> bool,
) -> Result<(Vec<u8>, Option<Clip>)> {
    let (bytes, clip) = if dir.join(format!("{id}.job")).exists() {
        let run = Record::load(dir, id)?.run;
        if run.status != "downloaded"
            || run.prompt.len() > 32000
            || run.model.len() > 2048
            || !matches!(run.duration, 4 | 8 | 12)
            || !matches!(run.size.as_str(), "1280x720" | "720x1280")
        {
            return Err(missing);
        }
        let path = dir.join(format!("{id}.mp4"));
        ordinary(&path, VIDEO_MAX).map_err(|_| missing.clone())?;
        let data = fs::read(path).map_err(|_| missing.clone())?;
        if data.len() < 16 || data.get(4..8) != Some(b"ftyp") {
            return Err(missing);
        }
        (
            data,
            Some(Clip {
                model: run.model,
                prompt: run.prompt,
                duration: run.duration,
                size: run.size,
                has_image: run.has_image,
                parent: run.parent_request.filter(keep),
            }),
        )
    } else {
        let mut frame: Frame =
            read(&dir.join(format!("{id}.image")), IMAGE_MAX).map_err(|_| missing.clone())?;
        if frame.origin.request_id != id
            || frame.prompt.len() > 64000
            || frame.origin.model.len() > 2048
            || !matches!(frame.origin.mode.as_str(), "generate" | "edit")
        {
            return Err(missing);
        }
        frame.origin.parent_request = frame.origin.parent_request.filter(keep);
        pixels(&frame.url)?;
        (serde_json::to_vec(&frame).map_err(|_| SAVE)?, None)
    };
    if clip.is_none() && bytes.len() > IMAGE_MAX {
        return Err(BAD.into());
    }
    Ok((bytes, clip))
}
fn export(dir: &Path, work: Work, to: &Path) -> Result<()> {
    let work = work.current(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(to.parent().ok_or(SAVE)?).map_err(|_| SAVE)?;
    let mut out = ZipWriter::new(tmp.as_file_mut());
    let mut entries = BTreeMap::new();
    let mut total = 0;
    for (n, id) in work.assets.iter().enumerate() {
        let missing = format!("第 {} 个版本未能读取，请核对候选图或本机视频", n + 1);
        let (bytes, clip) = encoded_asset(dir, id, missing, |parent| work.assets.contains(parent))?;
        total += bytes.len();
        if total > LIMIT {
            return Err(
                "所选版本超过 512 MiB，请展开「创作迁移」，选择「分卷导出当前作品」。".into(),
            );
        }
        zip_entry(&mut out, &entry_name(id, clip.is_some()), &bytes)?;
        entries.insert(
            id.clone(),
            Entry {
                hash: files::hash(&bytes),
                clip,
            },
        );
    }
    let manifest = serde_json::to_vec(&Package {
        schema: "inkstone-work-v1".into(),
        work,
        entries,
    })
    .map_err(|_| SAVE)?;
    if manifest.len() > 4 * 1024 * 1024 {
        return Err(BAD.into());
    }
    zip_entry(&mut out, "work.json", &manifest)?;
    out.finish()
        .map_err(|_| SAVE)?
        .sync_all()
        .map_err(|_| SAVE)?;
    tmp.persist(to).map_err(|_| SAVE)?;
    Ok(())
}
fn read_entry<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str, max: usize) -> Result<Vec<u8>> {
    let file = zip.by_name(name).map_err(|_| BAD)?;
    if !file.is_file()
        || file.size() > max as u64
        || file.compression() != zip::CompressionMethod::Stored
    {
        return Err(BAD.into());
    }
    let mut bytes = vec![];
    file.take(max as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| BAD)?;
    if bytes.len() > max {
        return Err(BAD.into());
    }
    Ok(bytes)
}
fn read_package(path: &Path) -> Result<(ZipArchive<fs::File>, Package, String)> {
    ordinary(path, LIMIT + 6 * 1024 * 1024)?;
    let mut zip = ZipArchive::new(fs::File::open(path).map_err(|_| BAD)?).map_err(|_| BAD)?;
    let bytes = read_entry(&mut zip, "work.json", 4 * 1024 * 1024)?;
    let p: Package = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
    p.work.validate()?;
    if p.schema != "inkstone-work-v1"
        || zip.len() != p.work.assets.len() + 1
        || p.entries.len() != p.work.assets.len()
    {
        return Err(BAD.into());
    }
    Ok((zip, p, files::hash(bytes)))
}

// New IDs are allocated once per import, including references across parts.
struct Copies {
    ids: BTreeMap<String, String>,
    images: BTreeSet<String>,
}
impl Copies {
    fn new() -> Self {
        Self {
            ids: BTreeMap::new(),
            images: BTreeSet::new(),
        }
    }
    fn register(&mut self, p: &Package) -> Result<()> {
        for id in &p.work.assets {
            if self
                .ids
                .insert(id.clone(), Uuid::new_v4().to_string())
                .is_some()
            {
                return Err(BAD.into());
            }
            if p.entries.get(id).ok_or(BAD)?.clip.is_none() {
                self.images.insert(id.clone());
            }
        }
        Ok(())
    }
    fn group(&self, w: Work) -> Result<Work> {
        w.validate()?;
        let map = |id: &String| self.ids.get(id).cloned().ok_or(BAD);
        Ok(Work {
            id: Uuid::new_v4().to_string(),
            name: w.name,
            revision: 0,
            updated_at: 0,
            assets: w
                .assets
                .iter()
                .map(map)
                .collect::<std::result::Result<Vec<_>, _>>()?,
            adopted: w.adopted.as_ref().map(map).transpose()?,
        })
    }
}
fn unpack(stage: &Path, mut zip: ZipArchive<fs::File>, p: &Package, copies: &Copies) -> Result<()> {
    let ids = &copies.ids;
    let mut remaining = LIMIT;
    for old in &p.work.assets {
        let e = p.entries.get(old).ok_or(BAD)?;
        let id = ids.get(old).ok_or(BAD)?.clone();
        let parent = |key: &String| {
            ids.get(key)
                .filter(|_| key != old && copies.images.contains(key))
                .cloned()
        };
        let max = if e.clip.is_some() {
            VIDEO_MAX
        } else {
            IMAGE_MAX
        };
        let bytes = read_entry(
            &mut zip,
            &entry_name(old, e.clip.is_some()),
            max.min(remaining),
        )?;
        remaining -= bytes.len();
        if files::hash(&bytes) != e.hash {
            return Err("作品包校验失败，请重新导出".into());
        }
        if let Some(c) = &e.clip {
            if bytes.len() < 16
                || bytes.get(4..8) != Some(b"ftyp")
                || c.prompt.len() > 32000
                || c.model.len() > 2048
                || !matches!(c.duration, 4 | 8 | 12)
                || !matches!(c.size.as_str(), "1280x720" | "720x1280")
            {
                return Err(BAD.into());
            }
            files::write_atomic(&stage.join(format!("{id}.mp4")), &bytes)?;
            Record {
                reference_hash: None,
                remote: None,
                run: VideoRun {
                    id,
                    model_reference: String::new(),
                    model: c.model.clone(),
                    prompt: c.prompt.clone(),
                    duration: c.duration,
                    size: c.size.clone(),
                    has_image: c.has_image,
                    parent_request: c.parent.as_ref().and_then(parent),
                    created_at: now(),
                    progress: 100,
                    status: "downloaded".into(),
                    rejection_code: None,
                },
            }
            .save(stage)?;
        } else {
            let mut frame: Frame = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
            if frame.origin.request_id != *old
                || !matches!(frame.origin.mode.as_str(), "generate" | "edit")
            {
                return Err(BAD.into());
            }
            frame.origin.request_id = id.clone();
            frame.origin.parent_request = frame.origin.parent_request.as_ref().and_then(parent);
            put(stage, &id, &serde_json::to_value(frame).map_err(|_| BAD)?)?;
        }
    }
    Ok(())
}

fn import(dir: &Path, path: &Path) -> Result<Work> {
    let (zip, p, _) = read_package(path)?;
    let mut copies = Copies::new();
    copies.register(&p)?;
    let stage = tempfile::tempdir_in(dir).map_err(|_| SAVE)?;
    unpack(stage.path(), zip, &p, &copies)?;
    let result = copies.group(p.work)?.save(stage.path())?;
    publish(dir, stage.path())?;
    Ok(result)
}

// Only publish generated UUIDs from our validated staging directory, never zip paths.
fn publish(dir: &Path, stage: &Path) -> Result<()> {
    let mut published = vec![];
    let publish = (|| {
        for row in fs::read_dir(stage).map_err(|_| SAVE)? {
            let row = row.map_err(|_| SAVE)?;
            let to = dir.join(row.file_name());
            if to.symlink_metadata().is_ok() {
                return Err(SAVE.into());
            }
            fs::rename(row.path(), &to).map_err(|_| SAVE)?;
            published.push(to);
        }
        Ok(())
    })();
    if publish.is_err() {
        for file in published {
            let _ = delete(&file);
        }
    }
    publish
}

#[tauri::command]
pub async fn studio_work(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    action: String,
    work: Option<Work>,
) -> Result<Value> {
    let dir = root(&state.data_dir, &project_id)?;
    let path = match action.as_str() {
        "export" => {
            crate::export_destination::choose(&app, "Inkstone-work.zip", "Inkstone ZIP", "zip")
                .await?
        }
        "import" => {
            let (send, recv) = tokio::sync::oneshot::channel();
            app.dialog()
                .file()
                .add_filter("Inkstone ZIP", &["zip"])
                .pick_file(move |p| {
                    let _ = send.send(p);
                });
            recv.await
                .map_err(|_| BAD)?
                .map(|p| p.into_path().map_err(|_| BAD))
                .transpose()?
        }
        "backup" | "recover" => {
            let (send, recv) = tokio::sync::oneshot::channel();
            app.dialog()
                .file()
                .set_title(if action == "backup" {
                    "选择分卷存放位置"
                } else {
                    "选择包含 studio.json 的分卷文件夹"
                })
                .pick_folder(move |p| {
                    let _ = send.send(p);
                });
            recv.await
                .map_err(|_| BAD)?
                .map(|p| p.into_path().map_err(|_| BAD))
                .transpose()?
        }
        _ => None,
    };
    let _lock = WORKS.lock().await;
    tauri::async_runtime::spawn_blocking(move || match action.as_str() {
        "list" => {
            let mut works = scan::<Work>(&dir)?.0;
            works.sort_by_key(|w| std::cmp::Reverse(w.updated_at));
            Ok(json!(works))
        }
        "coverage" => transfer::coverage(&dir),
        "backup" | "recover" => {
            let Some(path) = path else {
                return Ok(Value::Null);
            };
            if !path.is_absolute() || !path.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                return Err("请选择本机文件夹".into());
            }
            if action == "backup" {
                transfer::backup(&dir, &path, work, LIMIT)
            } else {
                transfer::recover(&dir, &path)
            }
        }
        "save" => {
            let draft = work.ok_or(BAD)?;
            if draft.revision > 0 {
                transfer::require_complete(&dir, &draft.current(&dir)?)?;
            }
            Ok(json!(draft.save(&dir)?))
        }
        "remove" => {
            let prior = work.ok_or(BAD)?.current(&dir)?;
            transfer::require_complete(&dir, &prior)?;
            delete(&prior.path(&dir))?;
            Ok(json!(true))
        }
        "export" | "import" => {
            let Some(path) = path else {
                return Ok(Value::Null);
            };
            if action == "export" {
                export(&dir, work.ok_or(BAD)?, &path)?;
                Ok(json!(true))
            } else {
                Ok(json!(import(&dir, &path)?))
            }
        }
        _ => Err(BAD.into()),
    })
    .await
    .map_err(|_| SAVE)?
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(super) fn fixture(dir: &Path) -> Work {
        let ids: Vec<String> = (0..3).map(|_| Uuid::new_v4().to_string()).collect();
        for i in 0..2 {
            let frame = json!({
                "url":"data:image/png;base64,iVBORw0KGgo=","prompt":"海边",
                "origin":{"requestId":ids[i],"model":"ink","mode":if i==0{"generate"}else{"edit"},
                    "parentRequest":if i==0{"PRIVATE"}else{ids[0].as_str()},
                    "taskKey":"PRIVATE","referenceName":"PRIVATE"},
                "recipe":{"name":"晨光","image":"海边","video":"海浪","duration":4,"size":"1280x720","edit":false,"extra":"PRIVATE"},
                "secret":"PRIVATE"
            });
            put(dir, &ids[i], &frame).unwrap();
        }
        Record {
            reference_hash: None,
            remote: Some("PRIVATE".into()),
            run: VideoRun {
                id: ids[2].clone(),
                model_reference: "PRIVATE".into(),
                model: "film".into(),
                prompt: "海浪".into(),
                duration: 4,
                size: "1280x720".into(),
                has_image: true,
                parent_request: Some(ids[1].clone()),
                created_at: now(),
                progress: 100,
                status: "downloaded".into(),
                rejection_code: None,
            },
        }
        .save(dir)
        .unwrap();
        fs::write(dir.join(format!("{}.mp4", ids[2])), b"0000ftyp00000000").unwrap();
        Work {
            id: Uuid::new_v4().to_string(),
            name: "明信片".into(),
            adopted: Some(ids[1].clone()),
            assets: ids,
            revision: 0,
            updated_at: 0,
        }
        .save(dir)
        .unwrap()
    }

    #[test]
    fn round_trip_rekeys_selected_versions_without_private_history() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let original = fixture(root);
        assert!(ensure_unused(root, &original.assets[0]).is_err());
        let zip = root.join("seaside.zip");
        export(root, original.clone(), &zip).unwrap();
        assert!(!String::from_utf8_lossy(&fs::read(&zip).unwrap()).contains("PRIVATE"));
        let copy = import(root, &zip).unwrap();
        assert_ne!(copy.id, original.id);
        assert_eq!(copy.assets.len(), 3);
        assert!(copy.assets.iter().all(|i| !original.assets.contains(i)));
        assert_eq!(copy.adopted.as_ref(), Some(&copy.assets[1]));
        let frame = |i: usize| {
            read::<Value>(&root.join(format!("{}.image", copy.assets[i])), IMAGE_MAX).unwrap()
        };
        assert!(frame(0)["origin"]["parentRequest"].is_null());
        assert_eq!(frame(1)["origin"]["parentRequest"], copy.assets[0]);
        assert_eq!(frame(1)["recipe"]["name"], "晨光");
        let clip = Record::load(root, &copy.assets[2]).unwrap();
        assert!(clip.remote.is_none());
        assert_eq!(clip.run.parent_request.as_ref(), Some(&copy.assets[1]));
        assert_eq!(clip.run.status, "downloaded");
        assert!(clip.run.model_reference.is_empty());
        assert_eq!(scan::<Work>(root).unwrap().0.len(), 2);
    }

    #[test]
    fn rejects_stale_selection_and_damaged_package_without_partial_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let first = fixture(root);
        let mut duplicate = first.clone();
        duplicate.assets.push(first.assets[0].clone());
        assert!(duplicate.save(root).is_err());
        let next = first.clone().save(root).unwrap();
        assert!(first.save(root).is_err());
        let zip = root.join("package.zip");
        export(root, next, &zip).unwrap();
        let mut bytes = fs::read(&zip).unwrap();
        let index = bytes.windows(4).position(|b| b == b"ftyp").unwrap();
        bytes[index + 5] = b'1';
        fs::write(&zip, bytes).unwrap();
        let to = tempfile::tempdir().unwrap();
        assert!(import(to.path(), &zip).is_err());
        assert_eq!(fs::read_dir(to.path()).unwrap().count(), 0);
    }

    #[test]
    fn rejects_unlisted_zip_paths_and_missing_files_without_overwriting() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let w = fixture(root);
        let zip = root.join("work.zip");
        export(root, w.clone(), &zip).unwrap();
        let original = fs::read(&zip).unwrap();
        fs::remove_file(root.join(format!("{}.mp4", w.assets[2]))).unwrap();
        assert!(export(root, w.clone(), &zip).is_err());
        assert_eq!(fs::read(&zip).unwrap(), original);
        let f = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&zip)
            .unwrap();
        let mut out = ZipWriter::new_append(f).unwrap();
        out.start_file("../outside", SimpleFileOptions::default())
            .unwrap();
        out.write_all(b"unsafe").unwrap();
        out.finish().unwrap();
        let target = tempfile::tempdir_in(root).unwrap();
        assert!(import(target.path(), &zip).is_err());
        assert!(!root.join("outside").exists());
        assert_eq!(fs::read_dir(target.path()).unwrap().count(), 0);
        let mut invalid = w;
        invalid.assets[0] = "../outside".into();
        assert!(invalid.validate().is_err());
    }
}
