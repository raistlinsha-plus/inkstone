//! User-selected external documents never grant access to the parent directory.
use crate::{documents, files, models::FileData, AppState};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct SingleFile(Mutex<Option<(String, PathBuf)>>);
#[derive(serde::Serialize)]
pub struct Picked {
    file: FileData,
    token: String,
}

fn external(path: &Path, data: &Path, active: Option<&Path>) -> Result<(), String> {
    let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !meta.is_file()
        || !files::supported(path)
        || path.canonicalize().ok().as_deref() != Some(path)
    {
        return Err("请选择未移动的本机普通文本文件。".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() > 1 {
            return Err("不能单独编辑带硬链接的文件。".into());
        }
    }
    files::require_document_path(path)?;
    if path.starts_with(data) || active.is_some_and(|root| path.starts_with(root)) {
        return Err("该文件由书房或当前目录管理，请从文档列表打开。".into());
    }
    Ok(())
}
// Preserve the final component until we have checked the selected file itself.
// An alias must never turn "Save" into an edit of an unrelated target.
fn selected_path(chosen: &Path) -> Result<PathBuf, String> {
    if !chosen.is_absolute() || !chosen.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err("请选择本地普通文件，不能选择符号链接。".into());
    }
    let parent = chosen
        .parent()
        .ok_or("文件位置无效")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    Ok(parent.join(chosen.file_name().ok_or("文件名无效")?))
}
#[tauri::command]
pub async fn choose_single_document(
    app: AppHandle,
    state: State<'_, AppState>,
    single: State<'_, SingleFile>,
) -> Result<Option<Picked>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("打开单个文件 · 不加入空间")
        .add_filter("Text", &["md", "markdown", "txt", "json", "mmd"])
        .pick_file(move |p| {
            let _ = tx.send(p);
        });
    let Some(chosen) = rx.await.map_err(|_| "未完成选择")? else {
        return Ok(None);
    };
    let path = selected_path(&chosen.into_path().map_err(|_| "请选择本地文件")?)?;
    let ws = crate::workspace(&state).ok();
    external(
        &path,
        &state.data_dir,
        ws.as_ref().map(|w| w.root.as_path()),
    )?;
    let content = files::read_text(&path)?;
    let file = FileData {
        path: path
            .file_name()
            .ok_or("文件名不可用")?
            .to_string_lossy()
            .into_owned(),
        hash: files::hash(&content),
        content,
        draft: None,
        missing: false,
    };
    let token = uuid::Uuid::new_v4().to_string();
    let mut slot = single.0.lock().map_err(|_| "文件繁忙")?;
    if slot.is_some() {
        return Err("请先关闭单文件窗口。".into());
    }
    *slot = Some((token.clone(), path));
    Ok(Some(Picked { file, token }))
}

