use crate::{files, library, AppState};
use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const WINDOW: u64 = 128 * 1024;
const LIMIT: u64 = 100 * 1024 * 1024;

#[derive(Serialize)]
pub(crate) struct Page {
    text: String,
    stamp: String,
    pages: u64,
    size: u64,
}

fn identity(file: &std::fs::File) -> Result<(u64, String), String> {
    let info = file.metadata().map_err(|e| e.to_string())?;
    if !info.is_file() || info.len() > LIMIT {
        return Err("仅支持不超过 100 MiB 的 UTF-8 文档".into());
    }
    let time = info.modified().map_err(|e| e.to_string())?;
    Ok((info.len(), format!("{}:{time:?}", info.len())))
}
fn page_at(path: &Path, page: u64, stamp: Option<String>) -> Result<Page, String> {
    files::require_document_path(path)?;
    if !files::supported(path) {
        return Err("不支持的文档类型".into());
    }
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let (size, token) = identity(&file)?;
    let changed = "文档已变化，请关闭后重新打开。";
    if stamp.as_ref().is_some_and(|s| s != &token) {
        return Err(changed.into());
    }
    let pages = size.div_ceil(WINDOW);
    if page >= pages {
        return Err("没有这一页".into());
    }
    let start = page * WINDOW;
    let mut data = vec![0; (size - start).min(WINDOW + 4) as usize];
    file.seek(SeekFrom::Start(start))
        .map_err(|e| e.to_string())?;
    file.read_exact(&mut data).map_err(|e| e.to_string())?;
    if identity(&file)?.1 != token {
        return Err(changed.into());
    }
    // A multibyte character belongs to the window holding its first byte.
    let align = |mut offset: usize| {
        let end = offset + 3;
        while offset < end && data.get(offset).is_some_and(|b| b & 0xc0 == 0x80) {
            offset += 1
        }
        offset
    };
    let first = if page == 0 { 0 } else { align(0) };
    let end = align(data.len().min(WINDOW as usize));
    let text = std::str::from_utf8(&data[first..end]).map_err(|_| "此段不是有效 UTF-8 文本")?;
    if text.contains('\0') {
        return Err("无法将二进制文件作为文本打开".into());
    }
    Ok(Page {
        text: text.to_owned(),
        pages,
        stamp: token,
        size,
    })
}

#[tauri::command]
pub(crate) async fn read_large_page(
    state: tauri::State<'_, AppState>,
    path: String,
    workspace_root: String,
    page: u64,
    stamp: Option<String>,
) -> Result<Page, String> {
    let ws = crate::workspace(&state)?;
    if ws.root != Path::new(&workspace_root) {
        return Err("工作区已切换".into());
    }
    library::lifecycle::require_ready(&state.data_dir, &ws, &path)?;
    if library::project_at_root(&state.data_dir, &ws.root).is_some()
        && library::title_for(&state.data_dir, &ws.root, &path).is_none()
    {
        return Err("文档不可用".into());
    }
    page_at(&files::resolve(&ws.root, &path, false)?, page, stamp)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pages_are_bounded_and_preserve_utf8() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("large.md");
        let text = format!("{}🌿中文\r\n尾", "x".repeat(WINDOW as usize - 1));
        std::fs::write(&path, &text).unwrap();
        let first = page_at(&path, 0, None).unwrap();
        let second = page_at(&path, 1, Some(first.stamp.clone())).unwrap();
        assert_eq!(first.text + &second.text, text);
        assert!(page_at(&path, 2, None).is_err());
        let out = std::fs::File::create(&path).unwrap();
        out.set_len(LIMIT).unwrap();
        assert!(page_at(&path, 0, Some(first.stamp)).is_err());
        assert_eq!(identity(&out).unwrap().0, LIMIT);
        out.set_len(LIMIT + 1).unwrap();
        assert!(identity(&out).is_err());
    }
}
