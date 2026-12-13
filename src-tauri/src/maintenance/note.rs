//! Recover one note as a new managed document. The exact retained body and its
//! own assets are read from a checked archive, never from a mutable preview.
use super::*;

#[derive(Serialize)]
pub(super) struct Note {
    id: String,
    title: String,
    space: String,
    trashed: bool,
    #[serde(skip)]
    path: String,
}
pub(super) fn catalogue(file: &Path) -> Result<Vec<Note>, String> {
    let c = open_snapshot_db(file)?;
    let mut statement=c.prepare("SELECT d.id,d.title,p.title,d.status,d.project,d.path FROM documents d JOIN projects p ON d.project=p.id WHERE d.status IN ('ready','trashed') ORDER BY d.updated DESC,d.id").map_err(err)?;
    let rows = statement
        .query_map([], |row| {
            let project: String = row.get(4)?;
            let path: String = row.get(5)?;
            Ok(Note {
                id: row.get(0)?,
                title: row.get(1)?,
                space: row.get(2)?,
                trashed: row.get::<_, String>(3)? == "trashed",
                path: format!("library/projects/{project}/{path}"),
            })
        })
        .map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyResult {
    title: String,
    content: String,
    assets: usize,
    saved: Option<library::Document>,
}

fn checked_copy(zip: &mut ZipArchive<File>, entry: &Entry, target: &Path) -> Result<(), String> {
    validate_name(&entry.path)?;
    private_directory(target.parent().ok_or("缺少上级目录")?, true)?;
    let mut dst = private_file(target)?;
    let input = zip.by_name(&entry.path).map_err(err)?;
    if input.size() != entry.size || entry.size > MAX_FILE {
        return Err("备份内容已变化，请重新校验".into());
    }
    std::io::copy(&mut input.take(entry.size + 1), &mut dst).map_err(err)?;
    dst.sync_all().map_err(err)?;
    if hash_file(target)? != (entry.size, entry.sha256.clone()) {
        return Err("备份文件指纹不符，请重新校验".into());
    }
    Ok(())
}

fn read(
    data: &Path,
    path: &Path,
    manifest_hash: &str,
    id: &str,
    destination: Option<(&str, &str)>,
) -> Result<CopyResult, String> {
    // Use a private stage on the destination volume for the final atomic asset move.
    let stage = tempfile::Builder::new()
        .prefix(".note-restore-")
        .tempdir_in(data)
        .map_err(err)?;
    let mut zip = ZipArchive::new(File::open(path).map_err(err)?).map_err(err)?;
    let (manifest, raw) = read_manifest(&mut zip)?;
    if manifest_hash != files::hash(raw) {
        return Err("备份清单已变化，请重新校验".into());
    }
    let find = |s: &str| {
        manifest
            .files
            .iter()
            .find(|e| e.path == s)
            .ok_or("备份缺少所选文档或目录")
    };
    let db = stage.path().join("catalog.sqlite3");
    checked_copy(&mut zip, find("library/catalog.sqlite3")?, &db)?;
    let note = catalogue(&db)?
        .into_iter()
        .find(|n| n.id == id)
        .ok_or("备份中没有此文档")?;
    let (folder, name) = note.path.rsplit_once('/').ok_or("文档路径无效")?;
    if !folder.ends_with(&format!("/documents/{id}")) || !files::supported(Path::new(name)) {
        return Err("此文档布局需要整库恢复预演".into());
    }
    let file = stage.path().join(name);
    checked_copy(&mut zip, find(&note.path)?, &file)?;
    let content = files::read_text(&file)?;
    let assets = stage.path().join("assets");
    let prefix = format!("{folder}/assets/");
    let selected = manifest
        .files
        .iter()
        .filter(|e| e.path.starts_with(&prefix))
        .collect::<Vec<_>>();
    let mut result = CopyResult {
        title: note.title,
        content,
        assets: selected.len(),
        saved: None,
    };
    if let Some((project, operation)) = destination {
        uuid::Uuid::parse_str(operation).map_err(|_| "恢复操作标识无效")?;
        let mut bytes = 0;
        for entry in selected {
            let relative = entry.path.strip_prefix(&prefix).ok_or("附件路径无效")?;
            files::validate_relative(relative)?;
            bytes += entry.size;
            if bytes > MAX_TOTAL {
                return Err("文档附件大小超限".into());
            }
            checked_copy(&mut zip, entry, &assets.join(relative))?;
        }
        if let Ok(entry) = find(&format!("{folder}/.inkstone-office-source")) {
            checked_copy(
                &mut zip,
                entry,
                &stage.path().join(".inkstone-office-source"),
            )?;
        }
        let _permit = mutation(data)?;
        let request = files::hash(format!("{operation}:{manifest_hash}:{id}"));
        let (copy, _) = library::create_with_assets(
            data,
            project,
            &result.title,
            &result.content,
            Some(library::RememberedNote::Recovered(&request)),
            assets
                .exists()
                .then_some((assets.as_path(), "", crate::media::Duplicates::Keep)),
            "",
        )?;
        result.saved = Some(copy);
    }
    Ok(result)
}

#[tauri::command]
pub async fn library_backup_note(
    state: tauri::State<'_, crate::AppState>,
    path: String,
    manifest_hash: String,
    document_id: String,
    project_id: String,
    operation: Option<String>,
) -> Result<CopyResult, String> {
    if operation.is_some() {
        crate::check_idle(&state)?;
        if library::project_root(&state.data_dir, &project_id)? != crate::workspace(&state)?.root {
            return Err("目标空间已变化，请重新打开备份".into());
        }
    }
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read(
            &data,
            Path::new(&path),
            &manifest_hash,
            &document_id,
            operation.as_deref().map(|op| (project_id.as_str(), op)),
        )
    })
    .await
    .map_err(|_| "备份文档读取中断")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn single_note_preview_copies_assets_without_replacing_live_note() {
        let root = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        let data = root.path();
        let archive = dest.path().join("copy.zip");
        let doc =
            library::create_document(data, "inbox", "通知.md", "![封面](assets/a.png)").unwrap();
        let dir = library::project_root(data, "inbox").unwrap();
        let live = dir.join(&doc.path);
        let asset = live.parent().unwrap().join("assets/a.png");
        fs::create_dir_all(asset.parent().unwrap()).unwrap();
        fs::write(&asset, "old image").unwrap();
        let report = create_backup(data, &archive).unwrap();
        let token = &report.manifest_hash;
        let validation = validate_backup(&archive).unwrap();
        assert_eq!(validation.notes.len(), 1);
        fs::write(&live, "new version").unwrap();
        fs::write(&asset, "new image").unwrap();
        let preview = read(data, &archive, token, &doc.id, None).unwrap();
        assert!(preview.saved.is_none());
        assert_eq!(preview.assets, 1);
        assert_eq!(library::list(data).unwrap().documents.len(), 1);
        let operation = uuid::Uuid::new_v4().to_string();
        let copy = read(data, &archive, token, &doc.id, Some(("inbox", &operation)))
            .unwrap()
            .saved
            .unwrap();
        assert_ne!(doc.id, copy.id);
        let again = read(data, &archive, token, &doc.id, Some(("inbox", &operation)))
            .unwrap()
            .saved
            .unwrap();
        assert_eq!(copy.id, again.id);
        assert_eq!(fs::read_to_string(live).unwrap(), "new version");
        assert_eq!(fs::read_to_string(asset).unwrap(), "new image");
        let recovered = dir.join(copy.path);
        assert_eq!(fs::read_to_string(&recovered).unwrap(), preview.content);
        assert_eq!(
            fs::read_to_string(recovered.parent().unwrap().join("assets/a.png")).unwrap(),
            "old image"
        );
        assert!(read(
            data,
            &archive,
            "different",
            &doc.id,
            Some(("inbox", &operation))
        )
        .is_err());
    }
}
