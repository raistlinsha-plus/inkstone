//! Save As uses the editor buffer, including unsaved edits. Never read the
//! possibly replaced source body or share mutable attachments with it.
use super::*;
use std::collections::BTreeMap;

type Inventory = BTreeMap<PathBuf, (u64, String)>;

fn inventory(source: &Path) -> Result<Inventory, String> {
    let mut items = Inventory::new();
    match fs::symlink_metadata(source) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(items),
        Ok(m) if m.is_dir() => {}
        _ => return Err("附件目录异常，未另存副本".into()),
    }
    let mut total = 0;
    for entry in walkdir::WalkDir::new(source)
        .follow_root_links(false)
        .follow_links(false)
    {
        let e = entry.map_err(err)?;
        if e.file_type().is_dir() {
            continue;
        }
        if !e.file_type().is_file() {
            return Err("附件包含链接或非常规文件，未另存副本".into());
        }
        let meta = fs::symlink_metadata(e.path()).map_err(err)?;
        #[cfg(unix)]
        if std::os::unix::fs::MetadataExt::nlink(&meta) > 1 {
            return Err("附件包含硬链接，未另存副本".into());
        }
        total += meta.len();
        if items.len() >= 1024 || total > 100 * 1024 * 1024 {
            return Err("附件超过 1024 项或 100 MiB，未另存副本".into());
        }
        let relative = e.path().strip_prefix(source).map_err(err)?;
        files::validate_relative(relative.to_str().ok_or("附件名称无效")?)?;
        items.insert(
            relative.to_owned(),
            crate::maintenance::hash_file(e.path())?,
        );
    }
    Ok(items)
}

pub(crate) fn copy_note(
    data: &Path,
    project: &str,
    source: &str,
    title: &str,
    content: &str,
    folder: &str,
) -> Result<Document, String> {
    let id: String = conn(data)?
        .query_row(
            "SELECT id FROM documents WHERE project=? AND path=? AND status='ready'",
            params![project, source],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?
        .ok_or("原笔记已移动，请检查后再另存")?;
    files::validate_relative(source)?;
    uuid::Uuid::parse_str(&id).map_err(err)?;
    let dir = Path::new("documents").join(id);
    if Path::new(source).parent() != Some(&dir) {
        return Err("原笔记目录异常".into());
    }
    let mut parent = project_root(data, project)?;
    for part in dir.components() {
        parent.push(part);
        match fs::symlink_metadata(&parent) {
            Ok(m) if m.is_dir() => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            _ => return Err("原笔记目录不可用，未另存副本".into()),
        }
    }
    let assets = parent.join("assets");
    let before = inventory(&assets)?;
    let original = office::saved_original(&parent)?;
    let check = |path: &str| -> Result<(), String> {
        if let Ok(relative) = Path::new(path.trim_start_matches("./")).strip_prefix("assets") {
            files::validate_relative(relative.to_str().ok_or("附件名称无效")?)?;
            if !before.contains_key(relative) {
                return Err("正文引用的附件缺失，未另存副本，请先找回附件或移除失效引用".into());
            }
        }
        Ok(())
    };
    if let Some(path) = &original {
        check(path)?;
    }
    if updates::markdown(source) {
        for event in Parser::new(content) {
            if let Event::Start(Tag::Image { dest_url, .. } | Tag::Link { dest_url, .. }) = event {
                if let Some((path, _)) = local_url(&dest_url) {
                    check(&decoded(path)?)?;
                }
            }
        }
    }
    let stage = tempfile::tempdir_in(data).map_err(err)?;
    let out = stage.path().join("assets");
    for relative in before.keys() {
        let dest = out.join(relative);
        fs::create_dir_all(dest.parent().ok_or("附件目录异常")?).map_err(err)?;
        fs::copy(assets.join(relative), &dest).map_err(err)?;
    }
    if before != inventory(&out)?
        || before != inventory(&assets)?
        || original != office::saved_original(&parent)?
    {
        return Err("另存时附件发生变化，请重新检查后再试".into());
    }
    let staged =
        (!before.is_empty()).then_some((out.as_path(), "", crate::media::Duplicates::Keep));
    commit_note(
        data,
        project,
        title,
        content,
        None,
        staged,
        folder,
        original.as_deref(),
    )
    .map(|v| v.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn save_as_rescues_missing_body_and_copies_only_owned_assets() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let d = create_document(data, "inbox", "source.md", "old").unwrap();
        let root = project_root(data, "inbox").unwrap();
        let body = root.join(&d.path);
        let src = body.parent().unwrap().join("assets/sub");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("a b.png"), b"image").unwrap();
        fs::remove_file(&body).unwrap();
        let text = "new ![x](./assets/sub/a%20b.png)";
        let copy = copy_note(data, "inbox", &d.path, "copy", text, "").unwrap();
        fs::remove_dir_all(&src).unwrap();
        let dest = root.join(copy.path);
        assert_eq!(fs::read_to_string(&dest).unwrap(), text);
        assert_eq!(
            fs::read(dest.parent().unwrap().join("assets/sub/a b.png")).unwrap(),
            b"image"
        );
        assert!(copy_note(data, "inbox", &d.path, "fail", text, "").is_err());
        assert!(copy_note(data, "inbox", "../bad", "fail", "x", "").is_err());
        assert_eq!(project_documents(data, "inbox").unwrap().len(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn save_as_refuses_linked_assets_without_creating_an_extra_note() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let d = create_document(data, "inbox", "source.md", "old").unwrap();
        let body = project_root(data, "inbox").unwrap().join(&d.path);
        let assets = body.parent().unwrap().join("assets");
        fs::create_dir_all(&assets).unwrap();
        let link = assets.join("image.png");
        std::os::unix::fs::symlink(&body, &link).unwrap();
        assert!(copy_note(data, "inbox", &d.path, "fail", "new", "").is_err());
        fs::remove_file(&link).unwrap();
        fs::hard_link(&body, &link).unwrap();
        assert!(copy_note(data, "inbox", &d.path, "fail", "new", "").is_err());
        assert_eq!(project_documents(data, "inbox").unwrap().len(), 1);
    }
}
