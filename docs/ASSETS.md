# Landschaft und Modelle neu erzeugen

Zum Bauen der App ist das **nicht** nötig: Alle fertigen Bilder und Modelle liegen unter `public/`. Diese Anleitung ist für Änderungen an der Szene.

## Voraussetzungen

- Blender 5.3 (die Skripte erwarten es unter `C:\Program Files\Blender Foundation\Blender 5.3\`)
- Werkzeuge wie im [README](../README.md) beschrieben, danach `. .\scripts\env.ps1`
- etwa 2,5 GB freier Platz für Quelldaten, mindestens 16 GB Arbeitsspeicher

## Ablauf

```powershell
# 1. CC0-Quelldaten von Poly Haven laden (rund 2,2 GB, mit Prüfsummen)
npm run assets:fetch

# 2. Innenraum: Plattenspieler, Lampe, Tasse, Bonsai … nach public/models/props.glb
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup --python blender/props.py

# 3. Vorschau einer Landschaft (rund eine Minute)
.\scripts\render.ps1 -Season spring -Layer bg -Width 1280 -Samples 16

# 4. Endqualität in Streifen; läuft nur am Netzteil und lässt sich jederzeit fortsetzen
.\scripts\render-tiles.ps1 -Jobs 'spring:bg','spring:fg'

# 5. Lichtanteile, Himmel und Texturen vorbereiten
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup --python blender/pack.py -- `
    sky textures spring:.render/final_spring_bg:.render/final_spring_fg

# 6. Nach KTX2 kodieren (public/plates)
npm run assets:plates
```

## Skripte

| Datei | Inhalt |
| --- | --- |
| `blender/landscape.py` | Garten, Gelände, Teich, Weg, Licht und Ausgabe; `--season`, `--layer bg` oder `fg` |
| `blender/sv_architecture.py` | Tempel, Pagode, Brücke, Steinlaternen |
| `blender/sv_trees.py` | Kirschen, Ahorn, Bambus und andere Pflanzen (eigene Wuchsregeln) |
| `blender/sv_materials.py` | Materialien je Jahreszeit |
| `blender/props.py` | Alle Gegenstände im Raum |
| `blender/pack.py` | Zerlegt Renderbilder in Lichtanteile, setzt Streifen zusammen |
| `scripts/encode-plates.mjs` | KTX2-Kodierung mit Mipmaps |

Masse, die Blender und die App gemeinsam nutzen (Bildausschnitt, Lage des Plattenspielers), stehen in `src/scene/layout.ts`. Wer dort etwas ändert,
muss es in den Blender-Skripten nachziehen.

## Lizenzen

Die Quelldaten stammen von [Poly Haven](https://polyhaven.com) und stehen unter CC0. Sie sind in `assets/manifest.json` einzeln aufgeführt und liegen
nicht im Repository. Tempel, Kirschbäume und alle Gegenstände sind eigene Modelle. Die vollständige Liste steht in
[THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md).
