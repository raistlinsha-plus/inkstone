//! One short-lived TextEdit window choice per process. The work engine owns
//! approval and receipts. This module never accepts a PID, selector, arbitrary
//! action or raw event from the webview.
use crate::{work, AppState};
use serde::Serialize;
#[cfg(any(target_os = "macos", test))]
use std::time::Duration;
#[cfg(target_os = "macos")]
use std::time::Instant;
use tauri::{AppHandle, State};

#[cfg(any(target_os = "macos", test))]
const TTL: Duration = Duration::from_secs(60);
#[cfg(any(target_os = "macos", test))]
const EXPIRED: &str = "窗口已失效或内容有变化，请重新选择空白文稿。";
#[cfg(target_os = "macos")]
const PERMISSION: &str = "请前往系统设置，为 Inkstone 开启「辅助功能」，也可以直接复制草稿。";
#[cfg(not(target_os = "macos"))]
const UNSUPPORTED: &str = "仅 Mac 支持此操作。请复制草稿。";
const SHORTCUT: &str = "⌃⌥⌘.";
pub(crate) const UNKNOWN: &str = "无法确认是否已填入，请核对「文本编辑」中的内容，勿重复写入。";

#[derive(Serialize)]
pub struct DesktopStatus {
    supported: bool,
    trusted: bool,
    shortcut: &'static str,
}

#[derive(Serialize)]
pub struct DesktopWindow {
    id: String,
    title: String,
}

fn status(prompt: bool) -> DesktopStatus {
    DesktopStatus {
        supported: cfg!(target_os = "macos"),
        trusted: platform::trusted(prompt),
        shortcut: SHORTCUT,
    }
}

#[tauri::command]
pub fn desktop_status() -> DesktopStatus {
    status(false)
}

// The OS prompt is asynchronous. The user must independently approve it in
// System Settings. Only an explicit request from the primary UI reaches here.
#[tauri::command]
pub fn desktop_request() -> DesktopStatus {
    status(true)
}

#[tauri::command]
pub fn desktop_stop() {
    stop();
}

pub(crate) fn stop() {
    platform::stop();
}

#[tauri::command]
pub async fn desktop_windows(
    app: AppHandle,
    state: State<'_, AppState>,
    run_id: String,
    text: String,
) -> Result<Vec<DesktopWindow>, String> {
    check_text(&text)?;
    work::check_desktop(&state.data_dir, &run_id, &text)?;
    platform::scan(app, run_id, text).await
}

// Only work::desktop_fill calls this, after the host's approval checks.
pub(crate) async fn fill(run_id: String, id: String, text: String) -> Result<(), String> {
    check_text(&text)?;
    platform::fill(run_id, id, text).await
}

fn check_text(text: &str) -> Result<(), String> {
    if text.trim().is_empty()
        || text.len() > 65_536
        || text
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err("草稿为空、过长或包含控制字符，请调整后再试。".into());
    }
    Ok(())
}

#[cfg(any(target_os = "macos", test))]
struct Binding {
    run: String,
    digest: String,
    ids: Vec<String>,
}

#[cfg(any(target_os = "macos", test))]
impl Binding {
    fn new(run: String, text: &str, count: usize) -> Self {
        Self {
            run,
            digest: crate::files::hash(text),
            ids: (0..count)
                .map(|_| uuid::Uuid::new_v4().to_string())
                .collect(),
        }
    }

    // Consume the entire list, including sibling choices, even on mismatch.
    fn take(self, run: &str, id: &str, text: &str, age: Duration) -> Result<usize, String> {
        if age < TTL && self.run == run && self.digest == crate::files::hash(text) {
            if let Some(index) = self.ids.iter().position(|v| v == id) {
                return Ok(index);
            }
        }
        Err(EXPIRED.into())
    }
}

