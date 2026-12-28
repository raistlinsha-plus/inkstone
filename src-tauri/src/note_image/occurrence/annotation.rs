//! Local annotation. Never modify the referenced image in place. Each document
//! gets a single checked write and the same undo receipt used for AI edits.
use super::*;
use crate::note_image::Preview;
use base64::Engine;
use std::collections::BTreeSet;

#[derive(Serialize)]
pub struct Original {
    hash: String,
    url: String,
}
#[derive(Serialize)]
pub struct Matches {
    entries: Vec<Entry>,
    incomplete: bool,
}
fn pixels(path: &Path) -> Result<Vec<u8>, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
        return Err("本地批注支持 8 MB 以内的 PNG 和 JPEG 图片".into());
    }
    std::fs::read(path).map_err(|e| e.to_string())
}
// Preflight encoded dimensions before WebKit allocates a decoded bitmap.
// JPEG EXIF thumbnails have their own headers. Skip each application segment
// by its declared length and accept only the main image's frame.
fn frame(bytes: &[u8]) -> Option<(&'static str, u32, u32)> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") && bytes.len() >= 33 {
        return Some((
            "png",
            u32::from_be_bytes(bytes[16..20].try_into().ok()?),
            u32::from_be_bytes(bytes[20..24].try_into().ok()?),
        ));
    }
    let mut rest = bytes.strip_prefix(&[0xff, 0xd8])?;
    loop {
        rest = rest.strip_prefix(&[0xff])?;
        while rest.first() == Some(&0xff) {
            rest = &rest[1..];
        }
        let (&marker, body) = rest.split_first()?;
        if matches!(marker, 0 | 1 | 0xd0..=0xda) {
            return None;
        }
        let size = u16::from_be_bytes(body.get(..2)?.try_into().ok()?) as usize;
        if size < 2 {
            return None;
        }
        let seg = body.get(..size)?;
        if matches!(marker,0xc0..=0xc3|0xc5..=0xc7|0xc9..=0xcb|0xcd..=0xcf) {
            if size < 11 || size != 8 + 3 * seg[7] as usize {
                return None;
            }
            return Some((
                "jpeg",
                u16::from_be_bytes([seg[5], seg[6]]) as u32,
                u16::from_be_bytes([seg[3], seg[4]]) as u32,
            ));
        }
        rest = &body[size..];
    }
}

