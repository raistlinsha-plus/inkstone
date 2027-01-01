//! Installed only for a one-shot CLI search, never the multi-request server.
//! The handlers only touch an atomic. JSON and cleanup run on the main thread.
use super::AccessError;
use std::sync::atomic::{AtomicBool, Ordering};

pub(super) static CANCEL: AtomicBool = AtomicBool::new(false);

#[cfg(unix)]
pub(super) fn install() -> Result<(), AccessError> {
    extern "C" fn on_interrupt(_: libc::c_int) {
        CANCEL.store(true, Ordering::SeqCst);
    }
    // SAFETY: the C handler lives for the process lifetime and is signal-safe.
    if unsafe {
        libc::signal(
            libc::SIGINT,
            on_interrupt as *const () as libc::sighandler_t,
        )
    } == libc::SIG_ERR
    {
        return Err(AccessError::StorageUnavailable);
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn install() -> Result<(), AccessError> {
    use windows_sys::Win32::System::Console::{
        SetConsoleCtrlHandler, CTRL_BREAK_EVENT, CTRL_C_EVENT,
    };
    unsafe extern "system" fn on_interrupt(event: u32) -> i32 {
        if matches!(event, CTRL_C_EVENT | CTRL_BREAK_EVENT) {
            CANCEL.store(true, Ordering::SeqCst);
            return 1;
        }
        0
    }
    // SAFETY: callback uses the system ABI and remains valid until exit.
    if unsafe { SetConsoleCtrlHandler(Some(on_interrupt), 1) } == 0 {
        return Err(AccessError::StorageUnavailable);
    }
    Ok(())
}
