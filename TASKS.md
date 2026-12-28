# Aufgaben und Fortschritt

Stand: 28.12.2026. `[x]` erledigt, `[~]` in Arbeit, `[ ]` offen.

## Phase 1: Projektstruktur und 3D-Engine
- [x] Tauri 2, Rust, React, TypeScript, Vite, portable Werkzeuge ohne Administratorrechte
- [x] Szenenverwaltung mit eigenem Bildtakt, dynamischer Auflösung und Grafikzeitmessung

## Phase 2: Raum, Landschaft, Beleuchtung
- [x] Landschaft in Blender (eigene Skripte) mit getrennten Lichtanteilen je Jahreszeit
- [x] Fensterrahmen, Tisch, Lampe, Teeschale, Bonsai, Ständer
- [x] Bildausschnitt für 4:3, 3:2, 16:10, 16:9, 21:9 und 32:9
- [x] Endgültige Landschaftsbilder in 5120 × 1272 für alle vier Jahreszeiten

## Phase 3: Plattenspieler
- [x] Modell mit Teller, Tonarm, Nadel, Reglern, Schalldose, Leuchte
- [x] 33⅓ U/min, An- und Auslauf, Tonarm folgt dem Titel

## Phase 4: Plattenwechsel
- [x] Zustandsmaschine und Choreografie, Tests gegen Durchdringung und Sprünge
- [x] Sichtprüfung der gesamten Abfolge
- [x] Schnelles Überspringen endet immer beim zuletzt gewählten Titel

## Phase 5: Musik
- [x] Demo-Modus mit eigener, am Computer erzeugter Musik und sechs Covern
- [x] Lokale Bibliothek, Windows-Mediensteuerung für lokale Player
- [x] Spotify: Anmeldung mit PKCE, Steuerung, Geräte, Warteschlange (gegen einen nachgebauten Server getestet)
- [x] Spotify mit echtem Konto (Anmeldung, Anzeige, Steuerung; Rückmeldung aus der Benutzung)
- [x] Plattenwechsel im Spotify-Modus: Knopf in der Leiste und Wechsel nach der Uhr

## Phase 6: Natur, Wetter, Jahres- und Tageszeiten
- [x] Blüten, Laub, Schnee, Regen, Tropfen, Nebel, Wolken, Vögel, Glühwürmchen, Laternen, Lichtflecken
- [x] Sichtprüfung aller 16 Kombinationen von Jahres- und Tageszeit und aller Wetterlagen

## Phase 7: Bedienung
- [x] Steuerleiste, Musik, Album, Umgebung, Einstellungen, Deutsch und Englisch
- [x] Interaktionstest von Lampe, Cover, Plattenspieler, Stapel, Fenster

## Phase 8: Leistung, Fehler, Tests
- [x] Tests für Warteschlange, Einstellungen, Umgebung, Bibliothek, Qualität, Texturdekoder
- [x] Drei Bildschirme mit verschiedener Skalierung
- [x] Fenster, Vollbild, Hintergrundmodus, Infobereich, Autostart in der gebauten App
- [x] Messung auf Intel Iris Xe ohne Hintergrundlast (README, «Gemessene Last»)
- [x] Neuaufbau nach verlorenem Grafikkontext, Auflösung nach Messung bei vollem Takt

## Phase 9: Installer, Dokumentation, Release
- [x] README, Installationsanleitung, Lizenzliste, Spotify-, Architektur- und Asset-Dokumentation
- [x] Prüfungen auf GitHub Actions, Vorschau im Browser über GitHub Pages
- [x] NSIS-Installer bauen, installieren, deinstallieren
- [x] Veröffentlichung auf GitHub

## Ideen für später
- Signierter Installer (braucht ein kostenpflichtiges Zertifikat)
- Getrennte Ausgabe auf zwei Monitoren gleichzeitig
