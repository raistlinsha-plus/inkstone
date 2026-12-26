//! A note keeps its own image attachment so a space export can travel independently.
use crate::{
    assistant::tasks, documents, files, library, maintenance, media, organization, AppState,
};
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};
use tauri::State;

pub mod occurrence;

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    note_hash: String,
    tail: String,
    image_hash: String,
    markdown: String,
    attachment: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    before: String,
    after: String,
    hash: String,
    warning: Option<String>,
}

fn read_inputs(
    data: &Path,
    photo: &str,
    note: &str,
) -> Result<(library::Document, crate::models::FileData, Vec<u8>, Preview), String> {
    let photo = library::get(data, photo)?;
    let note = library::get(data, note)?;
    if photo.id == note.id
        || photo.status != "ready"
        || note.status != "ready"
        || !tasks::is_task_note(&note.path)
    {
        return Err("请选择已保存的图片和普通 Markdown 笔记".into());
    }
    organization::check_destination(&library::conn(data)?, &note.project_id, "")?;
    let source = files::resolve(
        &library::project_root(data, &photo.project_id)?,
        &photo.path,
        false,
    )?;
    if !files::read_text(&source)?.starts_with("<!-- inkstone-image:v1 -->") {
        return Err("来源不是空间图片".into());
    }
    let original = media::stored_asset(&source, false)?;
    let extension = original
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (image, ext) = if matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp")
        && fs::metadata(&original).map_err(|e| e.to_string())?.len() <= 8 * 1024 * 1024
    {
        (original, extension)
    } else {
        (media::stored_asset(&source, true)?, "jpg".into())
    };
    if fs::metadata(&image).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("图片超过笔记预览上限".into());
    }
    let bytes = fs::read(image).map_err(|e| e.to_string())?;
    let image_hash = files::hash(&bytes);
    let ws = documents::library_workspace(data, &note.project_id)?;
    let contents = documents::read(&ws, data, &note.path)?;
    if contents.missing || contents.draft.is_some() {
        return Err("请先打开并保存目标笔记".into());
    }
    let title = photo
        .title
        .strip_suffix(".md")
        .unwrap_or(&photo.title)
        .replace(['[', ']', '\\', '\r', '\n'], " ");
    let attachment = format!("cover-{image_hash}.{ext}");
    let markdown = format!("![{title}](assets/{attachment})");
    let preview = Preview {
        tail: contents.content.trim_end().chars().rev().take(120).collect::<String>().chars().rev().collect(),
        note_hash: contents.hash.clone(),
        image_hash,
        markdown,
        attachment,
    };
    Ok((note, contents, bytes, preview))
}

#[tauri::command]
pub fn note_image_preview(
    state: State<'_, AppState>,
    photo: String,
    note: String,
) -> Result<Preview, String> {
    Ok(read_inputs(&state.data_dir, &photo, &note)?.3)
}

fn attachment_path(parent: &Path, preview: &Preview) -> Result<(std::path::PathBuf, bool), String> {
    let dir = parent.join("assets");
    if !dir.exists() {
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
    }
    if dir.canonicalize().map_err(|e| e.to_string())? != dir {
        return Err("笔记附件目录已变化".into());
    }
    let target = dir.join(&preview.attachment);
    let existed = target.try_exists().map_err(|e| e.to_string())?;
    if existed
        && (!fs::symlink_metadata(&target).is_ok_and(|m| m.is_file())
            || files::hash(fs::read(&target).map_err(|e| e.to_string())?) != preview.image_hash)
    {
        return Err("目标附件已变化，请核对笔记".into());
    }
    Ok((target, existed))
}

fn write_attachment(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = target.parent().ok_or("目标附件目录无效")?;

    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist_noclobber(target).map_err(|e| e.to_string())?;
    Ok(())
}

