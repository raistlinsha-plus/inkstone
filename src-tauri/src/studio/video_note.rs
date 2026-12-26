//! Notes own an independent, content-addressed copy. A portable attachment
//! must never depend on the Studio cache or a provider URL.
use super::{local_video, ordinary, Result};
use crate::{assistant::tasks, documents, files, library, maintenance, organization, AppState};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::State;

const LIMIT: usize = 128 * 1024 * 1024; // maintenance::hash_file backup bound
#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    id: String,
    note: String,
    note_hash: String,
    tail: String,
    hash: String,
    bytes: u64,
    markdown: String,
}
#[derive(Serialize)]
pub struct Receipt {
    before: String,
    after: String,
    hash: String,
    warning: Option<String>,
}
fn fingerprint(path: &Path) -> Result<(u64, String)> {
    ordinary(path, LIMIT)
        .map_err(|_| "请插入不超过 128 MB 的已下载短片，较大的视频可单独导出 MP4")?;
    let mut bytes = [0; 16];
    fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut bytes))
        .map_err(|_| "无法读取本地视频")?;
    if &bytes[4..8] != b"ftyp" {
        return Err("视频格式无效".into());
    }
    maintenance::hash_file(path)
}
fn target(data: &Path, id: &str) -> Result<library::Document> {
    let doc = library::get(data, id)?;
    if doc.status != "ready" || !tasks::is_task_note(&doc.path) {
        return Err("请选择已保存的普通 Markdown 笔记".into());
    }
    organization::check_destination(&library::conn(data)?, &doc.project_id, "")?;
    Ok(doc)
}
fn preview(data: &Path, id: &str, path: &Path, note: &str) -> Result<Preview> {
    let doc = target(data, note)?;
    let ws = documents::library_workspace(data, &doc.project_id)?;
    let contents = documents::read(&ws, data, &doc.path)?;
    if contents.missing || contents.draft.is_some() {
        return Err("请先保存目标笔记的编辑".into());
    }
    let (bytes, hash) = fingerprint(path)?;
    let markdown = format!("[MP4 · {}](assets/clip-{hash}.mp4)", &hash[..8]);
    Ok(Preview {
        id: id.to_owned(),
        note: note.to_owned(),
        tail: contents.content.trim_end().chars().rev().take(120).collect::<String>().chars().rev().collect(),
        note_hash: contents.hash,
        hash,
        bytes,
        markdown,
    })
}
fn copy(source: &Path, parent: &Path, hash: &str) -> Result<(PathBuf, bool)> {
    let dir = parent.join("assets");
    if !dir.try_exists().map_err(|e| e.to_string())? {
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
    }
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir())
        || dir.canonicalize().map_err(|e| e.to_string())? != dir
    {
        return Err("附件目录已变化".into());
    }
    let out = dir.join(format!("clip-{hash}.mp4"));
    if out.try_exists().map_err(|e| e.to_string())? {
        if fingerprint(&out)?.1 != hash {
            return Err("已有视频附件内容不符".into());
        }
        return Ok((out, false));
    }
    let mut staged = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    let input = fs::File::open(source).map_err(|e| e.to_string())?;
    std::io::copy(&mut input.take(LIMIT as u64 + 1), &mut staged).map_err(|e| e.to_string())?;
    staged.as_file().sync_all().map_err(|e| e.to_string())?;
    if fingerprint(staged.path())?.1 != hash {
        return Err("短片已变化，请重新预览".into());
    }
    staged.persist_noclobber(&out).map_err(|e| e.to_string())?;
    Ok((out, true))
}
// Only exact note-owned links produced by this writer may add video
// bytes to a bundle. Never copy an arbitrary link, ancestor or symlink.
pub(crate) fn export_clip(
    note: &Path,
    relative: &str,
    source: &Path,
    folder: &Path,
) -> Result<bool> {
    let Some(hash) = relative
        .strip_prefix("assets/clip-")
        .and_then(|s| s.strip_suffix(".mp4"))
    else {
        return Ok(false);
    };
    if hash.len() != 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        || note
            .parent()
            .is_none_or(|base| base.join(relative) != source)
    {
        return Ok(false);
    }
    if fingerprint(source)?.1 != hash {
        return Err("视频附件已变化，请核对后再导出".into());
    }
    // A macOS export stage under /var may resolve below /private/var.
    let stage = folder.canonicalize().map_err(|e| e.to_string())?;
    copy(source, &stage, hash)?;
    Ok(true)
}
fn append(data: &Path, id: &str, path: &Path, note: &str, approved: &Preview) -> Result<Receipt> {
    let _permit = maintenance::mutation(data)?;
    let checked = preview(data, id, path, note)?;
    let doc = target(data, note)?;
    let ws = documents::library_workspace(data, &doc.project_id)?;
    documents::with_write_lock(&ws.root, || {
        let fresh = documents::read(&ws, data, &doc.path)?;
        if fresh.missing || fresh.draft.is_some() {
            return Err("请先保存目标笔记的编辑".into());
        }
        if approved.id != id
            || approved.note != note
            || checked.hash != approved.hash
            || checked.markdown != approved.markdown
            || checked.bytes != approved.bytes
        {
            return Err("目标或视频已变化，请重新预览".into());
        }
        let exists = fresh.content.lines().any(|s| s == checked.markdown);
        if !exists && (fresh.hash != approved.note_hash || fresh.hash != checked.note_hash) {
            return Err("笔记已变化，请重新预览".into());
        }
        let source = files::resolve(&ws.root, &doc.path, false)?;
        let (out, added) = copy(
            path,
            source.parent().ok_or("目标目录不可用")?,
            &checked.hash,
        )?;
        if exists {
            return Ok(Receipt {
                before: fresh.content.clone(),
                after: fresh.content,
                hash: fresh.hash,
                warning: None,
            });
        }
        let after = format!("{}\n\n{}\n", fresh.content, checked.markdown);
        match documents::save_if_clean(&ws, data, &doc.path, &after, &fresh.hash) {
            Ok(saved) => Ok(Receipt {
                before: fresh.content,
                after,
                hash: saved.hash,
                warning: saved.warning,
            }),
            Err(e) => {
                if added && fingerprint(&out).is_ok_and(|(_, hash)| hash == checked.hash) {
                    let _ = fs::remove_file(out);
                }
                Err(e)
            }
        }
    })
}

