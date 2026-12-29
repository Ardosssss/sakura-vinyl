#!/usr/bin/env bash
# Baut .deb und AppImage nach src-tauri/target/release/bundle/.
# Vorher einmal: scripts/setup-linux.sh und npm ci
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source scripts/env.sh
npm run app:build -- --bundles deb
# Das AppImage nimmt die Laufzeitbibliotheken des Systems mit, nicht die Entwicklungsdateien aus .toolchain/.
# Das mitgelieferte strip von linuxdeploy versteht neuere Bibliotheken nicht
unset PKG_CONFIG_SYSROOT_DIR

# Nur die GStreamer-Erweiterungen, die für Ton nötig sind. Das AppImage liegt bei jedem Start unter einem anderen Pfad,
# deshalb prüft GStreamer jedes Mal alle von vorn. Mit sämtlichen hängt die Oberfläche beim ersten Titel lange
gst="$PWD/.toolchain/linux/gstreamer"
from="/usr/lib/$(gcc -dumpmachine)/gstreamer-1.0"
rm -rf "$gst" && mkdir -p "$gst"
for p in coreelements app audioconvert audioresample audioparsers audiorate audiomixer audiofx autodetect playback typefindfunctions \
  volume pulseaudio alsa mpg123 flac isomp4 libav ogg vorbis opus opusparse wavparse id3demux apetag icydemux gio interleave videoconvertscale; do
  if [[ -e "$from/libgst$p.so" ]]; then cp -L "$from/libgst$p.so" "$gst/"; else echo "GStreamer-Erweiterung $p fehlt" >&2; fi
done
export GSTREAMER_PLUGINS_DIR="$gst"
NO_STRIP=true npx tauri bundle --bundles appimage
