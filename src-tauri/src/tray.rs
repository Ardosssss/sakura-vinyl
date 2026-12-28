//! Symbol im Infobereich der Taskleiste. Aktionen werden als Ereignis an die Oberfläche gereicht.
use crate::{error::Result, window};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter,
};

fn menu(app: &AppHandle, lang: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let de = lang == "de";
    let t = |a: &'static str, b: &'static str| if de { a } else { b };
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    Menu::with_items(
        app,
        &[
            &item("show", t("Anzeigen", "Show"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("toggle", t("Wiedergabe / Pause", "Play / pause"))?,
            &item("next", t("Nächster Titel", "Next track"))?,
            &item("previous", t("Vorheriger Titel", "Previous track"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("wallpaper", t("Desktop-Hintergrund ein/aus", "Toggle desktop wallpaper"))?,
            &item("settings", t("Einstellungen", "Settings"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", t("Beenden", "Quit"))?,
        ],
    )
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let mut b = TrayIconBuilder::with_id("main")
        .tooltip("Sakura Vinyl")
        .menu(&menu(app, "de")?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "quit" => window::quit(app),
            "show" => window::summon(app),
            id => {
                if id == "settings" {
                    window::show(app);
                }
                let _ = app.emit("tray", id.to_string());
            }
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                window::summon(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
}

#[tauri::command]
pub fn tray_language(app: AppHandle, language: String) -> Result<()> {
    if let Some(t) = app.tray_by_id("main") {
        t.set_menu(Some(menu(&app, &language)?))?;
    }
    Ok(())
}
