//! Kleine Hülle um den Secret Service (GNOME-Schlüsselbund, KWallet, KeePassXC).
//! Inhalte gehen verschlüsselt über den Sitzungsbus. Ohne Secret Service gibt es einen Fehler, nie eine Klartextdatei.
//!
//! Die Funktionen sind synchron, werden aber auch aus asynchronem Code gerufen, wo blockierendes zbus abbricht.
//! Deshalb läuft jeder Zugriff auf einem eigenen Thread mit eigener Laufzeit.
use crate::error::{AppError, Result};
use secret_service::{EncryptionType, Error, Item, SecretService};
use std::{collections::HashMap, future::Future, time::Duration};

/// Gleiche Grenze wie unter Windows.
const MAX_SECRET: usize = 2560;
const ATTEMPTS: u32 = 5;
/// `load` läuft beim Programmstart im Hauptthread und darf nicht lange hängen.
const QUICK: Duration = Duration::from_secs(4);
/// Schreiben und Löschen dürfen nach dem Entsperren fragen; so lange bleibt Zeit für die Eingabe.
const PROMPT: Duration = Duration::from_secs(120);

fn attributes(target: &str) -> HashMap<&str, &str> {
    HashMap::from([("application", "sakura-vinyl"), ("target", target)])
}

/// Führt `work` abseits des Aufrufers aus und bricht nach `limit` ab.
fn run<T, F>(code: &'static str, limit: Duration, work: impl FnOnce() -> F + Send) -> Result<T>
where
    T: Send,
    F: Future<Output = std::result::Result<T, Error>>,
{
    let fail = |m: String| AppError::coded(code, m);
    std::thread::scope(|s| {
        s.spawn(|| {
            let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
            match rt.block_on(async { tokio::time::timeout(limit, work()).await }) {
                Ok(Ok(v)) => Ok(v),
                Ok(Err(Error::Locked)) => Err(fail("Der Schlüsselbund ist gesperrt".into())),
                Ok(Err(Error::Prompt)) => Err(fail("Das Entsperren des Schlüsselbunds wurde abgebrochen".into())),
                Ok(Err(Error::NoResult)) => Err(fail("Es gibt keinen Standard-Schlüsselbund".into())),
                Ok(Err(e)) => Err(fail(format!("Schlüsselbund (Secret Service) nicht nutzbar: {e}"))),
                Err(_) => Err(fail("Der Schlüsselbund antwortet nicht".into())),
            }
        })
        .join()
        .unwrap_or_else(|_| Err(fail("Zugriff auf den Schlüsselbund ist fehlgeschlagen".into())))
    })
}

async fn connect<'a>() -> std::result::Result<SecretService<'a>, Error> {
    SecretService::connect(EncryptionType::Dh).await
}

pub fn store(target: &str, secret: &str) -> Result<()> {
    if secret.len() > MAX_SECRET {
        return Err(AppError::coded("credential_size", "Zugangsdaten sind zu gross für den Schlüsselbund"));
    }
    run("credential_store", PROMPT, || write(target, secret))?;
    if load(target)?.as_deref() == Some(secret) {
        return Ok(());
    }
    Err(AppError::coded("credential_store", "Der Schlüsselbund hat die Zugangsdaten nicht gespeichert"))
}

async fn write(target: &str, secret: &str) -> std::result::Result<(), Error> {
    let service = connect().await?;
    // Bewusst nur der Standard-Schlüsselbund: Der Ersatz «session» vergässe die Anmeldung beim Abmelden
    let collection = service.get_default_collection().await?;
    if collection.is_locked().await? {
        collection.unlock().await?;
    }
    collection.create_item("Sakura Vinyl", attributes(target), secret.as_bytes(), true, "text/plain").await?;
    Ok(())
}

/// Fragt nie nach dem Entsperren: Ist der Eintrag gesperrt, ist das ein Fehler.
pub fn load(target: &str) -> Result<Option<String>> {
    run("credential_store", QUICK, || read(target))
}

async fn read(target: &str) -> std::result::Result<Option<String>, Error> {
    let service = connect().await?;
    let found = service.search_items(attributes(target)).await?;
    if found.unlocked.is_empty() {
        return if found.locked.is_empty() { Ok(None) } else { Err(Error::Locked) };
    }
    // Liegen Einträge in mehreren Schlüsselbunden, gilt der neueste
    let mut newest: Option<(u64, &Item)> = None;
    for item in &found.unlocked {
        let at = item.get_modified().await.unwrap_or(0);
        if newest.is_none_or(|(t, _)| at > t) {
            newest = Some((at, item));
        }
    }
    let Some((_, item)) = newest else { return Ok(None) };
    Ok(String::from_utf8(item.get_secret().await?).ok())
}

pub fn delete(target: &str) -> Result<()> {
    if run("credential_delete", PROMPT, || remove(target))? {
        return Ok(());
    }
    Err(AppError::coded("credential_delete", "Der Schlüsselbund hat die Zugangsdaten nicht gelöscht"))
}

/// Löscht alle passenden Einträge; `true`, wenn danach nachweislich keiner mehr da ist.
async fn remove(target: &str) -> std::result::Result<bool, Error> {
    let service = connect().await?;
    let mut last = None;
    for _ in 0..ATTEMPTS {
        let found = service.search_items(attributes(target)).await?;
        if found.unlocked.is_empty() && found.locked.is_empty() {
            return Ok(true);
        }
        for item in found.locked.iter().chain(&found.unlocked) {
            // Ein Fehler kann heissen, dass jemand anderes schneller war; das klärt die nächste Suche
            let result = async {
                if item.is_locked().await? {
                    item.unlock().await?;
                }
                item.delete().await
            };
            match result.await {
                Err(Error::Prompt) => return Err(Error::Prompt),
                Err(e) => last = Some(e),
                Ok(()) => {}
            }
        }
    }
    last.map_or(Ok(false), Err)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Ohne erreichbaren, entsperrten Schlüsselbund (etwa in CI) werden die Tests übersprungen, ohne nachzufragen.
    fn usable() -> bool {
        let state = run("credential_store", QUICK, || async {
            let service = connect().await?;
            let collection = service.get_default_collection().await?;
            collection.is_locked().await
        });
        match state {
            Ok(false) => true,
            Ok(true) => {
                eprintln!("übersprungen: Der Schlüsselbund ist gesperrt");
                false
            }
            Err(e) => {
                eprintln!("übersprungen: {e}");
                false
            }
        }
    }

    #[test]
    fn roundtrip() {
        if !usable() {
            return;
        }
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
        if !usable() {
            return;
        }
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
