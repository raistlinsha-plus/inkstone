use crate::{documents, files, library, organization, AppState, FileData, Workspace};
use std::{
    collections::HashSet,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, LazyLock, Mutex},
    time::{Duration, Instant},
};
use tauri::State;

pub(super) const PENDING: &str = "（本机文字识别未完成）";
type Job = (PathBuf, String);
static ACTIVE: LazyLock<Mutex<HashSet<Job>>> = LazyLock::new(Mutex::default);
static QUEUE: LazyLock<mpsc::Sender<Job>> = LazyLock::new(|| {
    let (tx, rx) = mpsc::channel::<Job>();
    std::thread::spawn(move || {
        for job in rx {
            let _ = recognize(&job.0, &job.1);
            ACTIVE
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&job);
        }
    });
    tx
});

pub(crate) fn schedule(data: &Path, id: &str) {
    let job = (data.to_owned(), id.to_owned());
    let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
    if active.insert(job.clone()) && QUEUE.send(job.clone()).is_err() {
        active.remove(&job);
    }
}

pub(crate) fn resume(data: PathBuf) {
    if !library::base(&data).join("catalog.sqlite3").exists() {
        return;
    }
    std::thread::spawn(move || {
        let Ok(db) = library::conn(&data) else { return };
        let Ok(mut q) = db.prepare("SELECT DISTINCT o.document FROM image_origins o JOIN documents d ON d.id=o.document WHERE d.status='ready'") else {return};
        let Ok(rows) = q.query_map([], |row| row.get::<_, String>(0)) else {
            return;
        };
        for id in rows.flatten() {
            schedule(&data, &id);
        }
    });
}

fn section(content: &str) -> Option<(usize, usize)> {
    if !content.starts_with("<!-- inkstone-image:v1 -->") {
        return None;
    }
    let marker = "\n## 图中文字\n";
    let start = content.find(marker)? + marker.len();
    let end = content[start..]
        .find("\n## ")
        .map_or(content.len(), |i| start + i);
    Some((start, end))
}

fn read_image(data: &Path, id: &str) -> Result<(library::Document, Workspace, FileData), String> {
    let doc = library::get(data, id)?;
    if doc.status != "ready" || organization::is_archived(data, &doc.project_id)? {
        return Err("图片已移出或所属空间已归档".into());
    }
    let ws = documents::library_workspace(data, &doc.project_id)?;
    let file = documents::read(&ws, data, &doc.path)?;
    if section(&file.content).is_none() {
        return Err("这篇文档没有图片文字区".into());
    }
    Ok((doc, ws, file))
}

fn pending(content: &str) -> bool {
    section(content).is_some_and(|(from, to)| content[from..to].trim() == PENDING)
}

fn recognize(data: &Path, id: &str) -> Result<(), String> {
    let (doc, ws, file) = read_image(data, id)?;
    if !pending(&file.content) || file.draft.is_some() {
        return Ok(());
    }
    let path = files::resolve(&ws.root, &doc.path, false)?;
    let original = super::stored_asset(&path, false)?;
    let hash = super::image_fingerprint(&original)?;
    let text = native_text(&original)?;
    if text.trim() != PENDING {
        apply(data, id, &hash, &text)?;
    }
    Ok(())
}

// Native recognition runs in its own process: a stalled OS request must not retain
// this photo's running state or block all other generated pictures indefinitely.
const NATIVE_TIMEOUT: Duration = Duration::from_secs(300);
const RESULT_PREFIX: &str = "INKSTONE_NATIVE_OCR_RESULT ";

pub(crate) fn handle_helper_invocation() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--inkstone-local-image-ocr")) {
        let Some(format) = args.next().and_then(|arg| arg.into_string().ok()) else {
            std::process::exit(2)
        };
        if args.next().is_some() {
            std::process::exit(2)
        }
        std::process::exit(write_native_text(&format));
    }
}

