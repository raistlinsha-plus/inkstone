//! Replace one saved Markdown image occurrence. The source and generated assets remain independent.
pub mod annotation;
use super::{attachment_path, read_inputs, write_attachment, Receipt};
use crate::{documents, files, library, maintenance, media, organization, AppState};
use pulldown_cmark::{Event, Parser, Tag};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    ops::Range,
    path::{Path, PathBuf},
};
use tauri::State;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    note: String,
    revision: String,
    start: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    selection: Selection,
    line: usize,
    context: String,
    name: String,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gallery {
    revision: String,
    entries: Vec<Entry>,
    can_undo: bool,
}

#[derive(Serialize)]
pub struct Reference {
    url: String,
    hash: String,
}

struct Image {
    span: Range<usize>,
    path: String,
    name: String,
    title: String,
}

fn images(content: &str) -> Vec<Image> {
    let mut refs = Vec::new();
    let mut offsets = Parser::new(content).into_offset_iter();
    while let Some((event, span)) = offsets.next() {
        if let Event::Start(Tag::Image {
            dest_url, title, ..
        }) = event
        {
            let mut name = String::new();
            for (event, _) in offsets.by_ref() {
                match event {
                    Event::End(pulldown_cmark::TagEnd::Image) => break,
                    Event::Text(s) | Event::Code(s) => name.push_str(&s),
                    _ => {}
                }
            }
            let Ok(path) = percent_encoding::percent_decode_str(&dest_url).decode_utf8() else {
                continue;
            };
            if !path.starts_with('/')
                && !path.contains([':', '\\', '\0'])
                && media::supported(Path::new(path.as_ref()))
            {
                refs.push(Image {
                    span,
                    path: path.into_owned(),
                    name,
                    title: title.into_string(),
                });
            }
        }
    }
    refs
}

type Note = (
    library::Document,
    crate::models::Workspace,
    crate::models::FileData,
);
fn read_note(data: &Path, note: &str) -> Result<Note, String> {
    let doc = library::get(data, note)?;
    if doc.status != "ready" || !crate::assistant::tasks::is_task_note(&doc.path) {
        return Err("请重新打开这篇 Markdown 笔记".into());
    }
    let ws = documents::library_workspace(data, &doc.project_id)?;
    let file = documents::read(&ws, data, &doc.path)?;
    if file.missing || file.draft.is_some() {
        return Err("请先保存笔记，再修改配图".into());
    }
    Ok((doc, ws, file))
}

fn selected(file: &crate::models::FileData, target: &Selection) -> Result<Image, String> {
    if file.hash != target.revision {
        return Err("笔记已经改变，请重新选择配图".into());
    }
    images(&file.content)
        .into_iter()
        .find(|e| e.span.start == target.start)
        .ok_or_else(|| "配图位置已变化，请重新选择".into())
}

fn image_path(
    ws: &crate::models::Workspace,
    doc: &library::Document,
    image: &Image,
) -> Result<PathBuf, String> {
    let file = files::resolve(&ws.root, &doc.path, false)?;
    let path = file
        .parent()
        .ok_or("文档目录无效")?
        .join(&image.path)
        .canonicalize()
        .map_err(|_| "图片附件已移走")?;
    if !path.starts_with(&ws.root) {
        return Err("参考图需要保存在当前空间内".into());
    }
    files::require_document_path(&path)?;
    Ok(path)
}

