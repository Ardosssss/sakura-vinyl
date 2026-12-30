//! Optionale Anbindung an MPRIS2 (Sitzungsbus) für lokale Player.
//!
//! Es gilt eine Positivliste: Nur bekannte Programme, die eigene Musikdateien abspielen,
//! werden berücksichtigt. Streaming-Dienste (insbesondere Spotify) und Browser bleiben
//! aussen vor, damit deren Nutzungsregeln nicht über diesen Weg umgangen werden.
use crate::error::Result;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Manager};
use tokio::time::timeout;
use url::Url;
use zbus::{
    zvariant::{OwnedValue, Value},
    Connection,
};

/// Namensteil hinter `org.mpris.MediaPlayer2.` (ohne Instanz-Anhang), Vergleich ohne Gross-/Kleinschreibung.
const LOCAL_PLAYERS: &[&str] = &[
    "vlc",
    "mpv",
    "strawberry",
    "clementine",
    "rhythmbox",
    "elisa",
    "amarok",
    "audacious",
    "deadbeef",
    "quodlibet",
    "lollypop",
    "org.gnome.lollypop",
    "gmusicbrowser",
    "cantata",
    "mpd",
    "tauon",
    "tauonmb",
    "com.github.taiko2k.tauonmb",
    "sayonara",
    "qmmp",
    "smplayer",
    "celluloid",
    "io.github.celluloid_player.celluloid",
    "haruna",
    "dragonplayer",
    "gnomemusic",
    "org.gnome.music",
];

const PREFIX: &str = "org.mpris.MediaPlayer2.";
const PATH: &str = "/org/mpris/MediaPlayer2";
const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
const DBUS: &str = "org.freedesktop.DBus";

/// Abgefragt wird alle 1,2 s: Ein hängender Player darf höchstens so lange aufhalten.
const QUERY_TIMEOUT: Duration = Duration::from_millis(500);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(1);
const COVER_LIMIT: u64 = 16 << 20;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    app: String,
    title: String,
    artist: String,
    album: String,
    playing: bool,
    position: f64,
    duration: f64,
    cover: Option<String>,
}

#[derive(Debug, Default)]
struct Metadata {
    title: String,
    artist: String,
    album: String,
    url: Option<String>,
    art_url: Option<String>,
    duration: f64,
}

struct Player {
    bus_name: String,
    /// Eindeutiger Name: Aufrufe dorthin starten nie versehentlich ein Programm.
    owner: String,
    playing: bool,
    position: f64,
    meta: Metadata,
}

/// Namensteil ohne `.instance…`, z. B. `vlc.instance42` → `vlc`.
fn app_name(app_id: &str) -> &str {
    let name = app_id.strip_prefix(PREFIX).unwrap_or(app_id);
    match name.rfind(".instance") {
        Some(i) if !name[i + 1..].contains('.') => &name[..i],
        _ => name,
    }
}

pub fn is_local_player(app_id: &str) -> bool {
    let name = app_name(app_id);
    LOCAL_PLAYERS.iter().any(|p| name.eq_ignore_ascii_case(p))
}

/// Packt verschachtelte Varianten aus.
fn unwrap<'a, 'v>(mut v: &'a Value<'v>) -> &'a Value<'v> {
    while let Value::Value(inner) = v {
        v = inner;
    }
    v
}

fn text(v: &Value) -> Option<String> {
    match unwrap(v) {
        Value::Str(s) => Some(s.to_string()),
        _ => None,
    }
}

/// Liste von Namen; manche Player liefern fälschlich nur eine Zeichenkette.
fn names(v: &Value) -> String {
    match unwrap(v) {
        Value::Array(a) => a.iter().filter_map(text).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", "),
        other => text(other).unwrap_or_default(),
    }
}

