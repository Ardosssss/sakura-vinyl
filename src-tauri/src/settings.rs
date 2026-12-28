//! Einstellungen als JSON-Datei im Benutzerprofil. Das Schema gehört der Oberfläche;
//! Rust schreibt atomar und behält bei beschädigten Dateien eine Sicherung.
use crate::error::Result;
use serde_json::Value;
use std::{fs, io::Write, path::Path, path::PathBuf};
use tauri::{AppHandle, Manager};

pub fn path(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_config_dir()?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join("settings.json"))
}

pub fn read(file: &Path) -> Value {
    match fs::read_to_string(file) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| {
            let _ = fs::copy(file, file.with_extension("defekt.json"));
            Value::Null
        }),
        Err(_) => Value::Null,
    }
}

pub fn write(file: &Path, value: &Value) -> Result<()> {
    let tmp = file.with_extension("tmp");
    // Vor dem Ersetzen wirklich auf den Datenträger schreiben, sonst kann die Datei nach einem Absturz leer sein
    let mut f = fs::File::create(&tmp)?;
    f.write_all(&serde_json::to_vec_pretty(value)?)?;
    f.sync_all()?;
    drop(f);
    fs::rename(&tmp, file)?; // ersetzt unter Windows atomar
    Ok(())
}

#[tauri::command]
pub fn settings_load(app: AppHandle) -> Result<Value> {
    Ok(read(&path(&app)?))
}

#[tauri::command]
pub fn settings_save(app: AppHandle, value: Value) -> Result<()> {
    write(&path(&app)?, &value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sakura-vinyl-test-{}-{name}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d.join("settings.json")
    }

    #[test]
    fn roundtrip_and_overwrite() {
        let f = tmp("roundtrip");
        write(&f, &json!({"a": 1})).unwrap();
        write(&f, &json!({"a": 2, "ü": "桜"})).unwrap();
        assert_eq!(read(&f), json!({"a": 2, "ü": "桜"}));
        assert!(!f.with_extension("tmp").exists());
    }

    #[test]
    fn broken_file_is_backed_up() {
        let f = tmp("broken");
        fs::write(&f, "{ kaputt").unwrap();
        assert_eq!(read(&f), Value::Null);
        assert_eq!(fs::read_to_string(f.with_extension("defekt.json")).unwrap(), "{ kaputt");
    }

    #[test]
    fn missing_file_is_null() {
        assert_eq!(read(Path::new("Z:/gibt/es/nicht.json")), Value::Null);
    }
}
