//! Read saved notes without marking them as opened. These are local reads only,
//! bounded to the active space, independent of the embedding and OCR queues.
use crate::{documents, files, library, maintenance, media, organization, AppState};
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::State;

fn checked(data: &Path, root: &Path, id: &str) -> Result<library::Document, String> {
    let doc = library::get(data, id)?;
    if doc.status != "ready" || library::project_root(data, &doc.project_id)? != root {
        return Err("文档或空间已变化，请刷新".into());
    }
    Ok(doc)
}
#[derive(Serialize)]
pub struct Snapshot {
    hash: String,
    content: String,
}
#[tauri::command]
pub async fn note_source_snapshot(
    state: State<'_, AppState>,
    document_id: String,
) -> Result<Snapshot, String> {
    let ws = crate::workspace(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = checked(&data, &ws.root, &document_id)?;
        let content = files::read_text(&files::resolve(&ws.root, &source.path, false)?)?;
        Ok(Snapshot {
            hash: files::hash(&content),
            content,
        })
    })
    .await
    .map_err(|_| "无法读取来源笔记".to_owned())?
}

#[derive(Serialize)]
pub struct Hit {
    id: String,
    line: usize,
    snippet: String,
    hash: String,
}
#[derive(Serialize)]
pub struct Results {
    hits: Vec<Hit>,
    skipped: usize,
    limited: bool,
}

fn relative_target(from: &str, url: &str) -> Option<PathBuf> {
    let raw = url.split(['?', '#']).next()?;
    if raw.is_empty() || raw.starts_with('/') || raw.contains(':') {
        return None;
    }
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .ok()?;
    let mut path = PathBuf::from(from);
    path.pop();
    for part in decoded.split('/') {
        match part {
            "." => (),
            ".." if path.pop() => (),
            "" | ".." => return None,
            x if x.contains(['\\', ':']) => return None,
            x => path.push(x),
        }
    }
    Some(path)
}

// Stream matches in document order so repeated links on the same line are
// represented independently. Do not treat literal code or plain URL text as links.
fn reference_offsets<'a>(
    text: &'a str,
    from: &'a str,
    target: &'a str,
    id: &'a str,
    covers: &'a [String],
) -> impl Iterator<Item = usize> + 'a {
    use pulldown_cmark::{Event, Options, Parser, Tag};
    Parser::new_ext(text, Options::all())
        .into_offset_iter()
        .filter_map(move |(event, span)| {
            let destination = match event {
                Event::Start(Tag::Link { dest_url, .. }) => {
                    if let Some((source, _)) = crate::source_impacts::source(&dest_url) {
                        return (source == id).then_some(span.start);
                    }
                    dest_url
                }
                Event::Start(Tag::Image { dest_url, .. }) => {
                    if covers.iter().any(|c| c == dest_url.as_ref()) {
                        return Some(span.start);
                    }
                    dest_url
                }
                _ => return None,
            };
            (relative_target(from, &destination)?.as_path() == Path::new(target))
                .then_some(span.start)
        })
}

// Appending a picture to a note stores its own copy. Identify the file using
// the same digest as note_image, not an ambiguous title/alt text match.
fn attachments(file: &Path) -> Vec<String> {
    [false, true]
        .into_iter()
        .filter_map(|preview| {
            let asset = media::stored_asset(file, preview).ok()?;
            if fs::metadata(&asset).ok()?.len() > 8 * 1024 * 1024 {
                return None;
            }
            let ext = asset.extension()?.to_str()?.to_ascii_lowercase();
            Some(format!(
                "assets/cover-{}.{}",
                files::hash(fs::read(asset).ok()?),
                ext
            ))
        })
        .collect()
}