/// Mikrosekunden beliebigen Zahlentyps → Sekunden.
fn seconds(v: &Value) -> f64 {
    let micros = match *unwrap(v) {
        Value::I64(n) => n as f64,
        Value::U64(n) => n as f64,
        Value::I32(n) => n.into(),
        Value::U32(n) => n.into(),
        Value::I16(n) => n.into(),
        Value::U16(n) => n.into(),
        Value::U8(n) => n.into(),
        Value::F64(n) => n,
        _ => 0.0,
    };
    if micros.is_finite() && micros > 0.0 {
        micros / 1e6
    } else {
        0.0
    }
}

fn file_name(url: &str) -> Option<String> {
    let parsed = Url::parse(url).ok()?;
    let path = parsed.to_file_path().ok()?;
    Some(path.file_name()?.to_string_lossy().into_owned())
}

fn metadata(v: &Value) -> Metadata {
    let mut m = Metadata::default();
    let Value::Dict(dict) = unwrap(v) else { return m };
    for (key, value) in dict.iter() {
        match text(key).as_deref() {
            Some("xesam:title") => m.title = text(value).unwrap_or_default(),
            Some("xesam:artist") => m.artist = names(value),
            Some("xesam:album") => m.album = text(value).unwrap_or_default(),
            Some("xesam:url") => m.url = text(value),
            Some("mpris:artUrl") => m.art_url = text(value),
            Some("mpris:length") => m.duration = seconds(value),
            _ => {}
        }
    }
    if m.title.trim().is_empty() {
        m.title = m.url.as_deref().and_then(file_name).unwrap_or_default();
    }
    m
}

/// Netzadressen sind keine eigenen Dateien; eine fehlende Adresse ist in Ordnung.
fn is_remote(url: Option<&str>) -> bool {
    url.is_some_and(|u| {
        let u = u.trim_start().to_ascii_lowercase();
        u.starts_with("http:") || u.starts_with("https:")
    })
}

/// Verbindung zum Sitzungsbus, wird zwischen den Abfragen wiederverwendet.
static BUS: tokio::sync::Mutex<Option<Connection>> = tokio::sync::Mutex::const_new(None);

/// Ohne Sitzungsbus gibt es schlicht keine Player; beim nächsten Mal wird erneut versucht.
async fn bus() -> Option<Connection> {
    let mut cached = BUS.lock().await;
    if cached.is_none() {
        *cached = timeout(COMMAND_TIMEOUT, Connection::session()).await.ok().and_then(|c| c.ok());
    }
    cached.clone()
}

async fn query(conn: Connection, bus_name: String) -> Option<Player> {
    let reply = conn.call_method(Some(DBUS), "/org/freedesktop/DBus", Some(DBUS), "GetNameOwner", &bus_name.as_str()).await.ok()?;
    let owner: String = reply.body().deserialize().ok()?;
    let reply = conn.call_method(Some(owner.as_str()), PATH, Some("org.freedesktop.DBus.Properties"), "GetAll", &PLAYER).await.ok()?;
    let props: HashMap<String, OwnedValue> = reply.body().deserialize().ok()?;
    let meta = props.get("Metadata").map(|v| metadata(v)).unwrap_or_default();
    if is_remote(meta.url.as_deref()) {
        return None;
    }
    Some(Player {
        playing: props.get("PlaybackStatus").and_then(|v| text(v)).as_deref() == Some("Playing"),
        position: props.get("Position").map(|v| seconds(v)).unwrap_or_default(),
        bus_name,
        owner,
        meta,
    })
}

