//! Fenstermodi: Fenster, rahmenloses Vollbild auf einem gewählten Monitor, Desktop-Hintergrund.
use crate::{
    error::{AppError, Result},
    settings,
};
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, AtomicU8, Ordering},
    Mutex, PoisonError,
};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Monitor, State, WebviewWindow, Window, WindowEvent};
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

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Window,
    Fullscreen,
    Wallpaper,
}

/// Lage des normalen Fensters. Sie überdauert Vollbild, Hintergrundmodus und Neustart.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Debug)]
pub struct Geometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    maximized: bool,
}

/// Sichtbarer Bereich eines Monitors: x, y, Breite, Höhe.
type Area = (i32, i32, u32, u32);

impl Geometry {
    /// Ist von der Titelleiste genug zu sehen, um das Fenster zu greifen?
    fn reachable(&self, (mx, my, mw, mh): Area) -> bool {
        let right = (self.x + self.width as i32).min(mx + mw as i32);
        let across = right - self.x.max(mx);
        across >= 120 && self.y >= my - 8 && self.y <= my + mh as i32 - 60
    }
}

#[derive(Default)]
pub struct WindowState {
    mode: AtomicU8, // 0 Fenster, 1 Vollbild, 2 Hintergrund, 3 wechselt gerade
    pub close_to_tray: AtomicBool,
    visible: AtomicBool,
    geometry: Mutex<Option<Geometry>>,
    dirty: AtomicBool,
}

