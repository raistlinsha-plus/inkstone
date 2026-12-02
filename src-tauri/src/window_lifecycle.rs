use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" {
    fn inkstone_install_quit_handler(callback: extern "C" fn() -> bool) -> bool;
    fn inkstone_reply_to_quit(allow: bool) -> bool;
}

extern "C" fn request_quit() -> bool {
    if let Some(app) = APP.get() {
        if !app
            .state::<super::QuitGuardReady>()
            .0
            .load(std::sync::atomic::Ordering::SeqCst)
        {
            return false; // Before the UI subscribes there are no edits to flush.
        }
        app.exit(0); // Queue Tauri's preventable ExitRequested event.
        return true;
    }
    false
}

pub fn install(app: &AppHandle) -> Result<(), &'static str> {
    APP.set(app.clone())
        .map_err(|_| "Quit handler already installed")?;
    if unsafe { inkstone_install_quit_handler(request_quit) } {
        Ok(())
    } else {
        Err("Unable to install the macOS quit handler")
    }
}

pub fn restore(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// Called on AppKit's main thread by synchronous Tauri commands.
pub fn reply_to_quit(allow: bool) -> bool {
    unsafe { inkstone_reply_to_quit(allow) }
}