/// Der spielende erlaubte Player, sonst der erste erlaubte.
async fn select(conn: &Connection) -> Result<Option<Player>> {
    let list = conn.call_method(Some(DBUS), "/org/freedesktop/DBus", Some(DBUS), "ListNames", &());
    let Ok(reply) = timeout(QUERY_TIMEOUT, list).await else { return Ok(None) };
    let reply = match reply {
        Ok(r) => r,
        Err(e) => {
            // Verbindung vermutlich tot: beim nächsten Mal neu aufbauen
            *BUS.lock().await = None;
            return Err(e.into());
        }
    };
    let all: Vec<String> = reply.body().deserialize()?;
    // Gleichzeitig abfragen, damit sich Zeitüberschreitungen nicht addieren
    let mut tasks = tokio::task::JoinSet::new();
    for name in all.into_iter().filter(|n| n.starts_with(PREFIX) && is_local_player(n)) {
        let conn = conn.clone();
        tasks.spawn(async move { timeout(QUERY_TIMEOUT, query(conn, name)).await.ok().flatten() });
    }
    let mut players = Vec::new();
    while let Some(done) = tasks.join_next().await {
        players.extend(done.ok().flatten());
    }
    players.sort_by(|a, b| a.bus_name.cmp(&b.bus_name));
    let index = players.iter().position(|p| p.playing).unwrap_or(0);
    Ok((index < players.len()).then(|| players.swap_remove(index)))
}

fn image_type(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("jpg")
    } else if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else {
        None
    }
}

/// Zuletzt geprüftes Bild: Adresse, Grösse, Änderungszeit → Kopie (oder keine).
type CoverKey = (String, u64, Option<SystemTime>);
static LAST_COVER: Mutex<Option<(CoverKey, Option<PathBuf>)>> = Mutex::new(None);

/// Kopiert ein lokales Bild unter seiner Prüfsumme nach `dir`.
fn copy_cover(source: &Path, dir: &Path) -> Option<PathBuf> {
    let mut data = Vec::new();
    std::fs::File::open(source).ok()?.take(COVER_LIMIT + 1).read_to_end(&mut data).ok()?;
    if data.len() as u64 > COVER_LIMIT {
        return None;
    }
    let ext = image_type(&data)?;
    std::fs::create_dir_all(dir).ok()?;
    let name: String = Sha256::digest(&data).iter().take(16).map(|b| format!("{b:02x}")).collect();
    let file = dir.join(format!("{name}.{ext}"));
    if !file.exists() {
        std::fs::write(&file, &data).ok()?;
    }
    Some(file)
}

