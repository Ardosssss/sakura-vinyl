//! Sakura Vinyl – nativer Teil: Fenster, Tray, Bibliothek, Spotify, Systemstatus.
#[cfg_attr(windows, path = "windows/credentials.rs")]
#[cfg_attr(target_os = "linux", path = "linux/credentials.rs")]
mod credentials;
#[cfg_attr(windows, path = "windows/desktop.rs")]
#[cfg_attr(target_os = "linux", path = "linux/desktop.rs")]
mod desktop;
mod error;
mod library;
#[cfg_attr(windows, path = "windows/media.rs")]
#[cfg_attr(target_os = "linux", path = "linux/media.rs")]
mod media;
mod settings;
mod spotify;
#[cfg_attr(windows, path = "windows/system.rs")]
#[cfg_attr(target_os = "linux", path = "linux/system.rs")]
mod system;
mod tray;
mod window;

use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;

#[allow(clippy::missing_panics_doc)]
pub fn run() {
    desktop::prepare();
    let context = tauri::generate_context!();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| window::summon(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--autostart"])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(spotify::Spotify::new(&context.config().identifier))
        .manage(window::WindowState::default())
        .setup(|app| {
            tray::create(app.handle())?;
            window::restore(app.handle());
            // Fensterlage gebündelt sichern, damit sie auch einen Absturz übersteht
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    window::save(&handle);
                }
            });
            // Sicherheitsnetz: Falls die Oberfläche nicht startet, das Fenster trotzdem zeigen.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(20)).await;
                if let Some(w) = handle.get_webview_window("main") {
                    if !w.is_visible().unwrap_or(true) && !std::env::args().any(|a| a == "--autostart") {
                        let _ = w.show();
                    }
                }
            });
            Ok(())
        })
        .on_window_event(window::on_event)
        .invoke_handler(tauri::generate_handler![
            settings::settings_load,
            settings::settings_save,
            library::library_scan,
            media::media_state,
            media::media_command,
            spotify::spotify_status,
            spotify::spotify_connect,
            spotify::spotify_cancel,
            spotify::spotify_disconnect,
            spotify::spotify_player,
            spotify::spotify_queue,
            spotify::spotify_devices,
            spotify::spotify_command,
            system::system_hardware,
            system::system_power,
            tray::tray_language,
            window::window_monitors,
            window::window_apply,
            window::window_ready,
            window::window_behavior,
            window::app_quit,
        ])
        .run(context)
        .expect("Sakura Vinyl konnte nicht gestartet werden");
}
