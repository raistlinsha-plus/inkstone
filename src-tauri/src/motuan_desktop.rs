// The native panel owns only an ornament, its placement and the current pose.
// No WebView, Tauri command channel, document handles or model settings.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum PanelAction {
    Visible,
    Show,
    Hide,
    Refresh,
    Letter,
    ClearLetter,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum Ornament {
    Paper,
    Fish,
    Lamp,
    Leaf,
}

#[cfg(target_os = "macos")]
extern "C" {
    fn inkstone_motuan(action: u8, item: u8, sill: bool, english: bool) -> i32;
}

#[tauri::command]
pub fn motuan_desktop(
    action: PanelAction,
    item: Ornament,
    sill: bool,
    english: bool,
    dragon: Option<bool>,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        // Synchronous invocations arrive on AppKit's main thread. The native
        // entry point rejects a call from any other thread before touching UI.
        match unsafe {
            inkstone_motuan(
                action as u8,
                (item as u8) | if dragon == Some(true) { 8 } else { 0 },
                sill,
                english,
            )
        } {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err("Desktop companion unavailable".into()),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (action, item, sill, english, dragon);
        Err("Desktop companion is only available on macOS".into())
    }
}
