# Spotify in Sakura Vinyl

Stand der ausgewerteten Spotify-Dokumente: 28. Dezember 2026. Massgeblich ist immer die aktuelle Fassung auf
[developer.spotify.com](https://developer.spotify.com/).

## Was der Spotify-Modus macht

Spotify spielt die Musik selbst, in der Spotify-App oder auf einem anderen Connect-Gerät. Sakura Vinyl zeigt Titel, Interpret,
Album, Cover, Fortschritt und Warteschlange an und dient als Fernbedienung: Wiedergabe, Pause, vor, zurück, Spulen, Lautstärke,
Zufallswiedergabe, Wiederholen und Gerätewahl.

## Einrichten

Du brauchst **Spotify Premium** und eine eigene, kostenlose Client-ID. Eine gemeinsame ID kann das Projekt nicht mitliefern:
Spotify beschränkt Apps im Entwicklungsmodus auf den Besitzer und bis zu fünf eingetragene Personen.

1. Öffne das [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) und wähle «Create app».
2. Name und Beschreibung sind frei wählbar. Der Name darf nicht mit «Spot» beginnen.
3. Trage als Redirect URI genau `http://127.0.0.1:43897/callback` ein. Das ist keine Webseite: Die Adresse ist nur das Rücksprungziel
   und antwortet nur während der Anmeldung. Im Browser geöffnet zeigt sie deshalb nichts an.
4. Wähle bei den APIs «Web API» und speichere.
5. Kopiere die Client-ID. Das Client-Secret wird **nicht** gebraucht.
6. Öffne in Sakura Vinyl **Musik › Spotify**, füge die Client-ID ein, klicke auf **Verbinden** und bestätige im Browser.

Sollen weitere Personen deine Client-ID benutzen, trägst du sie im Dashboard unter «User Management» ein.

## Warum Spotify-Titel keinen Plattenwechsel auslösen

Die [Spotify Developer Policy](https://developer.spotify.com/policy) (Abschnitt III) verbietet, Aufnahmen mit visuellen Medien zu
synchronisieren. Ausnahmen für Animationen nennt sie nicht. Ein Plattenwechsel, der bei jedem Spotify-Titel automatisch abläuft, fällt nach unserer
Auslegung darunter. Deshalb gilt:

| Regel von Spotify | Umsetzung |
| --- | --- |
| Keine Synchronisation mit Bildmaterial | Titelwechsel, Pause und Fortschritt lösen im Spotify-Modus nichts in der 3D-Szene aus. Die Platte dreht sich rein dekorativ (abschaltbar). Gewechselt wird auf Knopfdruck oder nach der Uhr (Standard: alle 20 Minuten), immer mit neutraler Hülle. |
| Cover nicht beschneiden, überlagern, animieren oder verzerren | Das Cover liegt als normales, unverändertes Bild vor dem Ständer. Es wird nie als 3D-Textur verwendet, und die Ecken sind höchstens 4 oder 8 Pixel gerundet. |
| Herkunft nennen und zurückverlinken | Das Spotify-Logo steht bei jeder Titelanzeige. Titel, Album und Cover führen zu Spotify. |
| Kein Herunterladen, kein Speichern von Inhalten | Titelangaben und Cover werden nur angezeigt und nicht gespeichert. |
| Trennen muss einfach sein | **Verbindung trennen** löscht Anmeldung und Spotify-Daten sofort. |
| Keine kommerzielle Streaming-Integration | Sakura Vinyl ist kostenlos, ohne Werbung und ohne Verkauf. |

Den Knopf findest du in der Steuerleiste (Schallplatte mit Pfeil) und unter **Musik › Spotify**. Dort stellst du auch ein, wie oft die Platte von selbst
wechselt: alle 10, 20 oder 40 Minuten oder gar nicht. Der Zeitgeber kennt weder Titel noch Wiedergabe.

Den Plattenwechsel bei jedem Titel, mit dem passenden Cover, gibt es bei der eigenen Musik und im Demo-Modus.

Die Mediensteuerung des Systems (Windows, unter Linux MPRIS2) wäre technisch ein Umweg um diese Regeln. Sie arbeitet deshalb mit einer Positivliste lokaler Player.
Spotify, andere Streamingdienste und Browser werden dort ignoriert (`src-tauri/src/windows/media.rs` und `src-tauri/src/linux/media.rs`).

## Technik und Sicherheit

- OAuth 2.0 **Authorization Code mit PKCE** (S256), Zufallswert `state`, kein Client-Secret.
- Der Rückruf geht an `127.0.0.1:43897`. Der Port ist nur während der Anmeldung offen.
- Berechtigungen: `user-read-playback-state`, `user-modify-playback-state`, `user-read-currently-playing`. Mehr wird nicht angefragt.
- Tokens liegen im Windows-Anmeldeinformationsspeicher (Eintrag `SakuraVinyl/spotify`), von Windows für dein Konto verschlüsselt.
  Unter Linux liegen sie im Schlüsselbund (Secret Service: KWallet oder GNOME-Schlüsselbund).
  Sie gelangen nie in die Oberfläche, in Dateien oder Protokolle.
- Die Anmeldung wird automatisch erneuert. Nach spätestens 180 Tagen verlangt Spotify eine neue Bestätigung.
- Abgefragt wird höchstens alle fünf Sekunden, dazu kurz nach dem Titelende und nach eigenen Befehlen. In Pause sind es zehn, im Hintergrund
  dreissig Sekunden. Bei «429 Too Many Requests» wartet die App die von Spotify genannte Zeit ab.
- Es werden ausschliesslich dokumentierte Endpunkte unter `api.spotify.com/v1/me/player` verwendet.

## Was geprüft ist und was nicht

Anmeldung, Erneuerung, Abmeldung, Wartezeiten und Fehlerfälle laufen als automatische Tests gegen einen nachgebauten Server
(`src-tauri/src/spotify.rs`). Mit einem echten Premium-Konto laufen Anmeldung, Anzeige, Pause, Weiter und Lautstärke im Alltag
(Rückmeldung aus der Benutzung, unter Windows). Unter Linux ist der Spotify-Modus noch nicht geprüft. **Noch nicht mit einem echten Konto geprüft** sind die Erneuerung über längere Zeit und die Fehlerfälle.

Spotify ist eine Marke der Spotify AB. Dieses Projekt steht in keiner Verbindung zu Spotify.
