# Architektur

## Überblick

```
Wiedergabe (src/playback)          Szene (src/scene)
  demo · local · spotify             Outside   Landschaft, Himmel, Wetter
        │                            Room      Tisch, Plattenspieler, Hüllen, Licht
        ▼                            Post      Bloom, Lichtstrahlen, Tonwerte
  state/player.ts ──► changer/link.ts ──► changer/director.ts ──► Room liest nur Positionen
        │                                       ▲
        ▼                                 changer/machine.ts (Zustände)
  ui/ (React)                             changer/choreography.ts (GSAP-Zeitleiste)
```

Die Wiedergabe kennt weder Szene noch Plattenwechsler. Die einzige Verbindung ist `src/changer/link.ts`: Sie hört auf Titelwechsel und
kann die Musik weder anhalten noch verzögern. Im Spotify-Modus löst sie nichts aus, dort wechselt die Platte nur auf Knopfdruck oder nach der Uhr (siehe [SPOTIFY.md](SPOTIFY.md)).

## Landschaft: vorgerendert, aber neu beleuchtbar

Garten und Tempel entstehen in Blender Cycles. Statt eines fertigen Bildes speichert jede Jahreszeit **getrennte Lichtanteile**:
Himmelslicht, Morgensonne, Mittagssonne, Abendsonne, Mond und Laternen, dazu Entfernung, Windempfindlichkeit und Wasserfläche. Ein Shader mischt
daraus zur Laufzeit jede Tageszeit und jedes Wetter. Übergänge laufen weich, und eine Jahreszeit braucht nur einen Satz Bilder.

- Vordergrundäste liegen als eigene Ebene davor. So gibt es Tiefe, und Blüten fallen auch hinter Ästen.
- Wind verschiebt die Bildpunkte nach der Windkarte, Wasser spiegelt und kräuselt sich nach der Wasserkarte.
- Blüten, Laub, Schnee, Regen, Vögel, Glühwürmchen, Sterne, Wolken und Nebel werden live gezeichnet.
- Das Ergebnis landet in einer Textur mit HDR-Werten. Sie erscheint hinter der Scheibe und beleuchtet und spiegelt sich im Raum: im Lack des Plattenspielers,
  im Chrom und auf der Tischplatte.

## Raum: echtes 3D

Alles Bewegliche ist Geometrie: Teller, Platte, Tonarm, Nadel, Hüllen und Lampe. Die Kamera steht fest und nutzt eine Shift-Projektion wie ein
Architekturobjektiv, damit senkrechte Linien senkrecht bleiben. Weiche Schatten auf dem Tisch sammelt `room/shade.ts` über mehrere Bilder an.
Die Sonne fällt durch die Zweige vor dem Fenster und zeichnet langsam wandernde Lichtflecken auf den Tisch.

Der Bildausschnitt (`layout.ts`) richtet sich nach dem Bildschirm. Die Landschaft ist breit genug für 21:9. Bei 32:9 stehen neben der Glasfläche
Holzgitter, im Hochformat liegt ein Gitterfeld über dem Fenster.

## Plattenwechsel

`machine.ts` ist eine reine Zustandsmaschine ohne Zeitgeber. Zwei Regeln entscheiden:

1. Solange die neue Hülle noch im Stapel steckt, wird bei weiterem Überspringen nur das Ziel ausgetauscht.
2. Danach läuft der Wechsel beschleunigt zu Ende, und genau ein weiterer Wechsel zum zuletzt gewählten Titel folgt.

`choreography.ts` baut daraus die Zeitleiste mit vier Phasen (5,4 Sekunden, im Schnellmodus 1,8). `director.ts` führt sie aus und übernimmt in
Ruhe Teller und Tonarm. Tests prüfen Dauer, Durchdringungen, Sprünge und über tausend zufällige Tastenfolgen mit simulierten Rucklern.

## Leistung

