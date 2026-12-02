use std::{ffi::OsStr, io, path::Path};

fn external_url(raw: &str) -> Result<reqwest::Url, String> {
    if raw.chars().any(char::is_control) {
        return Err("链接无效".into());
    }
    let parsed = reqwest::Url::parse(raw).map_err(|_| "链接无效")?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() {
        return Err("仅支持 HTTP/HTTPS 外部链接".into());
    }
    Ok(parsed)
}

pub fn open_external_url(raw: &str) -> Result<(), String> {
    let url = external_url(raw)?;
    open_target(OsStr::new(url.as_str())).map_err(|_| "无法打开链接".into())
}

pub fn open_folder(folder: &Path) -> Result<(), String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("找不到空间文件夹".into());
    }
    // project_root canonicalizes the directory, which gives even short Windows paths
    // a verbatim prefix. Use an ordinary drive path when the two forms are equivalent.
    #[cfg(windows)]
    let folder = dunce::simplified(folder);
    open_target(folder.as_os_str()).map_err(|_| "无法打开空间文件夹".into())
}

#[cfg(windows)]
fn open_target(target: &OsStr) -> io::Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::{
        Foundation::RPC_E_CHANGED_MODE,
        System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        },
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };

    let target: Vec<u16> = target.encode_wide().chain(std::iter::once(0)).collect();
    // Registered shell handlers may require COM. Balance this thread's own successful
    // initialization, including S_FALSE when an existing apartment was reused.
    let com = unsafe {
        CoInitializeEx(
            ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        )
    };
    if com < 0 && com != RPC_E_CHANGED_MODE {
        return Err(io::Error::other(format!("CoInitializeEx: {com:#x}")));
    }
    // ShellExecuteW receives the whole URL or directory as the object to open.
    // There is no command interpreter, parameter string or executable supplied by the caller.
    let result = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            ptr::null(),
            target.as_ptr(),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    if com >= 0 {
        unsafe { CoUninitialize() };
    }
    if result > 32 {
        Ok(())
    } else {
        Err(io::Error::other(format!("ShellExecuteW: {result}")))
    }
}

#[cfg(not(windows))]
fn open_target(target: &OsStr) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(not(target_os = "macos"))]
    let opener = "xdg-open";
    let status = std::process::Command::new(opener).arg(target).status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other("无法打开目标"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_urls_are_passed_to_default_browser() {
        for raw in [
            "file:///tmp/a",
            "data:text/plain,a",
            "javascript:1",
            "https://",
            r"C:\Users\a",
            "https://example.org/\0",
        ] {
            assert!(external_url(raw).is_err(), "{raw:?}");
        }
        let raw = "https://example.org/path?q=one&sort=two#anchor";
        assert_eq!(external_url(raw).unwrap().as_str(), raw);
        assert_eq!(
            external_url("http://example.org/资料").unwrap().host_str(),
            Some("example.org")
        );
    }

    #[test]
    fn reveal_rejects_relative_missing_or_regular_files() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("草稿 & 计划.md");
        std::fs::write(&note, b"").unwrap();
        for path in [Path::new("relative"), &dir.path().join("missing"), &note] {
            assert!(open_folder(path).is_err());
        }
    }
}