fn receipts(data: &Path) -> Result<rusqlite::Connection, String> {
    let db = library::conn(data)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS note_image_edits(note TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, after_hash TEXT NOT NULL, start INTEGER NOT NULL, old_md TEXT NOT NULL, new_md TEXT NOT NULL, PRIMARY KEY(note,after_hash));").map_err(|e|e.to_string())?;
    Ok(db)
}
fn gallery(data: &Path, note: &str) -> Result<Gallery, String> {
    let (_, _, file) = read_note(data, note)?;
    let mut prior = 0;
    let mut line = 1;
    let entries = images(&file.content)
        .into_iter()
        .map(|img| {
            line += file.content[prior..img.span.start]
                .bytes()
                .filter(|b| *b == b'\n')
                .count();
            prior = img.span.start;
            Entry {
                selection: Selection {
                    note: note.into(),
                    revision: file.hash.clone(),
                    start: img.span.start,
                },
                line,
                context: format!("{} [⋯] {}",
                    file.content[..img.span.start].trim_end().chars().rev().take(28).collect::<String>().chars().rev().collect::<String>(),
                    file.content[img.span.end..].trim_start().chars().take(28).collect::<String>()),
                name: img.name,
                path: img.path,
            }
        })
        .collect();
    let can_undo = receipts(data)?
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM note_image_edits WHERE note=? AND after_hash=?)",
            params![note, file.hash],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(Gallery {
        revision: file.hash,
        entries,
        can_undo,
    })
}
fn reference(data: &Path, target: &Selection) -> Result<Reference, String> {
    let (doc, ws, file) = read_note(data, &target.note)?;
    let path = image_path(&ws, &doc, &selected(&file, target)?)?;
    let url = media::local_preview_url(&path)?;
    Ok(Reference {
        hash: files::hash(url.as_bytes()),
        url,
    })
}
pub(crate) fn checked_pixels(
    data: &Path,
    target: &Selection,
    expected: &str,
) -> Result<String, String> {
    let current = reference(data, target)?;
    if current.hash != expected {
        return Err("参考图已变化，请重新核对".into());
    }
    Ok(current.url)
}