fn write_native_text(format: &str) -> i32 {
    // The worker only receives image bytes on stdin. It cannot open caller-supplied paths.
    if !matches!(
        format,
        "jpg" | "jpeg" | "png" | "heic" | "heif" | "webp" | "gif"
    ) {
        return 2;
    }
    let Ok(tmp) = tempfile::Builder::new()
        .prefix("inkstone-local-ocr-")
        .tempdir()
    else {
        return 1;
    };
    let dir = tmp.path().to_owned();
    // Interactive imports must not wait on a stalled Vision request. Keep
    // the longer allowance for background recognition and explicit retries.
    let budget = match std::env::var("INKSTONE_OCR_WORKER").as_deref() {
        Ok("import") => Duration::from_secs(6),
        Ok("quick") => Duration::from_secs(4),
        _ => NATIVE_TIMEOUT,
    };
    std::thread::spawn(move || {
        std::thread::sleep(budget);
        let _ = std::fs::remove_dir_all(dir);
        std::process::exit(124);
    });
    let source = tmp.path().join(format!("input.{format}"));
    let result = (|| {
        let mut file = std::fs::File::create(&source).map_err(|e| e.to_string())?;
        let max_bytes = 64 * 1024 * 1024;
        let copied = std::io::copy(&mut std::io::stdin().lock().take(max_bytes + 1), &mut file)
            .map_err(|e| e.to_string())?;
        drop(file);
        if copied == 0 || copied > max_bytes {
            return Err("图片大小不受支持".into());
        }
        super::decode(&source, &tmp.path().join("preview.jpg"), true)
    })();
    match result {
        Ok(text) => {
            let mut out = std::io::stdout().lock();
            if writeln!(
                out,
                "{RESULT_PREFIX}{}",
                serde_json::to_string(&text).unwrap_or_default()
            )
            .and_then(|_| out.flush())
            .is_ok()
            {
                0
            } else {
                1
            }
        }
        Err(_) => 1,
    }
}

fn wait_for_child(mut child: Child, limit: Duration) -> Result<(), String> {
    let began = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err("系统文字识别未完成".into()),
            Ok(None) if began.elapsed() < limit => std::thread::sleep(Duration::from_millis(150)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("本机文字识别超时，可以重试".into());
            }
        }
    }
}

fn native_text(source: &Path) -> Result<String, String> {
    worker(source, "background", NATIVE_TIMEOUT)
}

#[cfg(target_os = "macos")]
pub(super) fn import_text(source: &Path) -> (String, Option<String>) {
    #[cfg(test)]
    super::OCR_CALLS.set(super::OCR_CALLS.get() + 1);
    import_result(|quick| {
        if quick {
            worker(source, "quick", Duration::from_secs(4))
        } else {
            worker(source, "import", Duration::from_secs(6))
        }
    })
}

#[cfg(target_os = "macos")]
fn import_result(mut run: impl FnMut(bool) -> Result<String, String>) -> (String, Option<String>) {
    if let Ok(text) = run(false) {
        if text.trim() != PENDING {
            return (text, None);
        }
    }
    if let Ok(text) = run(true) {
        if !text.trim().is_empty() && text.trim() != PENDING {
            return (
                text,
                Some("已保存原图，使用快速识别结果，请对照原图核对文字。".into()),
            );
        }
    }
    (
        PENDING.to_owned(),
        Some("已保存原图和预览，文字识别未完成，可在图片中重试。".into()),
    )
}

fn worker(source: &Path, mode: &str, budget: Duration) -> Result<String, String> {
    super::checked_source(source)?;
    let format = source
        .extension()
        .and_then(|x| x.to_str())
        .ok_or("未知图片格式")?
        .to_ascii_lowercase();
    let input = std::fs::File::open(source).map_err(|e| e.to_string())?;
    let mut result = tempfile::tempfile().map_err(|e| e.to_string())?;
    let output = result.try_clone().map_err(|e| e.to_string())?;
    let mut command = Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
    #[cfg(not(test))]
    command.arg("--inkstone-local-image-ocr").arg(&format);
    #[cfg(test)]
    command
        .args([
            "--exact",
            "media::ocr::tests::native_helper_host",
            "--ignored",
            "--nocapture",
        ])
        .env("INKSTONE_TEST_OCR_FORMAT", &format);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let child = command
        .env("INKSTONE_OCR_WORKER", mode)
        .stdin(input)
        .stdout(output)
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    wait_for_child(child, budget + Duration::from_secs(2))?;
    let mut text = String::new();
    result.rewind().map_err(|e| e.to_string())?;
    result
        .take(files::MAX_FILE + 4096)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    text.lines()
        .find_map(|line| line.split_once(RESULT_PREFIX))
        .and_then(|(_, json)| serde_json::from_str::<String>(json).ok())
        .ok_or_else(|| "系统文字识别结果无效".into())
}

fn apply(data: &Path, id: &str, expected: &str, text: &str) -> Result<(), String> {
    let (doc, ws, file) = read_image(data, id)?;
    if !pending(&file.content) || file.draft.is_some() {
        return Ok(());
    }
    let original = super::stored_asset(&files::resolve(&ws.root, &doc.path, false)?, false)?;
    if super::image_fingerprint(&original)? != expected {
        return Err("原图已更改".into());
    }
    let (from, to) = section(&file.content).ok_or("图片文字区已更改")?;
    let mut content = file.content;
    content.replace_range(from..to, &format!("\n{}\n", text.trim()));
    documents::save_if_clean(&ws, data, &doc.path, &content, &file.hash)?;
    Ok(())
}

#[derive(serde::Serialize)]
pub struct Status {
    running: bool,
    text: Option<String>,
}