fn append(data: &Path, photo: &str, note_id: &str, approved: &Preview) -> Result<Receipt, String> {
    let _permit = maintenance::mutation(data)?;
    let (note, contents, bytes, preview) = read_inputs(data, photo, note_id)?;
    let ws = documents::library_workspace(data, &note.project_id)?;
    documents::with_write_lock(&ws.root, || {
        if preview.image_hash != approved.image_hash || preview.markdown != approved.markdown {
            return Err("图片已变化，请重新预览".into());
        }
        let source = files::resolve(&ws.root, &note.path, false)?;
        let parent = source.parent().ok_or("笔记路径无效")?;
        let (target, existed) = attachment_path(parent, &preview)?;
        let fresh = documents::read(&ws, data, &note.path)?;
        if fresh.draft.is_some() || fresh.missing {
            return Err("请先保存目标笔记的编辑".into());
        }
        if existed && fresh.content.lines().any(|l| l == preview.markdown) {
            return Ok(Receipt {
                before: fresh.content.clone(),
                after: fresh.content,
                hash: fresh.hash,
                warning: None,
            });
        }
        if fresh.hash != approved.note_hash || fresh.hash != contents.hash {
            return Err("笔记已变化，请重新预览".into());
        }
        if !existed {
            write_attachment(&target, &bytes)?;
        }
        let after = format!("{}\n\n{}\n", fresh.content, preview.markdown);
        match documents::save_if_clean(&ws, data, &note.path, &after, &fresh.hash) {
            Ok(saved) => Ok(Receipt {
                before: fresh.content,
                after,
                hash: saved.hash,
                warning: saved.warning,
            }),
            Err(e) => {
                if !existed {
                    let _ = fs::remove_file(target);
                }
                Err(e)
            }
        }
    })
}

#[tauri::command]
pub fn note_image_append(
    state: State<'_, AppState>,
    photo: String,
    note: String,
    approved: Preview,
) -> Result<Receipt, String> {
    append(&state.data_dir, &photo, &note, &approved)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn cross_space_image_stays_with_note_and_retry_is_idempotent() {
        let tmp = tempfile::tempdir().unwrap();
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path();
        let project = library::create_project(data, "Review").unwrap();
        let img = media::import_into_folder(
            data,
            "inbox",
            Path::new(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/native/fixtures/media-board.png"
            )),
            true,
            "",
        )
        .unwrap()
        .document;
        let doc = library::create_document(data, &project.id, "Meeting.md", "# Meeting").unwrap();
        let (_, _, bytes, approved) = read_inputs(data, &img.id, &doc.id).unwrap();
        let first = append(data, &img.id, &doc.id, &approved).unwrap();
        let retry = append(data, &img.id, &doc.id, &approved).unwrap();
        assert_eq!(first.after, retry.after);
        assert_eq!(retry.after.matches("](assets/cover-").count(), 1);
        let root = library::project_root(data, &project.id).unwrap();
        let attachment = root
            .join(&doc.path)
            .parent()
            .unwrap()
            .join(format!("assets/cover-{}.png", files::hash(&bytes)));
        assert_eq!(fs::read(&attachment).unwrap(), bytes);
        let saved = library::copy_note(data, &project.id, &doc.path, "Copy", &retry.after, "").unwrap();
        let copied = root.join(&saved.path).parent().unwrap().join("assets")
            .join(attachment.file_name().unwrap());
        assert_eq!(fs::read(&copied).unwrap(), bytes);
        let backup = tmp.path().join("export.inkstone.zip");
        maintenance::create_backup(data, &backup).unwrap();
        let restored = tmp.path().join("restored");
        maintenance::restore_backup(&backup, &restored, data).unwrap();
        fs::remove_file(&attachment).unwrap();
        assert_eq!(fs::read(&copied).unwrap(), bytes);
        assert_eq!(fs::read(library::project_root(&restored, &project.id).unwrap()
            .join(copied.strip_prefix(&root).unwrap())).unwrap(), bytes);
        assert_eq!(
            fs::read(
                library::project_root(&restored, &project.id)
                    .unwrap()
                    .join(attachment.strip_prefix(root).unwrap())
            )
            .unwrap(),
            bytes
        );
    }
}
