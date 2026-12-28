# Sakura Vinyl

Ein ruhiges Fenster nach Kyoto für deinen zweiten Monitor. Du sitzt an einem Holztisch, draussen liegt ein Tempelgarten im Blütenregen, vor dir
dreht sich ein japanischer Plattenspieler. Bei jedem neuen Titel wechselt er die Schallplatte von selbst.

![Frühling am Morgen](docs/bilder/fruehling.jpg)

| Sommer, Abend | Herbst, Nachmittag | Winter, Schneefall bei Nacht |
| --- | --- | --- |
| ![Sommer](docs/bilder/sommer.jpg) | ![Herbst](docs/bilder/herbst.jpg) | ![Winter](docs/bilder/winter.jpg) |

Sakura Vinyl ist eine Windows-App. Sie läuft vollständig auf deinem Computer: kein Konto, keine Werbung, keine Telemetrie, keine Cloud.

**[Installer herunterladen](https://github.com/Ardosssss/sakura-vinyl/releases/latest)** (Windows 10 und 11, kostenlos) ·
**[Im Browser ausprobieren](https://ardosssss.github.io/sakura-vinyl/)** (Demo-Modus, lädt rund 50 MB, am besten an einem Computer mit Chrome oder Edge)

**[Installieren und bedienen](docs/INSTALLATION.md)** · [Spotify einrichten](docs/SPOTIFY.md) · [Architektur](docs/ARCHITEKTUR.md) ·
[Szene neu rendern](docs/ASSETS.md) · [English](#english)

## Was die App kann

- **Landschaft:** Tempel, Pagode, Kirschbäume, Teich mit Brücke, Bambus und Berge. Vier Jahreszeiten, vier Tageszeiten (auf Wunsch nach deiner
  Uhr) und sechs Wetterlagen vom Sonnenschein bis zum Schneefall, mit Regentropfen auf der Scheibe.
- **Leben:** Blüten fallen und treiben im Wind, Äste schwanken, der Teich kräuselt sich, Wolken ziehen, ab und zu fliegt ein Vogel vorbei. Im Sommer leuchten
  nachts Glühwürmchen. Jeder Effekt lässt sich einzeln abschalten.
- **Plattenspieler:** vollständig als 3D-Modell, mit 33⅓ Umdrehungen, An- und Auslauf und einem Tonarm, der dem Titel folgt.
- **Plattenwechsel:** Tonarm hebt ab, Platte gleitet in ihre Hülle, neue Hülle kommt vom Stapel, neue Platte wird aufgelegt. Das dauert 5,4 Sekunden, im
  Schnellmodus 1,8. Die Musik wartet nie darauf, und wer mehrmals schnell weiterschaltet, landet immer beim zuletzt gewählten Titel.
- **Musik:** drei getrennte Betriebsarten, siehe unten.
- **Ruhe:** Die Bedienung erscheint erst, wenn du die Maus bewegst, und verschwindet nach drei Sekunden.
- **Windows:** rahmenloses Vollbild auf einem Monitor deiner Wahl, animierter Desktop-Hintergrund, Symbol im Infobereich, Autostart auf Wunsch.
- **Sprachen:** Deutsch und Englisch.

### Drei Betriebsarten

| Betriebsart | Woher kommt die Musik? | Plattenwechsel |
| --- | --- | --- |
| **Demo** | Sechs eigene Alben, die die App selbst erzeugt. Ohne Anmeldung, ohne Internet. | automatisch, mit Cover |
| **Eigene Musik** | Deine Musikordner, oder ein lokaler Player über die Windows-Mediensteuerung. | automatisch, mit Cover |
| **Spotify** | Spotify spielt selbst, die App zeigt an und steuert fern. Braucht Premium und eine eigene Client-ID. | auf Knopfdruck oder nach der Uhr, mit neutraler Hülle |

Warum Spotify eine Ausnahme ist: Die Nutzungsregeln für Entwickler verbieten es, Musik mit Bildmaterial zu synchronisieren, und Cover dürfen weder verzerrt
noch animiert werden. Sakura Vinyl hält sich daran. Das Cover steht deshalb unverändert als Bild vor dem Ständer. Einzelheiten in
[docs/SPOTIFY.md](docs/SPOTIFY.md).

## Selbst bauen

Gebraucht wird Windows 10 oder 11, 64 Bit. Du hast zwei Wege.

**A. Alles portabel im Projektordner** (ohne Administratorrechte, ohne Änderungen am System). Das Skript lädt Node.js, Rust, einen C-Compiler, Git und
KTX-Software nach `.toolchain/` und prüft jede Datei gegen die Prüfsumme des Herstellers:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-toolchain.ps1
. .\scripts\env.ps1        # in jeder neuen PowerShell einmal
```

**B. Eigene Installation:** Node.js ab Version 26, Rust ab Version 1.97 und die «Microsoft C++ Build Tools».

Danach:

```powershell
npm ci
npm run app:dev            # Entwicklungsversion mit Live-Aktualisierung
npm run app:build          # Installer unter src-tauri\target\release\bundle\nsis\
```

Umgebungsvariablen und geheime Schlüssel sind nicht nötig. Blender brauchst du nur, wenn du die Szene ändern willst
([docs/ASSETS.md](docs/ASSETS.md)).

### Prüfen

| Befehl | Prüft |
| --- | --- |
| `npm test` | Plattenwechsel (auch tausend zufällige Tastenfolgen), Wiedergabe, Umgebung, Einstellungen, Übersetzungen |
| `cargo test` in `src-tauri` | Spotify-Anmeldung gegen einen nachgebauten Server, Bibliothek, Einstellungen, Fenster |
| `npm run lint`, `npm run typecheck` | Stil und Typen |
| `npm run test:ui` | Bedienung im Browser. Braucht `npm run dev` in einem zweiten Fenster und Microsoft Edge |
| `npm run measure` | Last der gebauten App je Grafikstufe |
| `npm run test:app` | Die gebaute App: Vollbild, Desktop-Hintergrund, Infobereich, Autostart, Neustart |

## Aufbau

```
src/            Oberfläche und Szene (React, TypeScript, Three.js, GSAP, GLSL)
  scene/          Landschaft, Raum, Nachbearbeitung, Leistungsregelung
  changer/        Plattenwechsel: Zustandsmaschine, Choreografie, Ausführung
  playback/       Demo, eigene Musik, Spotify. Kennt die Szene nicht
  ui/             Steuerleiste und Bereiche
src-tauri/      Windows-Teil (Rust, Tauri 2): Fenster, Dateien, Anmeldung, Mediensteuerung
blender/        Skripte, die Garten, Tempel und Gegenstände erzeugen
public/         Fertige Bilder und Modelle
scripts/        Werkzeuge zum Rendern, Kodieren und Prüfen
tests/          Automatische Prüfungen
docs/           Anleitungen
```

Der wichtigste Kniff: Die Landschaft ist in Blender gerendert, aber nicht als fertiges Bild, sondern zerlegt in einzelne Lichtquellen und Entfernungen. Die App
beleuchtet sie live neu. So sieht der Garten fotorealistisch aus und kostet trotzdem nur wenige Millisekunden Grafikzeit pro Bild. Alles, was sich auf dem Tisch
bewegt, ist echtes 3D.

## Datenschutz

Die App nimmt nur dann Verbindung zum Internet auf, wenn du Spotify verbindest, und dann ausschliesslich mit Spotify. Die Anmeldung liegt verschlüsselt im
Windows-Anmeldeinformationsspeicher. Einstellungen und Bibliothek bleiben auf deinem Computer.

## Was geprüft ist und was nicht

Geprüft am 28. Dezember 2026 auf einem Surface Laptop Studio 2 (Intel Core i7-13700H, Intel Iris Xe, 16 GB, 2400 × 1600, Windows 11):

- Installation und Deinstallation, Start, Vollbild, Desktop-Hintergrund, Infobereich, Autostart, gespeicherte Einstellungen und Fensterlage
- Neuaufbau der Szene nach einem Ausfall des Grafiktreibers, im Browser nachgestellt
- Eigene Musik aus Ordnern mit Sonderzeichen, Demo-Modus, Plattenwechsel samt schnellem Überspringen
- Drei Bildschirme gleichzeitig (3440 × 1440, 2560 × 1440 und 2400 × 1600 bei 150 %): Vollbild und Desktop-Hintergrund auf jedem davon
- Spotify mit einem echten Premium-Konto: Anmeldung, Titel und Cover, Pause, Weiter und Lautstärke (Rückmeldung aus der Benutzung, keine automatische Prüfung)
- Alle Jahreszeiten, Tageszeiten und Wetterlagen sowie die Bildformate 4:3 bis 32:9, im Browser nachgestellt

**Noch nicht geprüft:**

- **Spotify über längere Zeit.** Die Erneuerung der Anmeldung und die Fehlerfälle laufen nur gegen einen nachgebauten Server.
- **Die Windows-Mediensteuerung mit einem echten Player** wie VLC oder foobar2000. Getestet ist nur die Liste der erlaubten Player.
- **Bildschirme im laufenden Betrieb an- und abstecken.** Der Rückfall auf einen vorhandenen Bildschirm ist eingebaut, aber nur als Einheitentest geprüft.
- **Eigene Grafikkarten** von NVIDIA und AMD und damit die Stufen «Hoch» und «Ultra» in ihrer vollen Auflösung.
- **Windows 10** und der **Dauerbetrieb** über mehrere Tage.

Der Installer ist nicht digital signiert, weil ein Zertifikat kostenpflichtig wäre. Windows warnt deshalb beim ersten Start.

### Gemessene Last

Vollbild 2400 × 1600 auf der integrierten Intel Iris Xe im Akkubetrieb, Frühling am Mittag, ohne andere Last (`npm run measure`):

| Stufe | Bilder/s | Gezeichnete Auflösung | Prozessor | Grafik | Arbeitsspeicher | Leistung des Geräts |
| --- | --- | --- | --- | --- | --- | --- |
| Ohne App | | | | | | 11 bis 13 W |
| Minimiert | | | 0,4 % | 0 % | 1,0 GB | nicht einzeln gemessen |
| Eco | 15 | 1679 × 1120 | 2 % | 51 % | 0,9 GB | etwa 12 W |
| Ausgewogen | 30 | 1523 × 1015 | 5 % | 84 % | 0,9 GB | etwa 14 W |
| Hoch | 60 | 1439 × 960 | 8 % | 86 % | 1,1 GB | etwa 23 W |

Die Werte stammen aus einem einzigen Durchgang und schwanken: Ein zweiter ergab für «Ausgewogen» 69 % Grafik und 10 % Prozessor. Die Grafikauslastung wirkt hoch, weil
die Grafikeinheit bei wenig Arbeit ihren Takt stark senkt und dann länger beschäftigt ist. Aussagekräftiger ist die Leistungsaufnahme: «Ausgewogen» braucht
nur wenige Watt mehr als der Desktop. «Hoch» ist für eigene Grafikkarten gedacht und wird auf integrierter Grafik nicht automatisch gewählt.

## Lizenz

Der eigene Code, die eigenen Modelle, Bilder, Cover und Klänge stehen unter der [MIT-Lizenz](LICENSE).

Fremde Bestandteile behalten ihre eigenen Lizenzen und sind in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) einzeln aufgeführt. Die Texturen,
Himmel und einige Pflanzen stammen von [Poly Haven](https://polyhaven.com) (CC0). GSAP ist kostenlos nutzbar, aber keine Open-Source-Software im engeren Sinn.
Logo und Name von Spotify sind Marken der Spotify AB und nicht Teil der MIT-Lizenz. Das Projekt steht in keiner Verbindung zu Spotify.

## English

**[Download the installer](https://github.com/Ardosssss/sakura-vinyl/releases/latest)** · **[Try the demo in your browser](https://ardosssss.github.io/sakura-vinyl/)**

Sakura Vinyl turns a second monitor into a quiet window onto a temple garden in Kyoto, with a fully modelled turntable on the table in front of you that changes
records by itself. It is a Windows app and runs entirely on your machine: no account, no ads, no telemetry, no cloud.

- Four seasons, four times of day (optionally following your clock) and six kinds of weather.
- Three separate music modes: built-in demo albums, your own music folders or local Windows players, and Spotify as a remote control
  (Premium and your own client ID required).
- In Spotify mode the record changes at the press of a button or on a timer, never in step with the track, and Spotify artwork is never placed in the 3D scene, because Spotify's developer policy forbids synchronising
  music with visuals and altering artwork.
- The interface is available in German and English (**Einstellungen › Sprache**).

Build it on Windows 10 or 11 with `scripts\setup-toolchain.ps1` (portable tools, no admin rights), then `. .\scripts\env.ps1`, `npm ci` and
`npm run app:build`. The other documents are in German. Own code and artwork are MIT licensed, third-party parts are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
