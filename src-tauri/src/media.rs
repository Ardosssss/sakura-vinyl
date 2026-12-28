//! Optionale Anbindung an die Windows-Systemmediensteuerung (SMTC) für lokale Player.
//!
//! Es gilt eine Positivliste: Nur bekannte Programme, die eigene Musikdateien abspielen,
//! werden berücksichtigt. Streaming-Dienste (insbesondere Spotify) und Browser bleiben
//! aussen vor, damit deren Nutzungsregeln nicht über diesen Weg umgangen werden.
use crate::error::Result;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as SessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Playback,
    },
    Storage::Streams::{DataReader, IRandomAccessStreamReference},
};

const LOCAL_PLAYERS: [&str; 14] = [
    "vlc", "foobar2000", "musicbee", "aimp", "winamp", "mediamonkey", "zunemusic", "wmplayer", "mpc-hc", "mpc-be", "potplayer", "clementine",
    "strawberry", "dopamine",
];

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

pub fn is_local_player(app_id: &str) -> bool {
    let id = app_id.to_lowercase();
    LOCAL_PLAYERS.iter().any(|p| id.contains(p))
}

fn session() -> Result<Option<Session>> {
    let manager = SessionManager::RequestAsync()?.join()?;
    let all = manager.GetSessions()?;
    let mut fallback = None;
    for s in &all {
        if !is_local_player(&s.SourceAppUserModelId()?.to_string_lossy()) {
            continue;
        }
        if s.GetPlaybackInfo()?.PlaybackStatus()? == Playback::Playing {
            return Ok(Some(s));
        }
        fallback = fallback.or(Some(s));
    }
    Ok(fallback)
}

fn thumbnail(app: &AppHandle, r: &IRandomAccessStreamReference) -> Option<String> {
    let stream = r.OpenReadAsync().ok()?.join().ok()?;
    let size = u32::try_from(stream.Size().ok()?).ok().filter(|s| *s > 0 && *s < 16 << 20)?;
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.LoadAsync(size).ok()?.join().ok()?;
    let mut data = vec![0u8; size as usize];
    reader.ReadBytes(&mut data).ok()?;
    let ext = if data.starts_with(&[0x89, b'P', b'N', b'G']) { "png" } else { "jpg" };
    let dir = app.path().app_cache_dir().ok()?.join("covers");
    std::fs::create_dir_all(&dir).ok()?;
    let _ = app.asset_protocol_scope().allow_directory(&dir, false);
    let name: String = Sha256::digest(&data).iter().take(16).map(|b| format!("{b:02x}")).collect();
    let file = dir.join(format!("{name}.{ext}"));
    if !file.exists() {
        std::fs::write(&file, &data).ok()?;
    }
    Some(file.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn media_state(app: AppHandle) -> Result<Option<MediaState>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(s) = session()? else { return Ok(None) };
        let p = s.TryGetMediaPropertiesAsync()?.join()?;
        let t = s.GetTimelineProperties()?;
        let secs = |d: windows::Foundation::TimeSpan| d.Duration as f64 / 1e7;
        Ok(Some(MediaState {
            app: s.SourceAppUserModelId()?.to_string_lossy(),
            title: p.Title()?.to_string_lossy(),
            artist: p.Artist()?.to_string_lossy(),
            album: p.AlbumTitle()?.to_string_lossy(),
            playing: s.GetPlaybackInfo()?.PlaybackStatus()? == Playback::Playing,
            position: secs(t.Position()?),
            duration: secs(t.EndTime()?),
            cover: p.Thumbnail().ok().and_then(|r| thumbnail(&app, &r)),
        }))
    })
    .await?
}

#[tauri::command]
pub async fn media_command(action: String) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(s) = session()? else { return Ok(false) };
        let op = match action.as_str() {
            "toggle" => s.TryTogglePlayPauseAsync()?,
            "next" => s.TrySkipNextAsync()?,
            "previous" => s.TrySkipPreviousAsync()?,
            _ => return Ok(false),
        };
        Ok(op.join()?)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_players_are_allowed() {
        for ok in ["vlc.exe", "foobar2000.exe", "Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic", "MusicBee.exe"] {
            assert!(is_local_player(ok), "{ok}");
        }
        for no in ["Spotify.exe", "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", "Chrome", "MSEdge", "firefox.exe", "AppleInc.AppleMusicWin"] {
            assert!(!is_local_player(no), "{no}");
        }
    }
}