impl WindowState {
    fn is_wallpaper(&self) -> bool {
        self.mode.load(Ordering::SeqCst) == 2
    }
    fn geometry(&self) -> Option<Geometry> {
        *self.geometry.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

const GEOMETRY_FILE: &str = "window.json";

fn area(m: &Monitor) -> Area {
    (m.position().x, m.position().y, m.size().width, m.size().height)
}

fn place(window: &WebviewWindow, g: Geometry) -> Result<()> {
    window.set_position(tauri::PhysicalPosition::new(g.x, g.y))?;
    window.set_size(tauri::PhysicalSize::new(g.width, g.height))?;
    if g.maximized {
        window.maximize()?;
    }
    Ok(())
}

/// Stellt beim Start die letzte Fensterlage wieder her, sofern der Monitor noch da ist.
pub fn restore(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let Ok(file) = settings::path(app) else { return };
    let saved = serde_json::from_value::<Geometry>(settings::read(&file.with_file_name(GEOMETRY_FILE)));
    let monitors = window.available_monitors().unwrap_or_default();
    if let Ok(g) = saved {
        if monitors.iter().any(|m| g.reachable(area(m))) && place(&window, g).is_ok() {
            *app.state::<WindowState>().geometry.lock().unwrap_or_else(PoisonError::into_inner) = Some(g);
        }
    }
}

/// Merkt sich die Lage, solange das Fenster ein normales Fenster ist.
fn remember(window: &Window, state: &WindowState) {
    if state.mode.load(Ordering::SeqCst) != 0 || !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
        return;
    }
    let mut slot = state.geometry.lock().unwrap_or_else(PoisonError::into_inner);
    let next = if window.is_maximized().unwrap_or(false) {
        slot.map(|g| Geometry { maximized: true, ..g })
    } else if let (Ok(p), Ok(s)) = (window.outer_position(), window.inner_size()) {
        Some(Geometry { x: p.x, y: p.y, width: s.width, height: s.height, maximized: false })
    } else {
        None
    };
    if next.is_some() && *slot != next {
        *slot = next;
        state.dirty.store(true, Ordering::SeqCst);
    }
}

/// Schreibt die Lage, falls sie sich geändert hat.
pub fn save(app: &AppHandle) {
    let state = app.state::<WindowState>();
    if !state.dirty.swap(false, Ordering::SeqCst) {
        return;
    }
    if let (Some(g), Ok(file)) = (state.geometry(), settings::path(app)) {
        if let Ok(v) = serde_json::to_value(g) {
            let _ = settings::write(&file.with_file_name(GEOMETRY_FILE), &v);
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    id: String,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    scale: f64,
    primary: bool,
}

fn id(m: &Monitor) -> String {
    m.name().cloned().unwrap_or_else(|| format!("{}x{}", m.position().x, m.position().y))
}

#[tauri::command]
pub fn window_monitors(window: WebviewWindow) -> Result<Vec<MonitorInfo>> {
    let primary = window.primary_monitor()?.as_ref().map(id);
    Ok(window
        .available_monitors()?
        .iter()
        .map(|m| MonitorInfo {
            id: id(m),
            width: m.size().width,
            height: m.size().height,
            x: m.position().x,
            y: m.position().y,
            scale: m.scale_factor(),
            primary: Some(id(m)) == primary,
        })
        .collect())
}

fn find(window: &WebviewWindow, wanted: Option<&str>) -> Result<Monitor> {
    let all = window.available_monitors()?;
    let hit = wanted.and_then(|w| all.iter().find(|m| id(m) == w).cloned());
    // Ist der gespeicherte Monitor abgesteckt, bleibt das Fenster auf dem aktuellen bzw. primären.
    hit.or(window.current_monitor()?).or(window.primary_monitor()?).or_else(|| all.first().cloned()).ok_or_else(|| AppError::coded("monitor", "Kein Monitor gefunden"))
}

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

fn attach(window: &WebviewWindow, m: &Monitor) -> Result<()> {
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

fn detach(window: &WebviewWindow) -> Result<()> {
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

pub fn apply(window: &WebviewWindow, state: &WindowState, mode: Mode, monitor: Option<&str>) -> Result<()> {
    // Zwischenschritte sollen nicht als Fensterlage gespeichert werden, auch nicht das Ablösen vom Desktop
    let mut before = state.mode.swap(3, Ordering::SeqCst);
    let done = (|| {
        if before == 2 {
            detach(window)?;
            before = 0;
        }
        let m = find(window, monitor)?;
        switch(window, state, mode, &m, monitor.is_some())
    })();
    if done.is_err() {
        state.mode.store(before, Ordering::SeqCst);
    }
    done
}

fn switch(window: &WebviewWindow, state: &WindowState, mode: Mode, m: &Monitor, chosen: bool) -> Result<()> {
    match mode {
        Mode::Window => {
            window.set_fullscreen(false)?;
            window.set_shadow(true)?;
            window.set_decorations(true)?;
            window.set_skip_taskbar(false)?;
            // Vorherige Lage, ausser es wurde ausdrücklich ein anderer Monitor gewählt
            if let Some(g) = state.geometry() {
                let all = window.available_monitors()?;
                if g.reachable(area(m)) || (!chosen && all.iter().any(|m| g.reachable(area(m)))) {
                    place(window, g)?;
                    state.mode.store(0, Ordering::SeqCst);
                    return Ok(());
                }
            }
            let s = m.size().to_logical::<f64>(m.scale_factor());
            let (w, h) = ((s.width * 0.72).max(640.0), (s.height * 0.72).max(400.0));
            window.set_size(LogicalSize::new(w, h))?;
            let k = m.scale_factor();
            window.set_position(tauri::PhysicalPosition::new(
                m.position().x + ((f64::from(m.size().width) - w * k) / 2.0) as i32,
                m.position().y + ((f64::from(m.size().height) - h * k) / 2.5) as i32,
            ))?;
            state.mode.store(0, Ordering::SeqCst);
        }
        Mode::Fullscreen => {
            window.set_fullscreen(false)?;
            window.unmaximize()?;
            window.set_skip_taskbar(false)?;
            window.set_decorations(false)?;
            window.set_position(*m.position())?;
            window.set_size(*m.size())?;
            window.set_fullscreen(true)?;
            state.mode.store(1, Ordering::SeqCst);
        }
        Mode::Wallpaper => {
            window.set_fullscreen(false)?;
            window.unmaximize()?;
            window.set_decorations(false)?;
            // Der Schatten rahmenloser Fenster braucht einen Rand, der am Bildschirmrand als Lücke sichtbar wäre
            window.set_shadow(false)?;
            window.set_skip_taskbar(true)?;
            attach(window, m)?;
            state.mode.store(2, Ordering::SeqCst);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn window_apply(window: WebviewWindow, state: State<'_, WindowState>, mode: Mode, monitor: Option<String>) -> Result<()> {
    apply(&window, &state, mode, monitor.as_deref())
}

/// Wird nach dem ersten gerenderten Bild aufgerufen, damit kein weisses Fenster aufblitzt.
#[tauri::command]
pub fn window_ready(window: WebviewWindow, state: State<'_, WindowState>, hidden: bool) -> Result<()> {
    // Verborgen starten gilt nur für den automatischen Start mit Windows
    let hidden = hidden && std::env::args().any(|a| a == "--autostart");
    if !hidden && !state.is_wallpaper() {
        window.show()?;
        window.set_focus()?;
    }
    Ok(())
}

#[tauri::command]
pub fn window_behavior(state: State<'_, WindowState>, close_to_tray: bool) {
    state.close_to_tray.store(close_to_tray, Ordering::SeqCst);
}

#[tauri::command]
pub fn app_quit(app: AppHandle) {
    quit(&app);
}

pub fn quit(app: &AppHandle) {
    save(app);
    if let (Some(w), Some(s)) = (app.get_webview_window("main"), app.try_state::<WindowState>()) {
        if s.is_wallpaper() {
            let _ = detach(&w);
        }
    }
    app.exit(0);
}

/// Holt die App auf ausdrücklichen Wunsch nach vorn: Klick auf das Symbol im Infobereich oder erneuter Start.
/// Aus dem Desktop-Hintergrund kehrt sie dabei als Fenster zurück, sonst bliebe der Klick ohne sichtbare Wirkung.
pub fn summon(app: &AppHandle) {
    show(app);
    let _ = app.emit("tray", "show");
}

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        notify(app, true);
    }
}

/// Meldet der Oberfläche, ob überhaupt etwas sichtbar ist; unsichtbar wird nicht gerendert.
fn notify(app: &AppHandle, visible: bool) {
    let state = app.state::<WindowState>();
    if state.visible.swap(visible, Ordering::SeqCst) != visible {
        let _ = app.emit("window-visible", visible);
    }
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            if app.state::<WindowState>().close_to_tray.load(Ordering::SeqCst) {
                api.prevent_close();
                let _ = window.hide();
                notify(app, false);
            }
            save(app);
        }
        WindowEvent::Resized(_) | WindowEvent::Focused(_) => {
            let seen = window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false);
            notify(app, seen);
            remember(window, &app.state::<WindowState>());
        }
        WindowEvent::Moved(_) => remember(window, &app.state::<WindowState>()),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Area = (0, 0, 2400, 1600);
    const LEFT: Area = (-1920, 100, 1920, 1080);
    fn at(x: i32, y: i32) -> Geometry {
        Geometry { x, y, width: 1200, height: 700, maximized: false }
    }

    #[test]
    fn window_must_stay_reachable() {
        assert!(at(100, 100).reachable(MAIN));
        assert!(at(-1000, 0).reachable(MAIN), "ragt links hinaus, ist aber greifbar");
        assert!(!at(-1150, 0).reachable(MAIN));
        assert!(!at(2350, 0).reachable(MAIN));
        assert!(!at(100, 1590).reachable(MAIN));
        assert!(!at(100, -200).reachable(MAIN), "Titelleiste oberhalb des Bildschirms");
    }

    #[test]
    fn second_monitor_counts_only_while_connected() {
        assert!(at(-1800, 200).reachable(LEFT));
        assert!(!at(-1800, 200).reachable(MAIN));
    }

    #[test]
    fn stored_format_is_stable() {
        let g: Geometry = serde_json::from_str(r#"{"x":1,"y":2,"width":3,"height":4}"#).unwrap();
        assert_eq!(g, Geometry { x: 1, y: 2, width: 3, height: 4, maximized: false });
        assert!(serde_json::from_value::<Geometry>(serde_json::Value::Null).is_err());
    }
}