fn validate(content: &str) -> Result<(), String> {
    if content.len() as u64 > files::MAX_FILE || content.contains('\0') {
        return Err("超出文本编辑上限。".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn single_document_save(
    state: State<'_, AppState>,
    single: State<'_, SingleFile>,
    token: String,
    content: String,
    expected_hash: String,
) -> Result<String, String> {
    validate(&content)?;
    let slot = single.0.lock().map_err(|_| "文件繁忙")?;
    let path = &slot
        .as_ref()
        .filter(|(id, _)| *id == token)
        .ok_or("文件已关闭")?
        .1;
    let ws = crate::workspace(&state).ok();
    documents::with_write_lock(path, || {
        external(path, &state.data_dir, ws.as_ref().map(|w| w.root.as_path()))?;
        if path
            .metadata()
            .map_err(|e| e.to_string())?
            .permissions()
            .readonly()
        {
            return Err("文件只读，请另存副本。".into());
        }
        documents::commit_text(path, content.as_bytes(), &expected_hash, None)
    })?;
    Ok(files::hash(content))
}
#[tauri::command]
pub fn single_document_close(single: State<'_, SingleFile>, token: String) -> Result<(), String> {
    let mut slot = single.0.lock().map_err(|_| "文件繁忙")?;
    if slot.as_ref().is_some_and(|(id, _)| *id == token) {
        *slot = None
    }
    Ok(())
}
#[tauri::command]
pub async fn export_peer_copy(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    content: String,
) -> Result<bool, String> {
    validate(&content)?;
    let file = Path::new(&name)
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("Copy.md");
    let ext = Path::new(file)
        .extension()
        .and_then(|v| v.to_str())
        .filter(|_| files::supported(Path::new(file)))
        .unwrap_or("md");
    let Some(path) =
        crate::export_destination::choose(&app, &format!("Copy-{file}"), "Text", ext).await?
    else {
        return Ok(false);
    };
    files::require_document_path(&path)?;
    if path.starts_with(&state.data_dir) {
        return Err("请选择资料库之外的位置。".into());
    }
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| "请选择一个未使用的文件名。")?;
    f.write_all(content.as_bytes())
        .and_then(|_| f.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(true)
}
const REFERENCE_PATH: &str = "index.html?reference";
fn reference_url(main: &Url, dev_url: Option<&Url>) -> Result<Url, String> {
    let target = main
        .join("/index.html?reference")
        .map_err(|e| e.to_string())?;
    if target.as_str() == "tauri://localhost/index.html?reference"
        || target.as_str() == "http://tauri.localhost/index.html?reference"
        || target.as_str() == "https://tauri.localhost/index.html?reference"
        || dev_url
            .and_then(|u| u.join("/index.html?reference").ok())
            .as_ref()
            == Some(&target)
    {
        return Ok(target);
    }
    Err("请从本机书房窗口打开只读快照。".into())
}
#[tauri::command]
pub async fn detach_reading(app: AppHandle, title: String, content: String) -> Result<(), String> {
    validate(&content)?;
    if content.len() > 4 * 1024 * 1024 {
        return Err("独立参考窗支持 4 MiB 以内的文本。".into());
    }
    let text = serde_json::to_string(&content)
        .map_err(|e| e.to_string())?
        .replace('<', "\\u003c");
    let id = format!("reference-{}", uuid::Uuid::new_v4());
    let main = app
        .get_webview_window("main")
        .ok_or("书房窗口未就绪")?
        .url()
        .map_err(|e| e.to_string())?;
    let dev = if tauri::is_dev() {
        app.config().build.dev_url.as_ref()
    } else {
        None
    };
    let target = reference_url(&main, dev)?;
    let expected = serde_json::to_string(target.as_str()).map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(&app, id, WebviewUrl::App(REFERENCE_PATH.into()))
        .title(format!(
            "{} · 只读快照",
            title.chars().take(100).collect::<String>()
        ))
        .inner_size(660., 780.)
        .min_inner_size(330., 280.)
        .initialization_script(format!("if(window===window.top && location.href==={expected}){{window.__INKSTONE_READONLY__={text};}}"))
        .on_navigation(move |url| *url == target)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshot_is_bound_to_one_app_document() {
        let parse = |url: &str| Url::parse(url).unwrap();
        let mac = reference_url(&parse("tauri://localhost/"), None).unwrap();
        assert_eq!(mac.as_str(), "tauri://localhost/index.html?reference");
        let dev = parse("http://127.0.0.1:1420/");
        let target = reference_url(&dev, Some(&dev)).unwrap();
        assert_eq!(
            target.as_str(),
            "http://127.0.0.1:1420/index.html?reference"
        );
        assert!(reference_url(&dev, None).is_err());
        assert!(reference_url(&parse("http://127.0.0.1:1421/"), Some(&dev)).is_err());
        assert_ne!(target, parse("http://127.0.0.1:1420/other?reference"));
    }
    #[test]
    #[cfg(unix)]
    fn reject_aliases_before_resolving_them() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("story.txt");
        std::fs::write(&file, "原件").unwrap();
        let alias = dir.path().join("alias.txt");
        std::os::unix::fs::symlink(&file, &alias).unwrap();
        assert!(selected_path(&alias).is_err());
        assert_eq!(selected_path(&file).unwrap(), file.canonicalize().unwrap());
        let link = dir.path().join("copy.txt");
        std::fs::hard_link(&file, &link).unwrap();
        assert!(external(
            &selected_path(&file).unwrap(),
            &dir.path().join("data"),
            None
        )
        .is_err());
    }
    #[test]
    fn outside_only_and_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("story.md");
        std::fs::write(&file, "旧稿").unwrap();
        let file = file.canonicalize().unwrap();
        let root = file.parent().unwrap();
        let data = root.join("data");
        assert!(external(&file, &data, Some(root)).is_err());
        assert!(external(&file, root, None).is_err());
        assert!(external(&file, &data, None).is_ok());
        let hash = files::hash("旧稿");
        std::fs::write(&file, "外部更新").unwrap();
        assert!(documents::commit_text(&file, b"new", &hash, None).is_err());
        assert_eq!(files::read_text(&file).unwrap(), "外部更新");
    }
}
