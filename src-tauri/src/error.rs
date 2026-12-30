use serde::{Serialize, Serializer};

/// Fehler, die bis in die Oberfläche gereicht werden. `code` ist stabil und wird dort übersetzt.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Datei: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Netzwerk: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Fenster: {0}")]
    Tauri(#[from] tauri::Error),
    #[cfg(windows)]
    #[error("Windows: {0}")]
    Windows(#[from] windows::core::Error),
    #[cfg(target_os = "linux")]
    #[error("D-Bus: {0}")]
    DBus(#[from] zbus::Error),
    #[error("{message}")]
    Coded { code: &'static str, message: String },
}

impl AppError {
    pub fn coded(code: &'static str, message: impl Into<String>) -> Self {
        Self::Coded { code, message: message.into() }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Io(_) => "io",
            Self::Json(_) => "json",
            Self::Http(_) => "network",
            Self::Tauri(_) => "window",
            #[cfg(windows)]
            Self::Windows(_) => "windows",
            #[cfg(target_os = "linux")]
            Self::DBus(_) => "dbus",
            Self::Coded { code, .. } => code,
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("AppError", 2)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

pub type Result<T> = std::result::Result<T, AppError>;
