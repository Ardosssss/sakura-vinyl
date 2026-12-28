//! Lokale Musikbibliothek: Ordner durchsuchen, Tags lesen, eingebettete Cover zwischenspeichern.
use crate::error::Result;
use lofty::{file::AudioFile, file::TaggedFileExt, picture::PictureType, prelude::Accessor, tag::ItemKey};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

const AUDIO: [&str; 9] = ["mp3", "flac", "m4a", "aac", "ogg", "opus", "wav", "oga", "mp4"];
const MAX_COVER: usize = 24 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub track_no: u32,
    pub disc_no: u32,
    pub year: u32,
    pub duration: f64,
    pub cover: Option<String>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn image_ext(data: &[u8]) -> Option<&'static str> {
    match data {
        [0xFF, 0xD8, 0xFF, ..] => Some("jpg"),
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        [b'G', b'I', b'F', ..] => Some("gif"),
        _ => None,
    }
}

fn store_cover(data: &[u8], dir: &Path) -> Option<String> {
    let ext = image_ext(data)?;
    if data.len() > MAX_COVER {
        return None;
    }
    let file = dir.join(format!("{}.{ext}", &hex(&Sha256::digest(data))[..32]));
    if !file.exists() {
        fs::write(&file, data).ok()?;
    }
    Some(file.to_string_lossy().into_owned())
}

/// Cover-Datei neben der Musik (cover.jpg, folder.png …), falls nichts eingebettet ist.
fn folder_cover(audio: &Path, dir: &Path) -> Option<String> {
    for stem in ["cover", "folder", "front", "album"] {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let f = audio.with_file_name(format!("{stem}.{ext}"));
            if f.metadata().is_ok_and(|m| m.len() as usize <= MAX_COVER) {
                return store_cover(&fs::read(f).ok()?, dir);
            }
        }
    }
    None
}

pub fn read_track(path: &Path, covers: &Path) -> Option<Track> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    if !AUDIO.contains(&ext.as_str()) {
        return None;
    }
    let p = path.to_string_lossy().into_owned();
    let stem = path.file_stem()?.to_string_lossy().into_owned();
    let folder = path.parent().and_then(Path::file_name).map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut t = Track {
        id: hex(&Sha256::digest(p.to_lowercase().as_bytes()))[..24].to_string(),
        path: p,
        title: stem,
        artist: String::new(),
        album: folder,
        album_artist: String::new(),
        track_no: 0,
        disc_no: 0,
        year: 0,
        duration: 0.0,
        cover: None,
    };
    // Dateien ohne lesbare Tags bleiben abspielbar; sie heissen dann wie die Datei.
    if let Ok(file) = lofty::read_from_path(path) {
        t.duration = file.properties().duration().as_secs_f64();
        if let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) {
            let set = |dst: &mut String, v: Option<std::borrow::Cow<'_, str>>| {
                if let Some(v) = v.filter(|v| !v.trim().is_empty()) {
                    *dst = v.trim().to_string();
                }
            };
            set(&mut t.title, tag.title());
            set(&mut t.artist, tag.artist());
            set(&mut t.album, tag.album());
            t.album_artist = tag.get_string(ItemKey::AlbumArtist).unwrap_or(&t.artist).to_string();
            t.track_no = tag.track().unwrap_or(0);
            t.disc_no = tag.disk().unwrap_or(0);
            t.year = tag.date().map(|d| u32::from(d.year)).unwrap_or(0);
            let pics = tag.pictures();
            let pic = pics.iter().find(|p| p.pic_type() == PictureType::CoverFront).or_else(|| pics.first());
            t.cover = pic.and_then(|p| store_cover(p.data(), covers));
        }
    }
    if t.cover.is_none() {
        t.cover = folder_cover(path, covers);
    }
    Some(t)
}

pub fn scan(folders: &[PathBuf], covers: &Path, mut progress: impl FnMut(usize) -> bool) -> Vec<Track> {
    let mut out: Vec<Track> = Vec::new();
    for folder in folders {
        for entry in WalkDir::new(folder).follow_links(false).into_iter().filter_map(std::result::Result::ok) {
            if !entry.file_type().is_file() {
                continue;
            }
            if let Some(t) = read_track(entry.path(), covers) {
                out.push(t);
                if out.len() % 25 == 0 && !progress(out.len()) {
                    return out;
                }
            }
        }
    }
    let key = |t: &Track| (t.album_artist.to_lowercase(), t.album.to_lowercase(), t.disc_no, t.track_no, t.title.to_lowercase());
    out.sort_by_cached_key(key);
    out.dedup_by(|a, b| a.id == b.id);
    out
}

static GENERATION: AtomicU64 = AtomicU64::new(0);

/// Durchsucht die Ordner in einem Hintergrund-Thread. Ein neuer Aufruf bricht den vorherigen ab.
#[tauri::command]
pub async fn library_scan(app: AppHandle, folders: Vec<String>) -> Result<Vec<Track>> {
    let mine = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let covers = app.path().app_cache_dir()?.join("covers");
    fs::create_dir_all(&covers)?;
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_directory(&covers, false);
    let folders: Vec<PathBuf> = folders.into_iter().map(PathBuf::from).filter(|p| p.is_dir()).collect();
    for f in &folders {
        // Nur vom Benutzer gewählte Ordner werden für den Player lesbar.
        let _ = scope.allow_directory(f, true);
    }
    let handle = app.clone();
    let tracks = tauri::async_runtime::spawn_blocking(move || {
        scan(&folders, &covers, |n| {
            let _ = handle.emit("library-progress", n);
            GENERATION.load(Ordering::SeqCst) == mine
        })
    })
    .await?;
    Ok(tracks)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(path: &Path, secs: u32) {
        let (rate, n) = (8000u32, 8000 * secs);
        let mut b = Vec::new();
        b.extend(b"RIFF");
        b.extend((36 + n * 2).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend(1u16.to_le_bytes());
        b.extend(1u16.to_le_bytes());
        b.extend(rate.to_le_bytes());
        b.extend((rate * 2).to_le_bytes());
        b.extend(2u16.to_le_bytes());
        b.extend(16u16.to_le_bytes());
        b.extend(b"data");
        b.extend((n * 2).to_le_bytes());
        b.resize(b.len() + n as usize * 2, 0);
        fs::write(path, b).unwrap();
    }

    #[test]
    fn scans_untagged_files_and_folder_cover() {
        let root = std::env::temp_dir().join(format!("sakura-vinyl-lib-{}", std::process::id()));
        let (music, covers) = (root.join("Mein Album"), root.join("covers"));
        fs::create_dir_all(&music).unwrap();
        fs::create_dir_all(&covers).unwrap();
        wav(&music.join("02 Zweites.wav"), 2);
        wav(&music.join("01 Erstes.wav"), 1);
        fs::write(music.join("notiz.txt"), "keine Musik").unwrap();
        fs::write(music.join("cover.png"), [0x89, b'P', b'N', b'G', 1, 2, 3, 4]).unwrap();
        let t = scan(&[music], &covers, |_| true);
        assert_eq!(t.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["01 Erstes", "02 Zweites"]);
        assert_eq!(t[0].album, "Mein Album");
        assert!((t[1].duration - 2.0).abs() < 0.05);
        assert!(t[0].cover.as_ref().is_some_and(|c| c.ends_with(".png")));
        assert_eq!(t[0].cover, t[1].cover);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_non_image_covers() {
        assert_eq!(image_ext(b"<svg onload=alert(1)>"), None);
        assert_eq!(image_ext(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpg"));
    }
}
