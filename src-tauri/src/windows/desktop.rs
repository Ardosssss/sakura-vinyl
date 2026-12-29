//! Desktop-Hintergrund unter Windows: Das Fenster wird Kind der Ebene zwischen Hintergrundbild und Symbolen.
use crate::error::{AppError, Result};
use tauri::{Monitor, WebviewWindow};
use windows::{
    core::w,
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, WPARAM},
        UI::WindowsAndMessaging::{
            EnumWindows, FindWindowExW, FindWindowW, GetWindowLongPtrW, SendMessageTimeoutW, SetLayeredWindowAttributes, SetParent, SetWindowLongPtrW,
            SetWindowPos, SystemParametersInfoW, GWL_EXSTYLE, GWL_STYLE, HWND_TOP, LWA_ALPHA, SMTO_NORMAL, SPIF_UPDATEINIFILE, SPI_SETDESKWALLPAPER,
            SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_CHILD, WS_EX_LAYERED, WS_EX_NOREDIRECTIONBITMAP, WS_POPUP,
        },
    },
};

/// Vorbereitung vor dem Start der Oberfläche. Unter Windows ist nichts nötig.
pub fn prepare() {}

/// Fensterebene zwischen Hintergrundbild und Desktop-Symbolen.
struct Desktop {
    parent: HWND,
    /// Ab Windows 11 24H2 liegen Symbole und Hintergrund direkt unter „Progman“.
    icons: Option<HWND>,
}

fn desktop_layer() -> Option<Desktop> {
    unsafe extern "system" fn visit(top: HWND, out: LPARAM) -> windows::core::BOOL {
        // SAFETY: `out` zeigt auf die lokale Option im Aufrufer, solange EnumWindows läuft.
        unsafe {
            if FindWindowExW(Some(top), None, w!("SHELLDLL_DefView"), None).is_ok() {
                if let Ok(worker) = FindWindowExW(None, Some(top), w!("WorkerW"), None) {
                    *(out.0 as *mut Option<HWND>) = Some(worker);
                }
            }
        }
        true.into()
    }
    // SAFETY: Abfragen fremder Fenster-Handles; ungültige Handles führen nur zu Fehlercodes.
    unsafe {
        let progman = FindWindowW(w!("Progman"), None).ok()?;
        SendMessageTimeoutW(progman, 0x052C, WPARAM(0xD), LPARAM(1), SMTO_NORMAL, 1000, None);
        if GetWindowLongPtrW(progman, GWL_EXSTYLE) as u32 & WS_EX_NOREDIRECTIONBITMAP.0 != 0 {
            let icons = FindWindowExW(Some(progman), None, w!("SHELLDLL_DefView"), None).ok()?;
            return Some(Desktop { parent: progman, icons: Some(icons) });
        }
        let mut found: Option<HWND> = None;
        let _ = EnumWindows(Some(visit), LPARAM(std::ptr::from_mut(&mut found) as isize));
        found.map(|parent| Desktop { parent, icons: None })
    }
}

pub fn attach(window: &WebviewWindow, m: &Monitor) -> Result<()> {
    let layer = desktop_layer().ok_or_else(|| AppError::coded("wallpaper", "Desktop-Ebene nicht gefunden"))?;
    let hwnd = window.hwnd()?;
    let (p, s) = (*m.position(), *m.size());
    // Kindfenster verwenden Koordinaten relativ zur linken oberen Ecke aller Monitore.
    let all = window.available_monitors()?;
    let (ox, oy) = (all.iter().map(|m| m.position().x).min().unwrap_or(0), all.iter().map(|m| m.position().y).min().unwrap_or(0));
    // SAFETY: `hwnd` gehört uns; Eltern-Handle wurde gerade ermittelt.
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        SetWindowLongPtrW(hwnd, GWL_STYLE, ((style & !WS_POPUP.0) | WS_CHILD.0) as isize);
        if layer.icons.is_some() {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | WS_EX_LAYERED.0) as isize);
            SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA)?;
        }
        SetParent(hwnd, Some(layer.parent))?;
        SetWindowPos(
            hwnd,
            Some(layer.icons.unwrap_or(HWND_TOP)),
            p.x - ox,
            p.y - oy,
            s.width as i32,
            s.height as i32,
            SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        )?;
    }
    Ok(())
}

pub fn detach(window: &WebviewWindow) -> Result<()> {
    let hwnd = window.hwnd()?;
    // SAFETY: macht `attach` rückgängig und lässt Windows das Hintergrundbild neu zeichnen.
    unsafe {
        SetParent(hwnd, None)?;
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        SetWindowLongPtrW(hwnd, GWL_STYLE, ((style & !WS_CHILD.0) | WS_POPUP.0) as isize);
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex & !WS_EX_LAYERED.0) as isize);
        let _ = SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, None, SPIF_UPDATEINIFILE);
    }
    Ok(())
}