fn replace(
    data: &Path,
    target: &Selection,
    photo: &str,
    expected_image: &str,
) -> Result<Receipt, String> {
    let _permit = maintenance::mutation(data)?;
    let (doc, _, bytes, new) = read_inputs(data, photo, &target.note)?;
    let ws = documents::library_workspace(data, &doc.project_id)?;
    documents::with_write_lock(&ws.root, || {
        let (_, _, fresh) = read_note(data, &target.note)?;
        let img = selected(&fresh, target)?;
        checked_pixels(data, target, expected_image)?;
        let path = files::resolve(&ws.root, &doc.path, false)?;
        let (asset, exists) = attachment_path(path.parent().ok_or("笔记目录无效")?, &new)?;
        let alt = img
            .name
            .replace('\\', "\\\\")
            .replace('[', "\\[")
            .replace(']', "\\]");
        let title = if img.title.is_empty() {
            String::new()
        } else {
            format!(
                " \"{}\"",
                img.title.replace('\\', "\\\\").replace('"', "\\\"")
            )
        };
        let markup = format!("![{alt}](assets/{}{title})", new.attachment);
        let old = &fresh.content[img.span.clone()];
        let mut after = fresh.content.clone();
        after.replace_range(img.span.clone(), &markup);
        if after == fresh.content {
            return Err("此处已使用这张配图".into());
        }
        if !exists {
            write_attachment(&asset, &bytes)?;
        }
        // A receipt is visible only when the corresponding file revision actually exists.
        receipts(data)?.execute("INSERT OR REPLACE INTO note_image_edits(note,after_hash,start,old_md,new_md) VALUES(?,?,?,?,?)",
            params![target.note,files::hash(&after),img.span.start,old,markup]).map_err(|e|e.to_string())?;
        let saved = documents::save_if_clean(&ws, data, &doc.path, &after, &fresh.hash)?;
        Ok(Receipt {
            before: fresh.content,
            after,
            hash: saved.hash,
            warning: saved.warning,
        })
    })
}
fn undo(data: &Path, note: &str, approved: &str) -> Result<Receipt, String> {
    let _permit = maintenance::mutation(data)?;
    let (doc, ws, _) = read_note(data, note)?;
    organization::check_destination(&library::conn(data)?, &doc.project_id, "")?;
    documents::with_write_lock(&ws.root, || {
        let (_, _, fresh) = read_note(data, note)?;
        if fresh.hash != approved {
            return Err("笔记已变化，请先核对当前版本".into());
        }
        let (start, old, new): (usize, String, String) = receipts(data)?
            .query_row(
                "SELECT start,old_md,new_md FROM note_image_edits WHERE note=? AND after_hash=?",
                params![note, fresh.hash],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or("当前版本没有可撤销的配图替换")?;
        let end = start.checked_add(new.len()).ok_or("配图位置无效")?;
        if fresh.content.get(start..end) != Some(new.as_str()) {
            return Err("配图已变化，请重新核对".into());
        }
        let mut after = fresh.content.clone();
        after.replace_range(start..end, &old);
        let saved = documents::save_if_clean(&ws, data, &doc.path, &after, &fresh.hash)?;
        Ok(Receipt {
            before: fresh.content,
            after,
            hash: saved.hash,
            warning: saved.warning,
        })
    })
}

#[tauri::command]
pub fn note_image_gallery(state: State<'_, AppState>, note: String) -> Result<Gallery, String> {
    gallery(&state.data_dir, &note)
}
#[tauri::command]
pub async fn note_image_reference(
    state: State<'_, AppState>,
    target: Selection,
) -> Result<Reference, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || reference(&data, &target))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn note_image_replace(
    state: State<'_, AppState>,
    target: Selection,
    photo: String,
    expected_image: String,
) -> Result<Receipt, String> {
    replace(&state.data_dir, &target, &photo, &expected_image)
}
#[tauri::command]
pub fn note_image_undo(
    state: State<'_, AppState>,
    note: String,
    revision: String,
) -> Result<Receipt, String> {
    undo(&state.data_dir, &note, &revision)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_occurrences_and_resolves_reference_style_without_matching_code() {
        let text="草稿\n\n![示意](assets/p.png) 与 ![示意][a]\n\n[a]: assets/p.png\n\n`![示意](code.png)`\n\n![external](https://x.test/p.png)";
        let refs = images(text);
        assert_eq!(refs.len(), 2);
        assert_eq!(&text[refs[0].span.clone()], "![示意](assets/p.png)");
        assert_eq!(&text[refs[1].span.clone()], "![示意][a]");
        assert_eq!(refs[1].path, "assets/p.png");
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn editing_one_occurrence_preserves_shared_file_and_undo_after_reopen() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let p = library::create_project(data, "演示").unwrap();
        let raw = include_bytes!("../../native/fixtures/media-board.png");
        let md = "# 简报\n\n![场地](shared.png)\n\n![场地](shared.png)";
        let first = library::create_document(data, &p.id, "甲.md", md).unwrap();
        let other = library::create_document(data, &p.id, "乙.md", md).unwrap();
        let root = library::project_root(data, &p.id).unwrap();
        let original = root.join(&first.path).parent().unwrap().join("shared.png");
        std::fs::write(&original, raw).unwrap();
        let generated = media::import_into_folder(
            data,
            &p.id,
            Path::new(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/native/fixtures/edit-geometric.png"
            )),
            true,
            "",
        )
        .unwrap()
        .document;
        let mut entries = gallery(data, &first.id).unwrap().entries;
        assert_eq!(entries.len(), 2);
        let target = entries.pop().unwrap().selection;
        let reference = reference(data, &target).unwrap();
        assert!(checked_pixels(data, &target, "changed").is_err());
        let changed = replace(data, &target, &generated.id, &reference.hash).unwrap();
        assert_eq!(changed.after.matches("](shared.png)").count(), 1);
        assert!(changed.after.starts_with("# 简报\n\n![场地](shared.png)"));
        assert_eq!(read_note(data, &other.id).unwrap().2.content, md);
        assert_eq!(std::fs::read(original).unwrap(), raw);
        assert!(replace(data, &target, &generated.id, &reference.hash).is_err());
        assert!(gallery(data, &first.id).unwrap().can_undo);
        assert!(undo(data, &first.id, &target.revision).is_err());
        assert_eq!(undo(data, &first.id, &changed.hash).unwrap().after, md);
        assert!(!gallery(data, &first.id).unwrap().can_undo);
    }
}
