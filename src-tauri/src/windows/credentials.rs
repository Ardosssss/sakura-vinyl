//! Kleine Hülle um den Windows-Anmeldeinformationsspeicher (Credential Manager).
//! Inhalte werden von Windows mit dem Benutzerkonto verschlüsselt (DPAPI).
//!
//! Schreibt gerade ein anderer Thread oder ein anderes Programm in diesen Speicher, meldet Windows vorhandene
//! Einträge kurzzeitig als «nicht gefunden», und gelöschte tauchen wieder auf. Deshalb gilt «nicht gefunden» erst
//! nach mehreren Versuchen, und Schreiben wie Löschen werden nachgeprüft. Sonst könnte eine Anmeldung nach
//! dem Trennen liegen bleiben.
use crate::error::{AppError, Result};
use windows::{
    core::{HRESULT, PCWSTR, PWSTR},
    Win32::{
        Foundation::ERROR_NOT_FOUND,
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE,
            CRED_TYPE_GENERIC,
        },
    },
};

const ATTEMPTS: u32 = 5;

fn pause() {
    std::thread::sleep(std::time::Duration::from_millis(15));
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

fn not_found(e: &windows::core::Error) -> bool {
    e.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0)
}

pub fn store(target: &str, secret: &str) -> Result<()> {
    if secret.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
        return Err(AppError::coded("credential_size", "Zugangsdaten sind zu gross für den Windows-Speicher"));
    }
    for _ in 0..ATTEMPTS {
        write(target, secret)?;
        if load(target)?.as_deref() == Some(secret) {
            return Ok(());
        }
    }
    Err(AppError::coded("credential_store", "Windows hat die Zugangsdaten nicht gespeichert"))
}

fn write(target: &str, secret: &str) -> Result<()> {
    let (mut name, mut user, mut blob) = (wide(target), wide("Sakura Vinyl"), secret.as_bytes().to_vec());
    let cred = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(name.as_mut_ptr()),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        UserName: PWSTR(user.as_mut_ptr()),
        ..Default::default()
    };
    // SAFETY: alle Puffer leben bis nach dem Aufruf; Windows kopiert den Inhalt.
    unsafe { CredWriteW(&cred, 0)? };
    Ok(())
}

pub fn load(target: &str) -> Result<Option<String>> {
    for _ in 1..ATTEMPTS {
        if let Some(s) = read(target)? {
            return Ok(Some(s));
        }
        pause();
    }
    read(target)
}

fn read(target: &str) -> Result<Option<String>> {
    let name = wide(target);
    let mut ptr: *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: bei Erfolg zeigt `ptr` auf eine von Windows verwaltete Struktur, die wir einmal freigeben.
    unsafe {
        match CredReadW(PCWSTR(name.as_ptr()), CRED_TYPE_GENERIC, None, &mut ptr) {
            Err(e) if not_found(&e) => return Ok(None),
            Err(e) => return Err(e.into()),
            Ok(()) => {}
        }
        let c = &*ptr;
        let bytes = if c.CredentialBlobSize == 0 {
            Vec::new()
        } else {
            std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec()
        };
        CredFree(ptr.cast());
        Ok(String::from_utf8(bytes).ok())
    }
}

pub fn delete(target: &str) -> Result<()> {
    let name = wide(target);
    let mut gone = 0;
    for _ in 0..ATTEMPTS * 12 {
        // SAFETY: nullterminierter Name, keine weiteren Zeiger.
        match unsafe { CredDeleteW(PCWSTR(name.as_ptr()), CRED_TYPE_GENERIC, None) } {
            Ok(()) => gone = 0,
            Err(e) if not_found(&e) => gone += 1,
            Err(e) => return Err(e.into()),
        }
        if gone == ATTEMPTS {
            return Ok(());
        }
        pause();
    }
    Err(AppError::coded("credential_delete", "Windows hat die Zugangsdaten nicht gelöscht"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let t = format!("SakuraVinyl/test-{}", std::process::id());
        assert_eq!(load(&t).unwrap(), None);
        store(&t, "geheim-ü").unwrap();
        assert_eq!(load(&t).unwrap().as_deref(), Some("geheim-ü"));
        store(&t, "neu").unwrap();
        assert_eq!(load(&t).unwrap().as_deref(), Some("neu"));
        delete(&t).unwrap();
        delete(&t).unwrap(); // zweimal löschen ist kein Fehler
        assert_eq!(load(&t).unwrap(), None);
        assert!(store(&t, &"x".repeat(5000)).is_err());
    }

    #[test]
    fn parallel_access_never_loses_an_entry() {
        std::thread::scope(|s| {
            for n in 0..4 {
                s.spawn(move || {
                    let t = format!("SakuraVinyl/test-parallel-{n}-{}", std::process::id());
                    for i in 0..25 {
                        store(&t, &i.to_string()).unwrap();
                        assert_eq!(load(&t).unwrap(), Some(i.to_string()));
                        delete(&t).unwrap();
                        assert_eq!(load(&t).unwrap(), None, "gelöschter Eintrag ist noch da");
                    }
                });
            }
        });
    }
}