fn scan(
    data: &Path,
    root: &Path,
    doc: &library::Document,
    query: Option<String>,
) -> Result<Results, String> {
    let mut result = Results {
        hits: vec![],
        skipped: 0,
        limited: false,
    };
    let search = query.map(|s| s.trim().to_lowercase());
    if search
        .as_ref()
        .is_some_and(|s| s.is_empty() || s.len() > 1024)
    {
        return Err("请输入较短的搜索词".into());
    }
    let covers = if search.is_none() {
        let file = files::resolve(root, &doc.path, false)?;
        if files::read_text(&file)?.starts_with("<!-- inkstone-image:v1 -->") {
            attachments(&file)
        } else {
            vec![]
        }
    } else {
        vec![]
    };
    let mut budget = 128 * 1024 * 1024usize;
    for other in library::list(data)?.documents {
        if other.project_id != doc.project_id
            || other.status != "ready"
            || (search.is_none() && other.id == doc.id)
        {
            continue;
        }
        if !matches!(
            Path::new(&other.path)
                .extension()
                .and_then(|s| s.to_str())
                .map(str::to_lowercase)
                .as_deref(),
            Some("md" | "markdown")
        ) {
            continue;
        }
        if search.is_some() && crate::assistant::tasks::is_task_note(&other.path) {
            continue;
        }
        if budget == 0 || result.hits.len() >= 500 {
            result.limited = true;
            break;
        }
        let Ok(text) = files::resolve(root, &other.path, false).and_then(|p| files::read_text(&p))
        else {
            result.skipped += 1;
            continue;
        };
        budget = budget.saturating_sub(text.len());
        let remaining = 500 - result.hits.len();
        let offsets: Vec<_> = match &search {
            Some(_) if !text.starts_with("<!-- inkstone-image:v1 -->") => vec![],
            Some(q) => {
                let mut start = 0;
                text.split_inclusive('\n')
                    .find_map(|line| {
                        let matched = line.to_lowercase().contains(q).then_some(start);
                        start += line.len();
                        matched
                    })
                    .into_iter()
                    .collect()
            }
            None if !text.contains('[') => vec![],
            None => reference_offsets(&text, &other.path, &doc.path, &doc.id, &covers)
                .take(remaining + 1)
                .collect(),
        };
        if !offsets.is_empty() {
            let hash = files::hash(&text);
            let (mut line, mut previous) = (1, 0);
            result.limited |= offsets.len() > remaining;
            for offset in offsets.into_iter().take(remaining) {
                let prefix = &text[previous..offset];
                line += prefix.matches('\n').count();
                previous = offset;
                let part: String = text[offset..]
                    .chars()
                    .take(140)
                    .take_while(|&ch| ch != '\n')
                    .collect();
                let snippet = part
                    .split("](inkstone-source:")
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                result.hits.push(Hit {
                    id: other.id.clone(),
                    line,
                    snippet,
                    hash: hash.clone(),
                });
            }
        }
    }
    Ok(result)
}
#[tauri::command]
pub async fn note_context(
    state: State<'_, AppState>,
    document_id: String,
    images_query: Option<String>,
) -> Result<Results, String> {
    let ws = crate::workspace(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let doc = checked(&data, &ws.root, &document_id)?;
        scan(&data, &ws.root, &doc, images_query)
    })
    .await
    .map_err(|_| "未能读取关联笔记".to_owned())?
}

