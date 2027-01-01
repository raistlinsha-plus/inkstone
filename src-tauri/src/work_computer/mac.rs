use super::{validate, Value};
use std::{
    collections::HashMap,
    ffi::{c_char, c_void, CStr, CString},
    ptr::NonNull,
    sync::{
        atomic::{AtomicBool, Ordering},
        LazyLock, Mutex,
    },
    time::{Duration, Instant},
};

extern "C" {
    fn ink_computer_new() -> *mut c_void;
    fn ink_computer_release(session: *const c_void);
    fn ink_computer_call(
        session: *const c_void,
        input: *const c_char,
        script: *const c_char,
        context: *const c_void,
        active: extern "C" fn(*const c_void) -> bool,
    ) -> *mut c_char;
    fn ink_computer_free(reply: *mut c_char);
    fn ink_computer_locked() -> bool;
    fn ink_computer_accessible() -> bool;
    fn ink_computer_screen() -> bool;
    fn ink_computer_guard() -> bool;
    fn ink_computer_unguard();
}

// The native session is retained once, serialized by SESSIONS, and released
// on finish. AppKit and WKWebView calls are always dispatched to the main queue.
struct Session(NonNull<c_void>);
unsafe impl Send for Session {}
impl Drop for Session {
    fn drop(&mut self) {
        unsafe { ink_computer_release(self.0.as_ptr()) };
    }
}
static SESSIONS: LazyLock<Mutex<HashMap<String, Session>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        unsafe { ink_computer_unguard() };
    }
}
pub(crate) fn guard() -> Result<Guard, String> {
    if !unsafe { ink_computer_guard() } {
        return Err("无法注册急停快捷键 ⌃⌥⌘.，请检查快捷键冲突。".into());
    }
    Ok(Guard)
}
pub(crate) fn locked() -> bool {
    unsafe { ink_computer_locked() }
}
pub(crate) fn status() -> String {
    let state = |v| if v { "已允许" } else { "未允许" };
    format!(
        "辅助功能{} · 录屏{} · 独立浏览器可用 · 急停 ⌃⌥⌘.",
        state(unsafe { ink_computer_accessible() }),
        state(unsafe { ink_computer_screen() })
    )
}

pub(crate) fn finish(run: &str) {
    // Drop after finishing a worker, without blocking UI cancellation.
    let key = run.to_owned();
    if let Ok(mut sessions) = SESSIONS.try_lock() {
        sessions.remove(&key);
        return;
    }
    std::thread::spawn(move || {
        if let Ok(mut sessions) = SESSIONS.lock() {
            sessions.remove(&key);
        }
    });
}

struct Check<'a> {
    cancel: Option<&'a AtomicBool>,
    start: Instant,
}
extern "C" fn active(ctx: *const c_void) -> bool {
    // Called synchronously inside ink_computer_call. No pointers are retained.
    let c = unsafe { &*ctx.cast::<Check<'_>>() };
    c.start.elapsed() < Duration::from_secs(15)
        && !c.cancel.is_some_and(|v| v.load(Ordering::SeqCst))
}

pub(super) fn call(
    name: &str,
    args: &Value,
    cancel: Option<&AtomicBool>,
    run: &str,
) -> Result<String, String> {
    validate(name, args)?;
    let control = Check {
        cancel,
        start: Instant::now(),
    };
    let ctx = std::ptr::from_ref(&control).cast();
    if run.is_empty() || !active(ctx) {
        return Err("本次操作已停止。".into());
    }
    let mut sessions = SESSIONS
        .try_lock()
        .map_err(|_| "其他工作正在使用电脑，请稍后再试。")?;
    if !sessions.contains_key(run) {
        if sessions.len() >= 16 {
            return Err("电脑操作会话过多，请先结束其他工作。".into());
        }
        let native = NonNull::new(unsafe { ink_computer_new() }).ok_or("无法开始电脑操作。")?;
        sessions.insert(run.into(), Session(native));
    }
    let session = sessions.get(run).ok_or("电脑操作已停止。")?;
    let msg = serde_json::json!({"name":name,"args":args,"describe":cancel.is_none()});
    let input = CString::new(msg.to_string()).map_err(|_| "参数错误")?;
    let script =
        CString::new(include_str!("../../native/work_browser.js")).map_err(|_| "页面助手未加载")?;
    let p = unsafe {
        ink_computer_call(
            session.0.as_ptr(),
            input.as_ptr(),
            script.as_ptr(),
            ctx,
            active,
        )
    };
    if p.is_null() {
        return Err("结果待核对，电脑操作中断。请勿重复执行。".into());
    }
    let raw = unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned();
    unsafe { ink_computer_free(p) };
    if let Some(e) = raw.strip_prefix("ERR:") {
        return Err(e.to_owned());
    }
    if !active(ctx) {
        return Err("结果待核对，操作已停止。请勿重复执行。".into());
    }
    if cancel.is_some() && matches!(name, "desktop_observe" | "browser_observe") {
        return observation(&raw);
    }
    Ok(raw)
}

// Use structured output so the model loop can shorten data fields without
// truncating the handle or breaking the JSON. Never expose query parameters.
fn observation(raw: &str) -> Result<String, String> {
    let mut data: Value = serde_json::from_str(raw).map_err(|_| "无法核对观察结果。")?;
    data["observation"].as_str().ok_or("缺少观察标识。")?;
    let redact = |field: &mut Value| {
        if let Some(s) = field.as_str() {
            *field = Value::String(
                s.split(['?', '#'])
                    .next()
                    .unwrap_or("")
                    .chars()
                    .take(120)
                    .collect(),
            );
        }
    };
    if let Some(url) = data.get_mut("url") {
        redact(url)
    }
    for node in data["controls"].as_array_mut().ok_or("缺少控件信息。")? {
        for k in ["href", "form"] {
            if let Some(field) = node.get_mut(k) {
                redact(field)
            }
        }
    }
    Ok(data.to_string())
}

#[cfg(test)]
#[test]
fn observation_retains_handles_before_large_page_contents() {
    let raw = serde_json::json!({"observation":"opaque-id","url":"https://example.org/?private=1","title":"T",
        "controls":[{"element":1,"action":"press","label":"展开","href":"https://example.org/#private"}],
        "excerpt":"文".repeat(4000)});
    let out = observation(&raw.to_string()).unwrap();
    let view: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(view["observation"], "opaque-id");
    assert_eq!(view["controls"][0]["element"], 1);
    assert!(!out.contains("private"));
}