#[cfg(any(target_os = "macos", test))]
fn verify(result: i32) -> Result<(), String> {
    match result {
        1 => Ok(()),
        0 => Err("未填入。窗口、权限或输入状态已变化，请重新选择空白文稿。".into()),
        _ => Err(UNKNOWN.into()),
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::{
        ffi::{c_char, c_void, CStr, CString},
        ptr::NonNull,
        sync::{
            atomic::{AtomicU64, Ordering},
            Mutex,
        },
    };
    use tauri::Emitter;

    type Current = extern "C" fn(u64) -> bool;
    extern "C" {
        fn ink_desktop_trusted(prompt: bool) -> bool;
        fn ink_desktop_arm(epoch: u64, stop: extern "C" fn(u64), current: Current) -> bool;
        fn ink_desktop_disarm(epoch: u64);
        fn ink_desktop_scan(epoch: u64, current: Current) -> *mut c_void;
        fn ink_desktop_count(snapshot: *const c_void) -> usize;
        fn ink_desktop_title(snapshot: *const c_void, index: usize) -> *const c_char;
        fn ink_desktop_release(snapshot: *const c_void);
        fn ink_desktop_write(
            snapshot: *const c_void,
            index: usize,
            epoch: u64,
            current: Current,
            text: *const c_char,
        ) -> i32;
    }

    // SAFETY: the native value is an immutable retained list of AX elements.
    // There is a single owner at all times. No AX request is made on the main
    // thread and the list is never concurrently accessed or externally shared.
    struct Snapshot(NonNull<c_void>);
    unsafe impl Send for Snapshot {}
    impl Drop for Snapshot {
        fn drop(&mut self) {
            unsafe { ink_desktop_release(self.0.as_ptr()) }
        }
    }
    struct Reservation {
        app: AppHandle,
        run: String,
        epoch: u64,
        start: Instant,
        ready: Option<(Binding, Snapshot)>,
    }

    static NEXT: AtomicU64 = AtomicU64::new(1);
    static ACTIVE: Mutex<Option<Reservation>> = Mutex::new(None);
    // Keep only one scan or assignment in flight, even after cancellation.
    static WORKER: Mutex<()> = Mutex::new(());
    const BUSY: &str = "正在核对另一个窗口，请稍后再试。";

    pub fn trusted(prompt: bool) -> bool {
        unsafe { ink_desktop_trusted(prompt) }
    }

    extern "C" fn current(epoch: u64) -> bool {
        ACTIVE.lock().is_ok_and(|active| {
            active
                .as_ref()
                .is_some_and(|r| r.epoch == epoch && r.start.elapsed() < TTL)
        })
    }

    fn revoke(epoch: Option<u64>) -> Option<Reservation> {
        let retired = {
            let mut slot = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
            if epoch.is_some_and(|e| slot.as_ref().is_none_or(|r| r.epoch != e)) {
                return None;
            }
            slot.take()?
        };
        unsafe { ink_desktop_disarm(retired.epoch) };
        Some(retired)
    }

    pub fn stop() {
        revoke(None);
    }

    extern "C" fn emergency(epoch: u64) {
        let _ = std::panic::catch_unwind(|| {
            if let Some(r) = revoke(Some(epoch)) {
                let _ = r.app.emit_to("main", "inkstone-desktop-stop", r.run);
            }
        });
    }

    struct Clear(u64);
    impl Drop for Clear {
        fn drop(&mut self) {
            revoke(Some(self.0));
        }
    }

    pub async fn scan(
        app: AppHandle,
        run: String,
        text: String,
    ) -> Result<Vec<DesktopWindow>, String> {
        if !trusted(false) {
            stop();
            return Err(PERMISSION.into());
        }
        let epoch = NEXT.fetch_add(1, Ordering::Relaxed);
        {
            let _serial = WORKER.try_lock().map_err(|_| BUSY)?;
            stop();
            let mut slot = ACTIVE.lock().map_err(|_| EXPIRED)?;
            *slot = Some(Reservation {
                app,
                run: run.clone(),
                epoch,
                start: Instant::now(),
                ready: None,
            });
        }
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(TTL).await;
            revoke(Some(epoch));
        });
        tauri::async_runtime::spawn_blocking(move || {
            let clear = Clear(epoch);
            let _serial = WORKER.try_lock().map_err(|_| BUSY)?;
            if !current(epoch) {
                return Err(EXPIRED.into());
            }
            if !unsafe { ink_desktop_arm(epoch, emergency, current) } {
                return Err("请保持 Inkstone 在前台，并确认急停快捷键 ⌃⌥⌘. 可用。".into());
            }
            let snapshot = Snapshot(
                NonNull::new(unsafe { ink_desktop_scan(epoch, current) })
                    .ok_or("无法读取「文本编辑」窗口，请核对系统权限并重新选择。")?,
            );
            let count = unsafe { ink_desktop_count(snapshot.0.as_ptr()) };
            if count == 0 {
                return Ok(vec![]);
            }
            let binding = Binding::new(run, &text, count);
            let mut windows = Vec::with_capacity(count);
            for (index, id) in binding.ids.iter().enumerate() {
                let raw = unsafe { ink_desktop_title(snapshot.0.as_ptr(), index) };
                if raw.is_null() {
                    return Err(EXPIRED.into());
                }
                // Copied immediately, before transferring ownership of snapshot.
                let title = unsafe { CStr::from_ptr(raw) }
                    .to_str()
                    .map_err(|_| EXPIRED)?
                    .to_owned();
                windows.push(DesktopWindow {
                    id: id.clone(),
                    title,
                });
            }
            let mut slot = ACTIVE.lock().map_err(|_| EXPIRED)?;
            let r = slot
                .as_mut()
                .filter(|r| r.epoch == epoch && r.start.elapsed() < TTL)
                .ok_or(EXPIRED)?;
            r.ready = Some((binding, snapshot));
            // The guard has no resources of its own. Keep the reservation until
            // its first write, expiry, stop or foreground loss.
            std::mem::forget(clear);
            Ok(windows)
        })
        .await
        .map_err(|_| EXPIRED)?
    }

    pub async fn fill(run: String, id: String, text: String) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || {
            let _serial = WORKER.try_lock().map_err(|_| BUSY)?;
            let (epoch, age, (binding, snapshot)) = {
                let mut slot = ACTIVE.lock().map_err(|_| EXPIRED)?;
                let r = slot.as_mut().ok_or(EXPIRED)?;
                (r.epoch, r.start.elapsed(), r.ready.take().ok_or(EXPIRED)?)
            };
            let _clear = Clear(epoch);
            let index = binding.take(&run, &id, &text, age)?;
            let text = CString::new(text).map_err(|_| EXPIRED)?;
            // All references live until the call returns. Objective-C checks
            // our revocable lease immediately before its only write.
            verify(unsafe {
                ink_desktop_write(snapshot.0.as_ptr(), index, epoch, current, text.as_ptr())
            })
        })
        .await
        .map_err(|_| UNKNOWN)?
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::*;
    pub fn trusted(_: bool) -> bool {
        false
    }
    pub fn stop() {}
    pub async fn scan(_: AppHandle, _: String, _: String) -> Result<Vec<DesktopWindow>, String> {
        Err(UNSUPPORTED.into())
    }
    pub async fn fill(_: String, _: String, _: String) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_unexpired_target_only() {
        let make = || Binding::new("r".to_string(), "新年\n读书会", 2);
        let b = make();
        let id = b.ids[1].clone();
        assert_eq!(
            b.take("r", &id, "新年\n读书会", TTL - Duration::from_millis(1)),
            Ok(1)
        );
        assert!(make()
            .take("r", &id, "新年\n读书会", Duration::ZERO)
            .is_err());
        for (run, text, age) in [
            ("other", "新年\n读书会", Duration::ZERO),
            ("r", "新年 读书会", Duration::ZERO),
            ("r", "新年\n读书会", TTL),
        ] {
            let b = make();
            let id = b.ids[0].clone();
            assert!(b.take(run, &id, text, age).is_err());
        }
    }

    #[test]
    fn reject_unusable_drafts() {
        for text in ["", "  ", "\0", "abc\x1b", &"a".repeat(65_537)] {
            assert!(check_text(text).is_err());
        }
        assert!(check_text("第一行\n第二行\t终").is_ok());
    }

    #[test]
    fn no_unverified_success() {
        assert_eq!(verify(1), Ok(()));
        assert!(verify(0).unwrap_err().contains("未填入"));
        assert_eq!(verify(-1), Err(UNKNOWN.to_string()));
        assert_eq!(verify(3), Err(UNKNOWN.to_string()));
    }
}