fn save_clip(file: &Path, bytes: &[u8]) -> Result<String, String> {
    let dir = file.parent().ok_or("笔记路径无效")?.join("assets");
    if !dir.exists() {
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
    }
    if dir.canonicalize().map_err(|e| e.to_string())? != dir {
        return Err("笔记附件目录已变化".into());
    }
    let name = format!("clip-{}.png", files::hash(bytes));
    let target = dir.join(&name);
    if target.try_exists().map_err(|e| e.to_string())? {
        if !fs::symlink_metadata(&target)
            .is_ok_and(|m| m.is_file() && m.len() == bytes.len() as u64)
            || fs::read(&target).map_err(|e| e.to_string())? != bytes
        {
            return Err("目标图片文件已变化".into());
        }
    } else {
        let mut temp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
        temp.write_all(bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        temp.persist_noclobber(&target).map_err(|e| e.to_string())?;
    }
    Ok(format!("assets/{name}"))
}

// Only dialog selections and OS drops granted to this specific WebView may
// be decoded. Pass bytes to the same bounded re-encoder as clipboard images.
#[tauri::command]
pub async fn note_selected_image(
    app: tauri::AppHandle,
    path: PathBuf,
) -> Result<tauri::ipc::Response, String> {
    use std::io::Read;
    use tauri::Manager;
    let path = path
        .canonicalize()
        .map_err(|_| "无法打开图片，请重新选择")?;
    if !app.asset_protocol_scope().is_allowed(&path) {
        return Err("请通过系统选图窗口选择图片".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let max = 8 * 1024 * 1024;
        if !path.is_file() {
            return Err("请选择图片文件".to_string());
        }
        let mut bytes = Vec::new();
        fs::File::open(path)
            .map_err(|_| "图片已不可用")?
            .take(max + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取图片")?;
        if bytes.len() as u64 > max {
            return Err("图片超过 8 MB".to_string());
        }
        if !(bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || bytes.starts_with(b"\xff\xd8\xff")
            || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(&b"WEBP"[..])))
        {
            return Err("请选择 PNG、JPEG 或 WebP 图片".to_string());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| "读取图片失败".to_string())?
}

#[tauri::command]
pub async fn note_paste_image(
    state: State<'_, AppState>,
    document_id: Option<String>,
    document_path: Option<String>,
    png: String,
) -> Result<String, String> {
    let ws = crate::workspace(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = maintenance::mutation(&data)?;
        let bytes = crate::png_export_bytes(&png)?;
        if bytes.len() > 8 * 1024 * 1024 {
            return Err("粘贴图片最多 8 MB".into());
        }
        documents::with_write_lock(&ws.root, || {
            let path = if let Some(id) = document_id {
                let doc = checked(&data, &ws.root, &id)?;
                organization::check_destination(&library::conn(&data)?, &doc.project_id, "")?;
                doc.path
            } else {
                if library::project_at_root(&data, &ws.root).is_some() {
                    return Err("笔记还未就绪，请稍后重试".into());
                }
                document_path.ok_or("请先保存 Markdown 文档")?
            };
            if !crate::assistant::tasks::is_task_note(&path) {
                return Err("请在普通 Markdown 笔记中插入图片".into());
            }
            let file = files::resolve(&ws.root, &path, false)?;
            if !file.is_file() {
                return Err("请先保存 Markdown 文档".into());
            }
            save_clip(&file, &bytes)
        })
    })
    .await
    .map_err(|_| "粘贴图片失败".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_only_real_relative_links() {
        let find = |text: &str| {
            reference_offsets(
                text,
                "documents/a/note.md",
                "documents/b/b!.md",
                "id",
                &["assets/cover-aa.png".to_string()],
            )
            .next()
            .map(|at| text[..at].matches('\n').count() + 1)
        };
        assert_eq!(find("# Note\n\n[b](../b/b%21.md)"), Some(3));
        assert_eq!(find("![cover](assets/cover-aa.png)"), Some(1));
        assert_eq!(find("![cover](assets/cover-bb.png)"), None);
        assert_eq!(find("`[b](../b/b!.md)`"), None);
        assert_eq!(find("[b](https://example.com/documents/b/b!.md)"), None);
        assert_eq!(find("[b](../../../documents/b/b!.md)"), None);
    }
    #[test]
    fn indexes_each_occurrence_including_versioned_card_links() {
        let id = "00000000-0000-0000-0000-000000000001";
        let h = "a".repeat(64);
        let link = format!("[x](inkstone-source:v2/{id}/{h}/1-1/0-1/{h}/{h}/{h})");
        let body = format!("{link} {link}\n\n[x](inkstone-source:v1/{id}/{h}/3-5)\n\n`{link}`");
        let offsets: Vec<_> = reference_offsets(&body, "a.md", "b.md", id, &[]).collect();
        assert_eq!(offsets, vec![0, link.len() + 1, 2 * link.len() + 3]);
        assert_eq!(
            reference_offsets(&body, "a.md", "b.md", "other", &[]).count(),
            0
        );
    }
    #[test]
    fn pasted_images_are_idempotent_and_never_clobber_edits() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let path = root.join("note.md");
        let name = save_clip(&path, b"abc").unwrap();
        assert_eq!(save_clip(&path, b"abc").unwrap(), name);
        fs::write(root.join(&name), b"edited").unwrap();
        assert!(save_clip(&path, b"abc").is_err());
        assert_eq!(fs::read(root.join(name)).unwrap(), b"edited");
    }
}

// A side-by-side reference has no workspace switch, writer, chat scope, or
// document-open side effects. Only a catalogue id can identify the snapshot.
fn read_reference(data: &Path, project: &str, id: &str) -> Result<String, String> {
    let _guard = maintenance::mutation(data)?;
    let doc = library::get(data, id)?;
    if doc.project_id != project
        || doc.status != "ready"
        || organization::is_archived(data, project)?
    {
        return Err("参照文档已不可用，请重新选择。".into());
    }
    let root = library::existing_project_root(&library::conn(data)?, data, project)?;
    let source = files::resolve(&root, &doc.path, false)?;
    let content = files::read_text(&source)?;
    if content.len() > 4 * 1024 * 1024 {
        return Err("参照快照上限为 4 MiB，请在原空间打开此文档。".into());
    }
    Ok(content)
}

#[tauri::command]
pub async fn reference_snapshot(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
) -> Result<String, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || read_reference(&data, &project_id, &document_id))
        .await
        .map_err(|_| "无法读取参照文档".to_string())?
}

#[tauri::command]
pub async fn save_clipping(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    format: String,
    content: String,
) -> Result<bool, String> {
    let (ext, label, bytes) = match format.as_str() {
        "png" => ("png", "PNG", crate::png_export_bytes(&content)?),
        "md" if !content.trim().is_empty() && content.len() <= 1024 * 1024 => {
            ("md", "Markdown", content.into_bytes())
        }
        _ => return Err("摘录格式或长度无效。".into()),
    };
    let Some(target) =
        crate::export_destination::choose(&app, &format!("Inkstone-摘录.{ext}"), label, ext)
            .await?
    else {
        return Ok(false);
    };
    files::require_document_path(&target)?;
    if target.starts_with(&state.data_dir) {
        return Err("请在资料库之外选择新文件。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut temp = tempfile::NamedTempFile::new_in(target.parent().ok_or("位置无效")?)
            .map_err(|e| e.to_string())?;
        temp.write_all(&bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        temp.persist_noclobber(&target)
            .map_err(|_| "未能导出，请选择可写位置和新文件名。")?;
        Ok(true)
    })
    .await
    .map_err(|_| "无法导出摘录".to_string())?
}

#[cfg(test)]
mod reference_tests {
    use super::*;
    #[test]
    fn reference_requires_correct_active_project_and_ready_document() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let project = library::create_project(d, "参照").unwrap();
        let note = library::create_document(d, &project.id, "同名.md", "读书").unwrap();
        assert!(read_reference(d, "inbox", &note.id).is_err());
        assert_eq!(read_reference(d, &project.id, &note.id).unwrap(), "读书");
        library::trash(d, &note.id, false).unwrap();
        assert!(read_reference(d, &project.id, &note.id).is_err());
    }
}
