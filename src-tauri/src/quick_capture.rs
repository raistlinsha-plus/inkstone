//! Running-app only. The single main webview owns the quick-note draft.
//! Sync Tauri commands and Carbon's application event handler run on the main thread.
#[tauri::command]
pub fn configure_quick_capture(
    app: tauri::AppHandle,
    shortcut: Option<String>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::configure(app, shortcut.as_deref())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        if shortcut.is_none() {
            Ok(())
        } else {
            Err("此快捷键仅适用于 macOS。".into())
        }
    }
}

#[tauri::command]
pub fn return_quick_capture_focus(stay: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        mac::finish(stay)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = stay;
        true
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::{rc::Retained, MainThreadMarker};
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};
    use std::{cell::RefCell, ffi::c_void, ptr::null_mut};
    use tauri::{AppHandle, Emitter, Manager};

    type Handle = *mut c_void;
    #[repr(C)]
    #[derive(Clone, Copy, Default, PartialEq)]
    struct Pair(u32, u32);
    const KEY: Pair = Pair(u32::from_be_bytes(*b"InkQ"), 42);
    const PRESSED: Pair = Pair(u32::from_be_bytes(*b"keyb"), 5);
    const NOT_HANDLED: i32 = -9874;
    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn GetApplicationEventTarget() -> Handle;
        fn RegisterEventHotKey(
            key: u32,
            modifiers: u32,
            id: Pair,
            target: Handle,
            options: u32,
            out: *mut Handle,
        ) -> i32;
        fn UnregisterEventHotKey(key: Handle) -> i32;
        fn InstallEventHandler(
            target: Handle,
            callback: extern "C" fn(Handle, Handle, Handle) -> i32,
            count: usize,
            types: *const Pair,
            data: Handle,
            out: *mut Handle,
        ) -> i32;
        fn GetEventParameter(
            event: Handle,
            name: u32,
            kind: u32,
            actual: *mut u32,
            len: usize,
            size: *mut usize,
            output: Handle,
        ) -> i32;
    }

    #[derive(Default)]
    struct Registration {
        app: Option<AppHandle>,
        bound: Option<(u32, Handle)>,
        previous: Option<Retained<NSRunningApplication>>,
    }
    thread_local! { static REG: RefCell<Registration> = RefCell::new(Registration::default()); }

    extern "C" fn on_key(_: Handle, event: Handle, _: Handle) -> i32 {
        std::panic::catch_unwind(|| {
            let mut id = Pair::default();
            // SAFETY: Carbon owns the EventRef during this call. The requested type is EventHotKeyID.
            if unsafe {
                GetEventParameter(
                    event,
                    u32::from_be_bytes(*b"----"),
                    u32::from_be_bytes(*b"hkid"),
                    null_mut(),
                    size_of::<Pair>(),
                    null_mut(),
                    (&mut id as *mut Pair).cast(),
                )
            } != 0
                || id != KEY
            {
                return NOT_HANDLED;
            }
            let app = REG.with(|state| {
                let mut reg = state.borrow_mut();
                reg.bound?;
                if let Some(other) = NSWorkspace::sharedWorkspace().frontmostApplication() {
                    if other.processIdentifier() != std::process::id() as i32 {
                        reg.previous = Some(other);
                    }
                }
                reg.app.clone()
            });
            if let Some(window) = app.and_then(|a| a.get_webview_window("main")) {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                let _ = window.emit("inkstone-quick-capture", ());
            }
            0
        })
        .unwrap_or(NOT_HANDLED)
    }

    pub fn configure(app: AppHandle, shortcut: Option<&str>) -> Result<(), String> {
        let _main = MainThreadMarker::new().ok_or("请从主窗口更改快记快捷键。")?;
        let code = match shortcut {
            None => None,
            Some("N") => Some(45),
            Some("J") => Some(38),
            Some("K") => Some(40),
            _ => return Err("请选择可用的快记快捷键。".into()),
        };
        REG.with(|state| {
            let mut reg = state.borrow_mut();
            if reg.bound.map(|p| p.0) == code {
                return Ok(());
            }
            // SAFETY: Only the main thread can obtain a registration. Carbon copies the type spec,
            // keeps a process-lifetime C callback and returns an opaque handle used only to unregister.
            unsafe {
                let target = GetApplicationEventTarget();
                let next = if let Some(code) = code {
                    if reg.app.is_none() {
                        if InstallEventHandler(target, on_key, 1, &PRESSED, null_mut(), null_mut())
                            != 0
                        {
                            return Err("无法安装快捷键处理器，仍可用应用内快记。".into());
                        }
                        reg.app = Some(app);
                    }
                    let mut handle = null_mut();
                    // Command + Option, kEventHotKeyExclusive. A conflict leaves the old binding intact.
                    if RegisterEventHotKey(code, (1 << 8) | (1 << 11), KEY, target, 1, &mut handle)
                        != 0
                    {
                        return Err("快捷键已占用或不可用，请换一组。".into());
                    }
                    Some((code, handle))
                } else {
                    None
                };
                if let Some((_, old)) = reg.bound {
                    if UnregisterEventHotKey(old) != 0 {
                        if let Some((_, handle)) = next {
                            UnregisterEventHotKey(handle);
                        }
                        return Err("未能取消原快捷键，已保留原设置。".into());
                    }
                }
                reg.bound = next;
                if next.is_none() {
                    reg.previous = None;
                }
            }
            Ok(())
        })
    }

    pub fn finish(stay: bool) -> bool {
        let previous = REG.with(|state| state.borrow_mut().previous.take());
        if stay || !NSRunningApplication::currentApplication().isActive() {
            return true;
        }
        previous.is_none_or(|app| {
            !app.isTerminated() && app.activateWithOptions(NSApplicationActivationOptions::empty())
        })
    }
}