/// Nur `file://`; aus dem Netz wird nichts geladen.
fn thumbnail(app: &AppHandle, art_url: &str) -> Option<String> {
    let url = Url::parse(art_url).ok().filter(|u| u.scheme() == "file")?;
    let source = url.to_file_path().ok()?;
    // Vor dem Öffnen prüfen: Eine Pipe oder ein Gerät würde sonst blockieren
    let info = std::fs::metadata(&source).ok().filter(|m| m.is_file() && m.len() > 0 && m.len() <= COVER_LIMIT)?;
    let key = (art_url.to_owned(), info.len(), info.modified().ok());
    let mut last = LAST_COVER.lock().unwrap_or_else(|e| e.into_inner());
    let file = match last.as_ref() {
        Some((k, file)) if *k == key && file.as_ref().is_none_or(|f| f.exists()) => file.clone(),
        _ => {
            let dir = app.path().app_cache_dir().ok()?.join("covers");
            let file = copy_cover(&source, &dir);
            let _ = app.asset_protocol_scope().allow_directory(&dir, false);
            *last = Some((key, file.clone()));
            file
        }
    };
    file.map(|f| f.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn media_state(app: AppHandle) -> Result<Option<MediaState>> {
    let Some(conn) = bus().await else { return Ok(None) };
    let Some(p) = select(&conn).await? else { return Ok(None) };
    let cover = match p.meta.art_url {
        Some(url) => tauri::async_runtime::spawn_blocking(move || thumbnail(&app, &url)).await?,
        None => None,
    };
    Ok(Some(MediaState {
        app: app_name(&p.bus_name).to_owned(),
        title: p.meta.title,
        artist: p.meta.artist,
        album: p.meta.album,
        playing: p.playing,
        position: p.position,
        duration: p.meta.duration,
        cover,
    }))
}

#[tauri::command]
pub async fn media_command(action: String) -> Result<bool> {
    let method = match action.as_str() {
        "toggle" => "PlayPause",
        "next" => "Next",
        "previous" => "Previous",
        _ => return Ok(false),
    };
    let Some(conn) = bus().await else { return Ok(false) };
    let Some(p) = select(&conn).await? else { return Ok(false) };
    let call = conn.call_method(Some(p.owner.as_str()), PATH, Some(PLAYER), method, &());
    Ok(matches!(timeout(COMMAND_TIMEOUT, call).await, Ok(Ok(_))))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dict(entries: Vec<(&str, Value<'static>)>) -> Value<'static> {
        let map: HashMap<String, Value> = entries.into_iter().map(|(k, v)| (k.to_owned(), v)).collect();
        Value::from(map)
    }

    #[test]
    fn only_local_players_are_allowed() {
        for ok in [
            "org.mpris.MediaPlayer2.vlc",
            "org.mpris.MediaPlayer2.vlc.instance4711",
            "org.mpris.MediaPlayer2.mpv.instance-12",
            "org.mpris.MediaPlayer2.DeaDBeeF",
            "org.mpris.MediaPlayer2.Lollypop",
            "org.mpris.MediaPlayer2.org.gnome.Music",
            "org.mpris.MediaPlayer2.io.github.celluloid_player.Celluloid.instance_1",
        ] {
            assert!(is_local_player(ok), "{ok}");
        }
        for no in [
            "org.mpris.MediaPlayer2.spotify",
            "org.mpris.MediaPlayer2.spotifyd.instance9",
            "org.mpris.MediaPlayer2.ncspot",
            "org.mpris.MediaPlayer2.firefox.instance_1_42",
            "org.mpris.MediaPlayer2.chromium.instance2",
            "org.mpris.MediaPlayer2.playerctld",
            "org.mpris.MediaPlayer2.vlc-spotify",
            "org.mpris.MediaPlayer2.spotify.vlc",
            "org.mpris.MediaPlayer2.mpv.spotify",
        ] {
            assert!(!is_local_player(no), "{no}");
        }
    }

    #[test]
    fn metadata_is_parsed() {
        let m = metadata(&dict(vec![
            ("xesam:title", Value::from("Titel")),
            ("xesam:artist", Value::from(vec!["A", "B"])),
            ("xesam:album", Value::from("Album")),
            ("mpris:length", Value::I64(2_500_000)),
            ("mpris:artUrl", Value::from("file:///tmp/a.jpg")),
        ]));
        assert_eq!((m.title.as_str(), m.artist.as_str(), m.album.as_str()), ("Titel", "A, B", "Album"));
        assert_eq!((m.duration, m.art_url.as_deref()), (2.5, Some("file:///tmp/a.jpg")));
    }

    #[test]
    fn wrong_or_missing_types_are_tolerated() {
        let m = metadata(&dict(vec![
            ("xesam:title", Value::U32(1)),
            ("xesam:artist", Value::from("Solo")),
            ("xesam:url", Value::from("file:///musik/Fr%C3%BChling%20%231.flac")),
            ("mpris:length", Value::U64(1_000_000)),
        ]));
        assert_eq!((m.title.as_str(), m.artist.as_str(), m.duration), ("Frühling #1.flac", "Solo", 1.0));
        assert_eq!(seconds(&Value::I64(-5)), 0.0);
        assert_eq!(seconds(&Value::from("3")), 0.0);
        assert_eq!(metadata(&Value::from("kein Wörterbuch")).title, "");
    }

    #[test]
    fn web_addresses_are_not_local() {
        assert!(is_remote(Some("https://example.org/a.mp3")));
        assert!(is_remote(Some("HTTP://example.org/a.mp3")));
        assert!(!is_remote(Some("file:///a.mp3")));
        assert!(!is_remote(None));
    }

    #[test]
    fn only_images_are_accepted_as_cover() {
        assert_eq!(image_type(&[0xff, 0xd8, 0xff, 0xe0]), Some("jpg"));
        assert_eq!(image_type(b"\x89PNG\r\n\x1a\n...."), Some("png"));
        assert_eq!(image_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(image_type(b"<svg/>"), None);
    }
}