#[tauri::command]
pub async fn video_note_preview(
    state: State<'_, AppState>,
    project_id: String,
    id: String,
    note: String,
) -> Result<Preview> {
    let path = local_video(&state, &project_id, &id)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || preview(&data, &id, &path, &note))
        .await
        .map_err(|_| "无法预览视频插入")?
}
#[tauri::command]
pub async fn video_note_append(
    state: State<'_, AppState>,
    project_id: String,
    id: String,
    note: String,
    approved: Preview,
) -> Result<Receipt> {
    let path = local_video(&state, &project_id, &id)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || append(&data, &id, &path, &note, &approved))
        .await
        .map_err(|_| "视频插入失败")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mp4_survives_cache_deletion_backup_and_bundle() {
        let temp = tempfile::tempdir().unwrap();
        let data_dir = tempfile::tempdir().unwrap();
        let data = data_dir.path();
        let video = temp.path().join("source.mp4");
        let bytes = b"0000ftypmp42....";
        fs::write(&video, bytes).unwrap();
        let doc = library::create_document(data, "inbox", "Clip.md", "# Clip").unwrap();
        let mut ok = preview(data, "video", &video, &doc.id).unwrap();
        ok.note_hash.clear();
        assert!(append(data, "video", &video, &doc.id, &ok).is_err());
        let ok = preview(data, "video", &video, &doc.id).unwrap();
        assert!(append(data, "other", &video, &doc.id, &ok).is_err());
        let first = append(data, "video", &video, &doc.id, &ok).unwrap();
        assert_eq!(
            append(data, "video", &video, &doc.id, &ok).unwrap().after,
            first.after
        );
        fs::remove_file(video).unwrap();
        let link = format!("assets/clip-{}.mp4", ok.hash);
        let plan = |dest| {
            library::bundle::plan(data, "inbox", Some(&doc.id), Default::default(), dest).unwrap()
        };
        let package = temp.path().join("package.zip");
        let digest = plan(None).digest;
        assert!(plan(Some((&package, &digest))).files.contains(&link));
        let mut zip = zip::ZipArchive::new(fs::File::open(package).unwrap()).unwrap();
        let mut content = Vec::new();
        zip.by_name(&format!("Inkstone文档/{link}"))
            .unwrap()
            .read_to_end(&mut content)
            .unwrap();
        assert_eq!(content, bytes);
        let backup = temp.path().join("backup.zip");
        maintenance::create_backup(data, &backup).unwrap();
        let restored = temp.path().join("restored");
        maintenance::restore_backup(&backup, &restored, data).unwrap();
        let path = library::project_root(&restored, "inbox")
            .unwrap()
            .join(doc.path);
        assert_eq!(fs::read(path.parent().unwrap().join(link)).unwrap(), bytes);
    }
}
