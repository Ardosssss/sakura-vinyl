//! Offizielle Spotify-Web-API: Authorization Code Flow mit PKCE und Fernsteuerung.
//!
//! - Kein Client-Secret, keine eingebauten Schlüssel: Die Client-ID stammt vom Benutzer.
//! - Tokens verlassen diesen Prozess nicht; das Refresh-Token liegt im Windows-Anmeldeinformationsspeicher.
//! - Dieses Modul kennt die 3D-Szene nicht und löst keine Animationen aus.
use crate::{
    credentials,
    error::{AppError, Result},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{header::RETRY_AFTER, Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{Mutex, Notify},
    time::timeout,
};
use url::Url;

/// Eintrag der ausgelieferten App; andere Kennungen (Prüfprogramme) bekommen einen eigenen.
const TARGET: &str = "SakuraVinyl/spotify";
const APP_ID: &str = "app.sakuravinyl.desktop";
const PORT: u16 = 43897;
const SCOPES: &str = "user-read-playback-state user-modify-playback-state user-read-currently-playing";
/// Refresh-Tokens gelten laut Spotify fest 180 Tage ab Anmeldung.
const REFRESH_LIFETIME_DAYS: u64 = 180;

#[derive(Clone, Serialize, Deserialize)]
struct Stored {
    client_id: String,
    refresh_token: String,
    authorized_at: u64,
}

struct Access {
    token: String,
    expires: Instant,
}

#[derive(Default)]
struct Session {
    stored: Option<Stored>,
    access: Option<Access>,
    blocked_until: Option<Instant>,
}

pub struct Spotify {
    http: Client,
    accounts: String,
    api: String,
    target: String,
    session: Mutex<Session>,
    cancel: Arc<Notify>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    connected: bool,
    client_id: Option<String>,
    expires_at: Option<u64>,
    redirect_uri: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    Play,
    Pause,
    Next,
    Previous,
    Seek { ms: u64 },
    Volume { percent: u8 },
    Shuffle { on: bool },
    Repeat { mode: String },
    Transfer { device_id: String },
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn random_token() -> Result<String> {
    let mut b = [0u8; 48];
    getrandom::fill(&mut b).map_err(|e| AppError::coded("random", e.to_string()))?;
    Ok(URL_SAFE_NO_PAD.encode(b)) // 64 Zeichen, innerhalb der PKCE-Grenzen 43..128
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn valid_client_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Wertet eine Callback-Anfrage aus. `None`: fremde Anfrage (z. B. favicon), weiter warten.
fn parse_callback(request_line: &str, state: &str) -> Option<Result<String>> {
    let target = request_line.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
    if url.path() != "/callback" {
        return None;
    }
    let get = |k: &str| url.query_pairs().find(|(q, _)| q == k).map(|(_, v)| v.into_owned());
    if get("state").as_deref() != Some(state) {
        return None; // falscher state: nicht von uns ausgelöst
    }
    Some(match (get("code"), get("error")) {
        (Some(code), None) => Ok(code),
        (_, Some(e)) if e == "access_denied" => Err(AppError::coded("denied", "Zugriff wurde abgelehnt")),
        (_, e) => Err(AppError::coded("auth", e.unwrap_or_else(|| "Kein Code erhalten".into()))),
    })
}

async fn answer(mut s: TcpStream, status: &str, title: &str, text: &str) {
    let body = format!(
        "<!doctype html><meta charset=utf-8><title>Sakura Vinyl</title><body style=\"font:16px Arial;background:#1a1512;color:#eadfd2;display:grid;place-items:center;height:96vh\"><main style=text-align:center><h1 style=\"font-weight:400\">{title}</h1><p>{text}</p></main>"
    );
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = s.write_all(head.as_bytes()).await;
    let _ = s.write_all(body.as_bytes()).await;
    let _ = s.shutdown().await;
}

async fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String> {
    loop {
        let (mut stream, peer) = listener.accept().await?;
        if !peer.ip().is_loopback() {
            continue;
        }
        let mut buf = Vec::with_capacity(2048);
        let mut chunk = [0u8; 1024];
        while buf.len() < 16 * 1024 && !buf.windows(2).any(|w| w == b"\r\n") {
            match timeout(Duration::from_secs(3), stream.read(&mut chunk)).await {
                Ok(Ok(n)) if n > 0 => buf.extend_from_slice(&chunk[..n]),
                _ => break,
            }
        }
        let text = String::from_utf8_lossy(&buf);
        match parse_callback(text.lines().next().unwrap_or(""), state) {
            None => answer(stream, "404 Not Found", "Nicht gefunden", "").await,
            Some(Ok(code)) => {
                answer(stream, "200 OK", "Verbunden", "Du kannst dieses Fenster schliessen. / You can close this window.").await;
                return Ok(code);
            }
            Some(Err(e)) => {
                answer(stream, "200 OK", "Nicht verbunden", "Die Anmeldung wurde abgebrochen. / Sign-in was cancelled.").await;
                return Err(e);
            }
        }
    }
}

fn target_for(app_id: &str) -> String {
    if app_id == APP_ID {
        TARGET.into()
    } else {
        format!("SakuraVinyl/{app_id}/spotify")
    }
}

impl Spotify {
    pub fn new(app_id: &str) -> Self {
        let target = target_for(app_id);
        let mut s = Self::with("https://accounts.spotify.com", "https://api.spotify.com/v1", &target);
        let stored = credentials::load(&target).ok().flatten().and_then(|t| serde_json::from_str(&t).ok());
        s.session = Mutex::new(Session { stored, ..Default::default() });
        s
    }

    fn with(accounts: &str, api: &str, target: &str) -> Self {
        Self {
            http: Client::builder().timeout(Duration::from_secs(12)).build().unwrap_or_default(),
            accounts: accounts.into(),
            api: api.into(),
            target: target.into(),
            session: Mutex::default(),
            cancel: Arc::new(Notify::new()),
        }
    }

    fn persist(&self, s: &Stored) -> Result<()> {
        credentials::store(&self.target, &serde_json::to_string(s)?)
    }

    async fn token_request(&self, form: &[(&str, &str)]) -> Result<Value> {
        let r = self.http.post(format!("{}/api/token", self.accounts)).form(form).send().await?;
        let status = r.status();
        let body: Value = r.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            return Ok(body);
        }
        Err(match body["error"].as_str() {
            Some("invalid_grant") => AppError::coded("reauth", "Die Spotify-Anmeldung ist abgelaufen"),
            Some("invalid_client") => AppError::coded("client_id", "Spotify kennt diese Client-ID nicht"),
            _ => AppError::coded("token", format!("Spotify-Anmeldung: HTTP {}", status.as_u16())),
        })
    }

    fn apply(s: &mut Session, body: &Value) -> Result<String> {
        let token = body["access_token"].as_str().ok_or_else(|| AppError::coded("token", "Antwort ohne Zugriffstoken"))?;
        let secs = body["expires_in"].as_u64().unwrap_or(3600);
        s.access = Some(Access { token: token.into(), expires: Instant::now() + Duration::from_secs(secs.saturating_sub(60)) });
        Ok(token.into())
    }

    async fn exchange(&self, client_id: &str, code: &str, redirect: &str, verifier: &str) -> Result<()> {
        let body = self
            .token_request(&[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", redirect),
                ("client_id", client_id),
                ("code_verifier", verifier),
            ])
            .await?;
        let refresh = body["refresh_token"].as_str().ok_or_else(|| AppError::coded("token", "Antwort ohne Refresh-Token"))?;
        let stored = Stored { client_id: client_id.into(), refresh_token: refresh.into(), authorized_at: now() };
        self.persist(&stored)?;
        let mut s = self.session.lock().await;
        Self::apply(&mut s, &body)?;
        s.stored = Some(stored);
        s.blocked_until = None;
        Ok(())
    }

    /// Liefert ein gültiges Zugriffstoken. Die Sperre verhindert parallele Erneuerungen,
    /// denn ein rotiertes Refresh-Token darf nur einmal verwendet werden.
    async fn token(&self) -> Result<String> {
        let mut s = self.session.lock().await;
        if let Some(a) = s.access.as_ref().filter(|a| a.expires > Instant::now()) {
            return Ok(a.token.clone());
        }
        let mut stored = s.stored.clone().ok_or_else(|| AppError::coded("disconnected", "Nicht mit Spotify verbunden"))?;
        let res = self
            .token_request(&[
                ("grant_type", "refresh_token"),
                ("refresh_token", &stored.refresh_token),
                ("client_id", &stored.client_id),
            ])
            .await;
        match res {
            Ok(body) => {
                if let Some(r) = body["refresh_token"].as_str() {
                    stored.refresh_token = r.into();
                    self.persist(&stored)?;
                    s.stored = Some(stored);
                }
                Self::apply(&mut s, &body)
            }
            Err(e) => {
                if e.code() == "reauth" {
                    *s = Session::default();
                    let _ = credentials::delete(&self.target);
                }
                Err(e) // bei Netzwerkfehlern bleiben die Zugangsdaten erhalten
            }
        }
    }

    async fn call(&self, method: Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> Result<Option<Value>> {
        for attempt in 0..2 {
            if let Some(t) = self.session.lock().await.blocked_until.filter(|t| *t > Instant::now()) {
                let wait = (t - Instant::now()).as_secs() + 1;
                return Err(AppError::coded("rate_limited", wait.to_string()));
            }
            let token = self.token().await?;
            let mut req = self.http.request(method.clone(), format!("{}{path}", self.api)).bearer_auth(token).query(query);
            req = match &body {
                Some(b) => req.json(b),
                None if method != Method::GET => req.header("Content-Length", "0"),
                None => req,
            };
            let r = req.send().await?;
            let status = r.status();
            if status == StatusCode::UNAUTHORIZED && attempt == 0 {
                self.session.lock().await.access = None;
                continue;
            }
            if status == StatusCode::NO_CONTENT || status == StatusCode::ACCEPTED {
                return Ok(None);
            }
            let retry = r.headers().get(RETRY_AFTER).and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
            let text = r.text().await?;
            let json: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            if status.is_success() {
                return Ok((!json.is_null()).then_some(json));
            }
            let reason = json["error"]["reason"].as_str().or_else(|| json["reason"].as_str()).unwrap_or("");
            return Err(match status {
                StatusCode::TOO_MANY_REQUESTS => {
                    let quota = reason == "QUOTA_EXCEEDED";
                    let wait = retry.unwrap_or(if quota { 3600 } else { 30 }).clamp(1, 86_400);
                    self.session.lock().await.blocked_until = Some(Instant::now() + Duration::from_secs(wait));
                    AppError::coded(if quota { "quota" } else { "rate_limited" }, wait.to_string())
                }
                StatusCode::FORBIDDEN if reason == "PREMIUM_REQUIRED" => AppError::coded("premium", "Spotify Premium erforderlich"),
                StatusCode::FORBIDDEN => AppError::coded("forbidden", json["error"]["message"].as_str().unwrap_or("Nicht erlaubt")),
                StatusCode::NOT_FOUND => AppError::coded("no_device", "Kein aktives Spotify-Gerät"),
                s => AppError::coded("api", format!("Spotify: HTTP {}", s.as_u16())),
            });
        }
        Err(AppError::coded("reauth", "Spotify hat die Anmeldung abgelehnt"))
    }

    async fn command(&self, c: Command) -> Result<()> {
        let q = |k: &'static str, v: String| vec![(k, v)];
        let (m, path, query, body) = match c {
            Command::Play => (Method::PUT, "/me/player/play", vec![], None),
            Command::Pause => (Method::PUT, "/me/player/pause", vec![], None),
            Command::Next => (Method::POST, "/me/player/next", vec![], None),
            Command::Previous => (Method::POST, "/me/player/previous", vec![], None),
            Command::Seek { ms } => (Method::PUT, "/me/player/seek", q("position_ms", ms.to_string()), None),
            Command::Volume { percent } => (Method::PUT, "/me/player/volume", q("volume_percent", percent.min(100).to_string()), None),
            Command::Shuffle { on } => (Method::PUT, "/me/player/shuffle", q("state", on.to_string()), None),
            Command::Repeat { mode } if matches!(mode.as_str(), "off" | "track" | "context") => {
                (Method::PUT, "/me/player/repeat", q("state", mode), None)
            }
            Command::Repeat { .. } => return Err(AppError::coded("argument", "Unbekannter Wiederholmodus")),
            Command::Transfer { device_id } => (Method::PUT, "/me/player", vec![], Some(json!({ "device_ids": [device_id] }))),
        };
        self.call(m, path, &query, body).await.map(|_| ())
    }
}

/// Reduziert die API-Antwort auf die Felder, die die Oberfläche anzeigt.
pub fn simplify_item(t: &Value) -> Value {
    let images = if t["album"]["images"].is_array() { &t["album"]["images"] } else { &t["images"] };
    json!({
        "id": t["id"], "uri": t["uri"], "title": t["name"], "url": t["external_urls"]["spotify"],
        "durationMs": t["duration_ms"], "kind": t["type"],
        "artists": t["artists"].as_array().map(|a| a.iter()
            .map(|x| json!({ "name": x["name"], "url": x["external_urls"]["spotify"] })).collect::<Vec<_>>()).unwrap_or_default(),
        "album": t["album"]["name"].as_str().or_else(|| t["show"]["name"].as_str()),
        "albumUrl": t["album"]["external_urls"]["spotify"],
        "image": images.as_array().and_then(|a| a.first()).map(|i| i["url"].clone()),
    })
}

pub fn simplify_player(p: &Value) -> Value {
    json!({
        "isPlaying": p["is_playing"], "progressMs": p["progress_ms"], "shuffle": p["shuffle_state"], "repeat": p["repeat_state"],
        "device": p["device"].is_object().then(|| simplify_device(&p["device"])),
        "disallows": p["actions"]["disallows"],
        "item": p["item"].is_object().then(|| simplify_item(&p["item"])),
    })
}

fn simplify_device(d: &Value) -> Value {
    json!({ "id": d["id"], "name": d["name"], "type": d["type"], "active": d["is_active"],
            "restricted": d["is_restricted"], "volume": d["volume_percent"], "supportsVolume": d["supports_volume"] })
}

#[tauri::command]
pub async fn spotify_status(sp: State<'_, Spotify>) -> Result<Status> {
    let s = sp.session.lock().await;
    Ok(Status {
        connected: s.stored.is_some(),
        client_id: s.stored.as_ref().map(|s| s.client_id.clone()),
        expires_at: s.stored.as_ref().map(|s| s.authorized_at + REFRESH_LIFETIME_DAYS * 86_400),
        redirect_uri: format!("http://127.0.0.1:{PORT}/callback"),
    })
}

#[tauri::command]
pub async fn spotify_connect(app: AppHandle, sp: State<'_, Spotify>, client_id: String) -> Result<()> {
    let client_id = client_id.trim().to_lowercase();
    if !valid_client_id(&client_id) {
        return Err(AppError::coded("client_id", "Die Client-ID besteht aus 32 Zeichen (0-9, a-f)"));
    }
    sp.cancel.notify_waiters(); // eine ältere, noch offene Anmeldung beenden
    // Bei PKCE akzeptiert Spotify jeden Port auf 127.0.0.1, solange der Pfad registriert ist.
    let listener = match TcpListener::bind(("127.0.0.1", PORT)).await {
        Ok(l) => l,
        // Spotify akzeptiert nur die im Dashboard eingetragene Adresse, ein anderer Port hilft nicht
        Err(e) => return Err(AppError::coded("port", e.to_string())),
    };
    let redirect = format!("http://127.0.0.1:{}/callback", listener.local_addr()?.port());
    let (verifier, state) = (random_token()?, random_token()?);
    let mut url = Url::parse(&format!("{}/authorize", sp.accounts)).map_err(|e| AppError::coded("auth", e.to_string()))?;
    url.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &redirect)
        .append_pair("scope", SCOPES)
        .append_pair("state", &state)
        .append_pair("code_challenge_method", "S256")
        .append_pair("code_challenge", &challenge(&verifier));
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| AppError::coded("browser", e.to_string()))?;
    let code = tokio::select! {
        r = timeout(Duration::from_secs(300), wait_for_code(&listener, &state)) =>
            r.map_err(|_| AppError::coded("timeout", "Keine Rückmeldung vom Browser"))??,
        () = sp.cancel.notified() => return Err(AppError::coded("cancelled", "Anmeldung abgebrochen")),
    };
    sp.exchange(&client_id, &code, &redirect, &verifier).await
}

#[tauri::command]
pub fn spotify_cancel(sp: State<'_, Spotify>) {
    sp.cancel.notify_waiters();
}

/// Trennt die Verbindung und löscht sofort alle gespeicherten Zugangsdaten.
#[tauri::command]
pub async fn spotify_disconnect(sp: State<'_, Spotify>) -> Result<()> {
    *sp.session.lock().await = Session::default();
    credentials::delete(&sp.target)
}

#[tauri::command]
pub async fn spotify_player(sp: State<'_, Spotify>) -> Result<Option<Value>> {
    let q = [("additional_types", "track,episode".to_string())];
    Ok(sp.call(Method::GET, "/me/player", &q, None).await?.map(|v| simplify_player(&v)))
}

#[tauri::command]
pub async fn spotify_queue(sp: State<'_, Spotify>) -> Result<Vec<Value>> {
    let v = sp.call(Method::GET, "/me/player/queue", &[], None).await?.unwrap_or(Value::Null);
    Ok(v["queue"].as_array().map(|a| a.iter().map(simplify_item).collect()).unwrap_or_default())
}

#[tauri::command]
pub async fn spotify_devices(sp: State<'_, Spotify>) -> Result<Vec<Value>> {
    let v = sp.call(Method::GET, "/me/player/devices", &[], None).await?.unwrap_or(Value::Null);
    Ok(v["devices"].as_array().map(|a| a.iter().map(simplify_device).collect()).unwrap_or_default())
}

#[tauri::command]
pub async fn spotify_command(sp: State<'_, Spotify>, command: Command) -> Result<()> {
    sp.command(command).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    #[test]
    fn pkce_matches_rfc7636_example() {
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let v = random_token().unwrap();
        assert!((43..=128).contains(&v.len()));
        assert_ne!(v, random_token().unwrap());
    }

    #[test]
    fn callback_requires_matching_state() {
        assert_eq!(parse_callback("GET /callback?code=abc&state=s HTTP/1.1", "s").unwrap().unwrap(), "abc");
        assert!(parse_callback("GET /callback?code=abc&state=x HTTP/1.1", "s").is_none());
        assert!(parse_callback("GET /callback?code=abc HTTP/1.1", "s").is_none());
        assert!(parse_callback("GET /favicon.ico HTTP/1.1", "s").is_none());
        assert!(parse_callback("POST /callback?code=abc&state=s HTTP/1.1", "s").is_none());
        assert_eq!(parse_callback("GET /callback?error=access_denied&state=s HTTP/1.1", "s").unwrap().unwrap_err().code(), "denied");
    }

    #[test]
    fn client_id_format() {
        assert!(valid_client_id("0123456789abcdef0123456789abcdef"));
        assert!(!valid_client_id("kurz"));
        assert!(!valid_client_id("0123456789abcdef0123456789abcdeg"));
    }

    type Log = Arc<Mutex<Vec<String>>>;

    /// Kleiner HTTP-Server mit vorbereiteten Antworten: (Status, Zusatzkopf, Rumpf).
    async fn mock(replies: Vec<(&'static str, &'static str, &'static str)>) -> (String, Log) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let log: Log = Arc::default();
        let (seen, mut q) = (log.clone(), VecDeque::from(replies));
        tokio::spawn(async move {
            while let Some((status, extra, body)) = q.pop_front() {
                let (mut s, _) = l.accept().await.unwrap();
                let (mut buf, mut chunk) = (Vec::new(), [0u8; 4096]);
                loop {
                    let n = s.read(&mut chunk).await.unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                    let t = String::from_utf8_lossy(&buf).into_owned();
                    if let Some((head, rest)) = t.split_once("\r\n\r\n") {
                        let len = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").and_then(|v| v.parse::<usize>().ok()));
                        if rest.len() >= len.unwrap_or(0) || n == 0 {
                            seen.lock().await.push(t.clone());
                            break;
                        }
                    }
                }
                let r = format!("HTTP/1.1 {status}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                s.write_all(r.as_bytes()).await.unwrap();
            }
        });
        (base, log)
    }

    async fn connected(base: &str, name: &str) -> Spotify {
        let sp = Spotify::with(base, base, &format!("SakuraVinyl/test-{name}-{}", std::process::id()));
        sp.session.lock().await.stored = Some(Stored { client_id: "c".repeat(32), refresh_token: "alt".into(), authorized_at: 1 });
        sp
    }

    #[test]
    fn other_builds_never_see_the_real_login() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(target_for(conf["identifier"].as_str().unwrap()), "SakuraVinyl/spotify");
        assert_eq!(target_for("app.sakuravinyl.test"), "SakuraVinyl/app.sakuravinyl.test/spotify");
    }

    #[tokio::test]
    async fn refreshes_rotates_and_stores_token() {
        let (base, log) = mock(vec![
            ("200 OK", "", r#"{"access_token":"A1","expires_in":3600,"refresh_token":"neu"}"#),
            ("200 OK", "", r#"{"is_playing":true,"progress_ms":5,"item":{"name":"Lied","album":{"name":"Album","images":[{"url":"u"}]}}}"#),
            ("204 No Content", "", ""),
        ])
        .await;
        let sp = connected(&base, "rotate").await;
        let v = sp.call(Method::GET, "/me/player", &[], None).await.unwrap().unwrap();
        assert_eq!(simplify_player(&v)["item"]["image"], "u");
        sp.command(Command::Volume { percent: 200 }).await.unwrap();
        let saved: Stored = serde_json::from_str(&credentials::load(&sp.target).unwrap().unwrap()).unwrap();
        credentials::delete(&sp.target).unwrap();
        assert_eq!(saved.refresh_token, "neu");
        let log = log.lock().await;
        assert!(log[0].contains("grant_type=refresh_token") && log[0].contains("refresh_token=alt"));
        assert!(!log[0].to_lowercase().contains("client_secret"));
        assert!(log[1].to_lowercase().contains("authorization: bearer a1"));
        assert!(log[2].starts_with("PUT /me/player/volume?volume_percent=100 "));
    }

    #[tokio::test]
    async fn expired_login_clears_credentials_but_server_error_keeps_them() {
        let (base, _) = mock(vec![("503 Service Unavailable", "", ""), ("400 Bad Request", "", r#"{"error":"invalid_grant"}"#)]).await;
        let sp = connected(&base, "expired").await;
        assert_eq!(sp.token().await.unwrap_err().code(), "token");
        assert!(sp.session.lock().await.stored.is_some());
        assert_eq!(sp.token().await.unwrap_err().code(), "reauth");
        assert!(sp.session.lock().await.stored.is_none());
    }

    #[tokio::test]
    async fn rate_limit_blocks_further_requests() {
        let (base, log) = mock(vec![
            ("200 OK", "", r#"{"access_token":"A","expires_in":3600}"#),
            ("429 Too Many Requests", "Retry-After: 17\r\n", "{}"),
        ])
        .await;
        let sp = connected(&base, "limit").await;
        let e = sp.call(Method::GET, "/me/player", &[], None).await.unwrap_err();
        assert_eq!((e.code(), e.to_string().as_str()), ("rate_limited", "17"));
        assert_eq!(sp.command(Command::Next).await.unwrap_err().code(), "rate_limited");
        assert_eq!(log.lock().await.len(), 2, "während der Sperre darf nichts gesendet werden");
    }

    #[tokio::test]
    async fn quota_and_missing_device_are_distinguished() {
        let (base, _) = mock(vec![
            ("200 OK", "", r#"{"access_token":"A","expires_in":3600}"#),
            ("404 Not Found", "", r#"{"error":{"status":404,"reason":"NO_ACTIVE_DEVICE"}}"#),
            ("429 Too Many Requests", "", r#"{"error":{"reason":"QUOTA_EXCEEDED"}}"#),
        ])
        .await;
        let sp = connected(&base, "quota").await;
        assert_eq!(sp.command(Command::Play).await.unwrap_err().code(), "no_device");
        assert_eq!(sp.command(Command::Play).await.unwrap_err().code(), "quota");
    }

    #[tokio::test]
    async fn full_pkce_exchange_over_loopback() {
        let (base, log) = mock(vec![("200 OK", "", r#"{"access_token":"A","expires_in":3600,"refresh_token":"R"}"#)]).await;
        let sp = Spotify::with(&base, &base, &format!("SakuraVinyl/test-pkce-{}", std::process::id()));
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let browser = tokio::spawn(async move {
            for path in ["/favicon.ico", "/callback?code=falsch&state=fremd", "/callback?code=C0DE&state=ok"] {
                let mut s = TcpStream::connect(addr).await.unwrap();
                s.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).await.unwrap();
                let mut out = String::new();
                s.read_to_string(&mut out).await.unwrap();
                assert_eq!(out.starts_with("HTTP/1.1 200"), path.contains("C0DE"));
            }
        });
        let code = wait_for_code(&l, "ok").await.unwrap();
        browser.await.unwrap();
        sp.exchange(&"a".repeat(32), &code, "http://127.0.0.1:1/callback", "verifier").await.unwrap();
        credentials::delete(&sp.target).unwrap();
        assert_eq!(sp.token().await.unwrap(), "A");
        let log = log.lock().await;
        assert!(log[0].contains("code=C0DE") && log[0].contains("code_verifier=verifier"));
    }
}
