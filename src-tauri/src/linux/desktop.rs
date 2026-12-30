//! Desktop-Hintergrund unter Linux: ein rahmenloses Fenster, das der Fensterverwalter unter alle anderen legt.
//!
//! Anders als unter Windows gibt es keine Ebene zwischen Hintergrundbild und Symbolen, die alle Oberflächen
//! kennen. Die Szene verdeckt deshalb die Desktop-Symbole, bleibt aber hinter Fenstern und Leisten.
use crate::error::{AppError, Result};
use gtk::{gdk, prelude::*};
use tauri::{Monitor, WebviewWindow};

/// Unter Wayland dürfen Programme ihre Fenster weder platzieren noch nach hinten legen. Fensterlage, Monitorwahl
/// und Hintergrundmodus laufen deshalb über X11 (XWayland). Wer `GDK_BACKEND` selbst setzt, behält seine Wahl.
/// Bewusst keine Umgebungsvariable: Sie ginge an den Browser über, den die Spotify-Anmeldung öffnet.
pub fn prepare() {
    if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some_and(|d| !d.is_empty()) {
        gdk::set_allowed_backends("x11,*");
    }
}

/// GTK darf nur im Hauptthread angesprochen werden, die Befehle der Oberfläche laufen in anderen.
fn on_main<T: Send + 'static>(window: &WebviewWindow, f: impl FnOnce(&gtk::ApplicationWindow) -> T + Send + 'static) -> Result<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    let w = window.clone();
    window.run_on_main_thread(move || {
        if let Ok(g) = w.gtk_window() {
            let _ = tx.send(f(&g));
        }
    })?;
    rx.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| AppError::coded("window", "Das Fenster antwortet nicht"))
}

pub fn attach(window: &WebviewWindow, m: &Monitor) -> Result<()> {
    if !on_main(window, |g| g.display().backend().is_x11())? {
        return Err(AppError::coded("wallpaper", "Der Hintergrundmodus braucht X11 oder XWayland"));
    }
    window.set_position(*m.position())?;
    window.set_size(*m.size())?;
    window.set_always_on_bottom(true)?;
    on_main(window, |g| {
        g.stick(); // auf allen Arbeitsflächen
        g.set_accept_focus(false);
    })?;
    window.show()?;
    // Manche Fensterverwalter rücken ein Fenster beim Einblenden zurecht
    window.set_position(*m.position())?;
    Ok(())
}

pub fn detach(window: &WebviewWindow) -> Result<()> {
    window.set_always_on_bottom(false)?;
    // Ohne Warten: Beim Beenden läuft dieser Aufruf bereits im Hauptthread
    let w = window.clone();
    window.run_on_main_thread(move || {
        if let Ok(g) = w.gtk_window() {
            g.unstick();
            g.set_accept_focus(true);
        }
    })?;
    Ok(())
}
