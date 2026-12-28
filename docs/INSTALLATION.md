# Installation und Bedienung

## Voraussetzungen

- Windows 10 (ab Version 1809) oder Windows 11, 64 Bit
- Grafikeinheit mit WebGL 2. Eine integrierte Intel Iris Xe genügt für die Stufe «Ausgewogen».
- 4 GB Arbeitsspeicher, empfohlen 8 GB
- Microsoft Edge WebView2. Unter Windows 11 ist es vorhanden, sonst lädt es der Installer von Microsoft nach.

## Installieren

1. Lade `Sakura.Vinyl_1.0.0_x64-setup.exe` von der [Seite mit den Versionen](https://github.com/Ardosssss/sakura-vinyl/releases/latest) und starte die Datei.
2. Der Installer ist nicht digital signiert. Windows zeigt deshalb «Der Computer wurde durch Windows geschützt». Prüfe, ob die Datei aus
   einer Quelle stammt, der du vertraust, und wähle dann **Weitere Informationen › Trotzdem ausführen**.
3. Folge den Schritten. Administratorrechte sind nicht nötig, die App wird nur für dein Benutzerkonto installiert.
   Danach findest du Sakura Vinyl im Startmenü.

## Erste Schritte

Die App startet im Demo-Modus mit sechs eigenen Alben. Du brauchst weder Konto noch Internet.

Bewege die Maus, dann erscheint unten die Steuerleiste. Nach drei Sekunden ohne Bewegung verschwindet sie wieder.
Diese Gegenstände lassen sich anklicken:

| Gegenstand | Wirkung |
| --- | --- |
| Plattenspieler | Wiedergabe und Pause |
| Cover auf dem Ständer | Angaben zum Album |
| Plattenstapel | Musik auswählen |
| Lampe | Licht ein und aus |
| Fenster | Jahreszeit, Tageszeit und Wetter |

| Taste | Wirkung |
| --- | --- |
| Leertaste | Wiedergabe und Pause |
| ← → | voriger, nächster Titel |
| ↑ ↓ | Lautstärke |
| F oder F11 | Vollbild |
| Esc | Bereich schliessen, Vollbild verlassen |

### Eigene Musik

Öffne **Musik › Eigene Musik** und füge einen Ordner hinzu. Gelesen werden MP3, FLAC, M4A, AAC, OGG, Opus und WAV. Cover stammen aus den
Dateien selbst oder aus einem Bild im gleichen Ordner. An deinen Dateien ändert die App nichts.

Mit **Laufenden Windows-Player anzeigen** zeigt die App stattdessen, was ein lokaler Player wie foobar2000 oder VLC gerade abspielt.

### Spotify

Siehe [SPOTIFY.md](SPOTIFY.md). Nötig sind Spotify Premium und eine eigene, kostenlose Client-ID.

### Zweiter Monitor und Desktop-Hintergrund

Unter **Einstellungen › Fenster** wählst du Monitor und Anzeige:

- **Vollbild** füllt den gewählten Monitor rahmenlos. Die App merkt sich Monitor und Anzeigeart.
- **Desktop-Hintergrund** legt die Szene hinter die Desktop-Symbole. Dort nimmt sie keine Mausklicks an. Zurück geht es mit einem Klick auf das
  Sakura-Symbol unten rechts in der Taskleiste (allenfalls unter dem Pfeil «^») oder indem du die App erneut startest. Diese Betriebsart nutzt eine von Microsoft nicht dokumentierte Fensterebene
  und kann nach einem grossen Windows-Update ausfallen.

### Grafik und Stromverbrauch

| Stufe | Bilder pro Sekunde | Gedacht für |
| --- | --- | --- |
| Eco | 15 | Akku, ältere Geräte, Dauerbetrieb nebenbei |
| Ausgewogen | 30 | Integrierte Grafik |
| Hoch | 60 | Eigene Grafikkarte |
| Ultra | 60, höchste Auflösung und Schattenqualität | Starke Grafikkarte |

«Automatisch» wählt die passende Stufe. Im Akkubetrieb sinkt sie auf höchstens 30, bei niedrigem Ladestand auf 15 Bilder pro Sekunde.
Ist das Fenster minimiert, wird nichts gezeichnet, die Musik läuft weiter.

## Beenden

Das Schliessen-Kreuz legt die App in den Infobereich der Taskleiste, damit die Musik weiterläuft. Ganz beendest du sie mit einem Rechtsklick
auf das Symbol und **Beenden**. Das Verhalten lässt sich unter **Einstellungen › Fenster** ändern.

## Wo liegen meine Daten?

| Was | Wo |
| --- | --- |
| Einstellungen | `%APPDATA%\app.sakuravinyl.desktop\settings.json` |
| Zwischengespeicherte Cover, Browserdaten | `%LOCALAPPDATA%\app.sakuravinyl.desktop\` |
| Spotify-Anmeldung | Windows-Anmeldeinformationsverwaltung, Eintrag `SakuraVinyl/spotify` |

Nichts davon verlässt den Computer.

## Deinstallieren

**Windows-Einstellungen › Apps › Installierte Apps › Sakura Vinyl › Deinstallieren.** Trenne vorher in der App die Verbindung zu Spotify, damit auch
die Anmeldung gelöscht wird. Die Ordner aus der Tabelle entfernt der Deinstaller, wenn du «Lösche die Anwendungsdaten» ankreuzt.

## Probleme lösen

| Problem | Lösung |
| --- | --- |
| «Die Szene konnte nicht gestartet werden» | Grafiktreiber aktualisieren und neu starten |
| Bild ruckelt | **Einstellungen › Darstellung**: tiefere Stufe wählen |
| Erster Start dauert länger | Windows übersetzt die Grafikprogramme einmalig, danach geht es schneller |
| Spotify: «Kein aktives Gerät» | Spotify öffnen und dort einen Titel kurz abspielen |
| Spotify: «Anschluss 43897 ist belegt» | Das andere Programm schliessen und erneut verbinden |
| App ist nicht zu sehen oder klebt im Desktop-Hintergrund | App erneut starten, oder unten rechts in der Taskleiste auf das Sakura-Symbol klicken, auch unter dem Pfeil «^» |