fn checked_format(bytes: &[u8]) -> Result<&'static str, String> {
    let (mime, w, h) = frame(bytes).ok_or("本地批注支持完整的 PNG 和 JPEG 图片")?;
    if w == 0 || h == 0 || w > 8192 || h > 8192 || w * h > 16_000_000 {
        return Err("批注图片尺寸需在 8192 像素、1600 万像素以内，请先缩小".into());
    }
    Ok(mime)
}
fn original(data: &Path, target: &Selection) -> Result<Original, String> {
    let (doc, ws, file) = read_note(data, &target.note)?;
    let path = image_path(&ws, &doc, &selected(&file, target)?)?;
    let bytes = pixels(&path)?;
    let mime = checked_format(&bytes)?;
    Ok(Original {
        hash: files::hash(&bytes),
        url: format!(
            "data:image/{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ),
    })
}
fn usages(data: &Path, target: &Selection, digest: &str) -> Result<Matches, String> {
    let (doc, ws, main) = read_note(data, &target.note)?;
    let path = image_path(&ws, &doc, &selected(&main, target)?)?;
    let bytes = pixels(&path)?;
    if files::hash(&bytes) != digest {
        return Err("原图已变化，请重新打开".into());
    }
    let mut out = Matches {
        entries: vec![],
        incomplete: false,
    };
    let mut scanned = 0;
    let mut total = 0u64;
    let mut seen = std::collections::HashMap::new();
    for d in library::list(data)?.documents.into_iter().filter(|d| {
        d.project_id == doc.project_id
            && d.status == "ready"
            && crate::assistant::tasks::is_task_note(&d.path)
    }) {
        scanned += 1;
        if scanned > 500 || total > 128 * 1024 * 1024 {
            out.incomplete = true;
            break;
        }
        let Ok((_, _, file)) = read_note(data, &d.id) else {
            out.incomplete = true;
            continue;
        };
        total += file.content.len() as u64;
        let mut prev = 0;
        let mut line = 1;
        for i in images(&file.content) {
            if out.entries.len() >= 200 || total > 128 * 1024 * 1024 {
                out.incomplete = true;
                break;
            }
            let Ok(p) = image_path(&ws, &d, &i) else {
                out.incomplete = true;
                continue;
            };
            let same = *seen.entry(p.clone()).or_insert_with(|| {
                if std::fs::metadata(&p).map(|m| m.len()).ok() != Some(bytes.len() as u64) {
                    return false;
                }
                total += bytes.len() as u64;
                pixels(&p).is_ok_and(|v| v == bytes)
            });
            if same {
                line += file.content[prev..i.span.start].matches('\n').count();
                prev = i.span.start;
                out.entries.push(Entry {
                    selection: Selection {
                        note: d.id.clone(),
                        revision: file.hash.clone(),
                        start: i.span.start,
                    },
                    line,
                    context: format!(
                        "{} [⋯] {}",
                        file.content[..i.span.start]
                            .chars()
                            .rev()
                            .take(28)
                            .collect::<String>()
                            .chars()
                            .rev()
                            .collect::<String>(),
                        file.content[i.span.end..]
                            .chars()
                            .take(28)
                            .collect::<String>()
                    ),
                    name: d.title.clone(),
                    path: d.path.clone(),
                })
            }
        }
    }
    Ok(out)
}
fn apply(data: &Path, targets: &[Selection], hash: &str, png: &str) -> Result<Receipt, String> {
    let _permit = maintenance::mutation(data)?;
    let target = targets.first().ok_or("请先选择图片")?;
    if targets.len() > 200
        || targets
            .iter()
            .any(|s| s.note != target.note || s.revision != target.revision)
    {
        return Err("请逐篇核对引用".into());
    }
    let bytes = crate::png_export_bytes(png)?;
    checked_format(&bytes)?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("批注图片超过 8 MB，请裁剪或另存".into());
    }
    let (doc, ws, _) = read_note(data, &target.note)?;
    organization::check_destination(&library::conn(data)?, &doc.project_id, "")?;
    documents::with_write_lock(&ws.root, || {
        let (now, _, file) = read_note(data, &target.note)?;
        if doc.path != now.path || doc.project_id != now.project_id || file.hash != target.revision
        {
            return Err("笔记已变化，请重新核对".into());
        }
        let mut ids = targets.iter().map(|s| s.start).collect::<BTreeSet<_>>();
        let new_hash = files::hash(&bytes);
        let asset = Preview {
            attachment: format!("markup-{new_hash}.png"),
            image_hash: new_hash,
            note_hash: file.hash.clone(),
            markdown: String::new(),
            tail: String::new(),
        };
        let mut edits = vec![];
        let mut checked = BTreeSet::new();
        for i in images(&file.content) {
            if !ids.remove(&i.span.start) {
                continue;
            }
            let path = image_path(&ws, &doc, &i)?;
            if checked.insert(path.clone()) && files::hash(pixels(&path)?) != hash {
                return Err("原图已变化，未替换".into());
            }
            let alt = i
                .name
                .replace('\\', "\\\\")
                .replace('[', "\\[")
                .replace(']', "\\]");
            let title = if i.title.is_empty() {
                String::new()
            } else {
                format!(
                    " \"{}\"",
                    i.title.replace('\\', "\\\\").replace('"', "\\\"")
                )
            };
            edits.push((
                i.span,
                format!("![{alt}](assets/{}{title})", asset.attachment),
            ));
        }
        if !ids.is_empty()
            || edits.len() != targets.len()
            || edits.windows(2).any(|w| w[0].0.end > w[1].0.start)
        {
            return Err("配图位置已变化，请重新选择".into());
        }
        let start = edits[0].0.start;
        let end = edits.last().unwrap().0.end;
        let old = &file.content[start..end];
        let mut after = file.content.clone();
        for (span, text) in edits.into_iter().rev() {
            after.replace_range(span, &text)
        }
        if after == file.content {
            return Err("此处已使用这张配图".into());
        }
        let new = &after[start..after.len() - (file.content.len() - end)];
        let path = files::resolve(&ws.root, &doc.path, false)?;
        let (dst, exists) = attachment_path(path.parent().ok_or("目录无效")?, &asset)?;
        if !exists {
            write_attachment(&dst, &bytes)?
        }
        receipts(data)?.execute("INSERT OR REPLACE INTO note_image_edits(note,after_hash,start,old_md,new_md) VALUES(?,?,?,?,?)",
            params![doc.id,files::hash(&after),start,old,new]).map_err(|e|e.to_string())?;
        let saved = documents::save_if_clean(&ws, data, &doc.path, &after, &file.hash)?;
        Ok(Receipt {
            before: file.content,
            after,
            hash: saved.hash,
            warning: saved.warning,
        })
    })
}
#[tauri::command]
pub async fn annotation_original(
    state: State<'_, AppState>,
    target: Selection,
) -> Result<Original, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || original(&data, &target))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn annotation_usages(
    state: State<'_, AppState>,
    target: Selection,
    hash: String,
) -> Result<Matches, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || usages(&data, &target, &hash))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn annotation_apply(
    state: State<'_, AppState>,
    targets: Vec<Selection>,
    hash: String,
    png: String,
) -> Result<Receipt, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || apply(&data, &targets, &hash, &png))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preflights_png_and_jpeg_before_decoding() {
        let mut data = include_bytes!("../../../native/fixtures/media-board.png").to_vec();
        assert_eq!(checked_format(&data).unwrap(), "png");
        data[16..20].copy_from_slice(&8193u32.to_be_bytes());
        assert!(checked_format(&data).is_err());
        data[16..20].copy_from_slice(&4001u32.to_be_bytes());
        data[20..24].copy_from_slice(&4000u32.to_be_bytes());
        assert!(checked_format(&data).is_err());
        let mut jpeg = [
            255, 216, 255, 225, 0, 4, 255, 192, 255, 194, 0, 11, 8, 0, 90, 0, 120, 1, 1, 0x11, 0,
        ];
        assert_eq!(frame(&jpeg), Some(("jpeg", 120, 90)));
        for i in 0..jpeg.len() {
            assert!(frame(&jpeg[..i]).is_none())
        }
        jpeg[13] = 99;
        assert!(checked_format(&jpeg).is_err());
    }

    #[test]
    fn selects_distinct_locations_and_keeps_saved_note_if_second_changed() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let p = library::create_project(data, "同图").unwrap();
        let md = "前 🪷 ![同图](shared.png) 中 ![同图](shared.png) 后";
        let a = library::create_document(data, &p.id, "报价甲.md", md).unwrap();
        let b = library::create_document(data, &p.id, "报价乙.md", "![同图](shared.png)").unwrap();
        let root = library::project_root(data, &p.id).unwrap();
        let raw = include_bytes!("../../../native/fixtures/media-board.png");
        for doc in [&a, &b] {
            std::fs::write(
                root.join(&doc.path).parent().unwrap().join("shared.png"),
                raw,
            )
            .unwrap();
        }
        let first = gallery(data, &a.id).unwrap().entries[0].selection.clone();
        let input = original(data, &first).unwrap();
        let results = usages(data, &first, &input.hash).unwrap();
        assert!(!results.incomplete);
        assert_eq!(results.entries.len(), 3);
        let hits: Vec<_> = results
            .entries
            .iter()
            .filter(|e| e.selection.note == a.id)
            .collect();
        assert_ne!(hits[0].context, hits[1].context);
        let receipt = apply(data, &[hits[1].selection.clone()], &input.hash, &input.url).unwrap();
        assert!(receipt
            .after
            .starts_with("前 🪷 ![同图](shared.png) 中 ![同图](assets/markup-"));
        let stale = results
            .entries
            .iter()
            .find(|e| e.selection.note == b.id)
            .unwrap();
        std::fs::write(root.join(&b.path), "手工修改").unwrap();
        assert!(apply(data, &[stale.selection.clone()], &input.hash, &input.url).is_err());
        assert_eq!(
            std::fs::read_to_string(root.join(&b.path)).unwrap(),
            "手工修改"
        );
        assert_eq!(undo(data, &a.id, &receipt.hash).unwrap().after, md);
    }
    #[test]
    fn same_document_multiple_positions_checked_together_and_undoable() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let p = library::create_project(data, "示例").unwrap();
        let md = "# 预算\n\n![甲](shared.png)\n\n中间的文字\n\n![乙](shared.png)";
        let d = library::create_document(data, &p.id, "甲.md", md).unwrap();
        let root = library::project_root(data, &p.id).unwrap();
        let path = root.join(&d.path).parent().unwrap().join("shared.png");
        let raw = include_bytes!("../../../native/fixtures/media-board.png");
        std::fs::write(&path, raw).unwrap();
        let targets = gallery(data, &d.id)
            .unwrap()
            .entries
            .into_iter()
            .map(|e| e.selection)
            .collect::<Vec<_>>();
        let input = original(data, &targets[0]).unwrap();
        assert_eq!(
            usages(data, &targets[0], &input.hash)
                .unwrap()
                .entries
                .len(),
            2
        );
        assert!(apply(data, &targets, "bad", &input.url).is_err());
        let change = apply(data, &targets, &input.hash, &input.url).unwrap();
        assert_eq!(change.after.matches("assets/markup-").count(), 2);
        assert!(apply(data, &targets, &input.hash, &input.url).is_err());
        assert_eq!(undo(data, &d.id, &change.hash).unwrap().after, md);
        assert_eq!(std::fs::read(path).unwrap(), raw);
    }
}