#[tauri::command]
pub async fn media_image_ocr(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
    start: bool,
) -> Result<Status, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (doc, _, file) = read_image(&data, &document_id)?;
        if doc.project_id != project_id {
            return Err("图片不在所选空间".into());
        }
        let (from, to) = section(&file.content).ok_or("这篇文档没有图片文字区")?;
        let text = file.content[from..to].trim();
        if text != PENDING {
            return Ok(Status {
                running: false,
                text: Some(text.to_owned()),
            });
        }
        if start {
            if file.draft.is_some() {
                return Err("请先保存图片文档的草稿，再重试文字识别".into());
            }
            schedule(&data, &document_id);
        }
        let running = ACTIVE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&(data, document_id));
        Ok(Status {
            running,
            text: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    #[ignore = "subprocess host for the macOS Vision integration test"]
    fn native_helper_host() {
        if let Ok(format) = std::env::var("INKSTONE_TEST_OCR_FORMAT") {
            std::process::exit(write_native_text(&format));
        }
    }

    #[test]
    fn import_keeps_a_retryable_photo_when_both_workers_fail() {
        let mut calls = vec![];
        let (body, warning) = import_result(|quick| {
            calls.push(quick);
            Err("timeout".into())
        });
        assert_eq!(calls, [false, true]);
        assert_eq!(body, PENDING);
        assert!(warning.unwrap().contains("重试"));
        let (body, warning) = import_result(|quick| {
            if quick {
                Ok("POSTER".into())
            } else {
                Err("timeout".into())
            }
        });
        assert_eq!(body, "POSTER");
        assert!(warning.unwrap().contains("快速"));
        assert_eq!(
            import_result(|quick| {
                assert!(!quick);
                Ok(String::new())
            }),
            (String::new(), None)
        );
    }

    #[test]
    fn native_deadline_reaps_a_stalled_worker_and_allows_the_next_job() {
        let child = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        assert!(wait_for_child(child, Duration::from_millis(10)).is_err());
        let next = Command::new("/usr/bin/true").spawn().unwrap();
        assert!(wait_for_child(next, Duration::from_secs(2)).is_ok());
    }

    #[test]
    #[ignore = "complete local macOS Vision recognition; the operating system can take several minutes"]
    fn queued_local_image_recognition_finishes_on_saved_board() {
        let data = tempfile::tempdir().unwrap();
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("native/fixtures/media-board.png");
        let saved =
            super::super::import_generated_image(data.path(), "inbox", &source, "").unwrap();
        let id = &saved.document.id;
        schedule(data.path(), id);
        let job = (data.path().to_owned(), id.clone());
        let began = std::time::Instant::now();
        while ACTIVE.lock().unwrap().contains(&job) {
            assert!(began.elapsed() < std::time::Duration::from_secs(900));
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        let (_, _, after) = read_image(data.path(), id).unwrap();
        assert!(after.content.contains("RESEARCH"), "{}", after.content);
        eprintln!(
            "Background native OCR completed in {}ms",
            began.elapsed().as_millis()
        );
    }

    #[test]
    fn generated_save_keeps_pixels_without_recognition_and_background_merge_preserves_edits() {
        let data = tempfile::tempdir().unwrap();
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("native/fixtures/media-board.png");
        let calls = super::super::OCR_CALLS.get();
        let began = std::time::Instant::now();
        let saved =
            super::super::import_generated_image(data.path(), "inbox", &source, "").unwrap();
        eprintln!(
            "Generated original published in {}ms",
            began.elapsed().as_millis()
        );
        assert_eq!(calls, super::super::OCR_CALLS.get());
        let id = &saved.document.id;
        let (doc, ws, file) = read_image(data.path(), id).unwrap();
        let path = files::resolve(&ws.root, &doc.path, false).unwrap();
        assert!(super::super::stored_asset(&path, true).unwrap().is_file());
        let hash = super::super::image_fingerprint(&source).unwrap();
        assert_eq!(
            hash,
            super::super::image_fingerprint(&super::super::stored_asset(&path, false).unwrap())
                .unwrap()
        );
        assert!(pending(&file.content));
        documents::save_if_clean(
            &ws,
            data.path(),
            &doc.path,
            &format!("{}\n## 模型描述\n\n仍需保留这个说明\n", file.content),
            &file.hash,
        )
        .unwrap();
        apply(data.path(), id, &hash, "阳光书架 23").unwrap();
        let (_, _, after) = read_image(data.path(), id).unwrap();
        assert!(after.content.contains("阳光书架 23\n\n## 模型描述"));
        assert!(after.content.contains("仍需保留这个说明"));
        apply(data.path(), id, &hash, "意外的第二次结果").unwrap();
        assert_eq!(
            read_image(data.path(), id).unwrap().2.content,
            after.content
        );
    }
}