- Eigener Bildtakt: 15, 30 oder 60 Bilder pro Sekunde, unabhängig vom Monitor. Unsichtbar wird gar nicht gezeichnet.
- Die Auflösung richtet sich nach der tatsächlichen Grafikzeit (`Resolution` in `quality.ts`). Bei 30 Bildern pro Sekunde taktet die Grafikeinheit herunter, darum
  sagt die Zeit pro Bild im Normalbetrieb nichts über die Reserven. Ein Stoss von etwa einer Drittelsekunde misst beim Start, nach einer neuen Fenstergrösse und danach
  alle 20 Minuten bei vollem Takt. Die Auflösung wird so gewählt, dass weit unter dem Bildbudget gearbeitet wird und andere Programme Luft behalten. Fallen Bilder aus, sinkt
  sie sofort.
- Geht der Grafikkontext verloren (Treiberneustart, Absturz des Grafikprozesses), schliesst sich der Vorhang und `App.tsx` baut die Szene neu auf. Die Musik läuft weiter.
  Bilder liegen nach dem Hochladen nur noch im Grafikspeicher und werden dabei neu geladen.
- Leuchten, Unschärfe, Lichtstrahlen und Tonwertkurve laufen in einem einzigen Durchgang (`post.ts`).
- Alle Shader werden beim Start parallel übersetzt. Die Zahl der Lichter bleibt immer gleich, weil three.js sonst alle Materialien neu übersetzen würde.
- Texturen sind KTX2 (Basis Universal) und bleiben auch im Grafikspeicher komprimiert. Nicht mehr benötigte Bilder werden nach der Überblendung freigegeben.
- Blüten, Schnee und Regen sind instanziert.

## WebView unter Linux

WebKitGTK spielt Ton über GStreamer, und das kann nicht aus dem `asset:`-Protokoll lesen. `playback/local.ts` holt die Datei deshalb mit `fetch` und
übergibt sie als `blob:`-Adresse; alte Adressen werden freigegeben. Unter Windows wird weiterhin direkt gestreamt. Ohne Zeitabfragen der Grafikeinheit
(`EXT_disjoint_timer_query_webgl2`) entfällt die Stossmessung: «Hoch» und «Ultra» beginnen in voller Auflösung, und sie sinkt nur, wenn Bilder ausfallen.
Verborgene Fenster zeichnet WebKitGTK nicht. Das Fenster erscheint deshalb sofort und nicht erst nach dem ersten fertigen Bild.

## Nativer Teil (Rust, Tauri 2)

Die systemabhängigen Teile (`desktop`, `media`, `credentials`, `system`) gibt es je einmal unter `windows/` und `linux/`.

| Datei | Aufgabe |
| --- | --- |
| `window.rs` | Fenster, rahmenloses Vollbild je Monitor, Desktop-Hintergrund, Sichtbarkeit |
| `tray.rs` | Symbol im Infobereich |
| `library.rs` | Musikordner einlesen, Tags und Cover |
| `media.rs` | Mediensteuerung für lokale Player (Positivliste): Windows-Mediensteuerung oder MPRIS2 |
| `spotify.rs`, `credentials.rs` | Anmeldung, Web-API, Anmeldeinformationsspeicher oder Secret Service |
| `system.rs` | Grafikeinheiten, Speicher, Akku |
| `settings.rs` | Einstellungen als JSON, atomar geschrieben |

Die Oberfläche darf nur, was `src-tauri/capabilities/main.json` erlaubt. Dateien sind nur aus den selbst gewählten Musikordnern lesbar.
Eine Content Security Policy verbietet fremde Skripte. Bilder aus dem Netz sind nur von Spotifys Bildservern zugelassen.

**Kein SQLite:** Die Bibliothek wird beim Start eingelesen und im Speicher gehalten, die Einstellungen passen in eine kleine JSON-Datei.
Eine Datenbank hätte keinen Nutzen gebracht.
