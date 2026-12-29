#!/usr/bin/env bash
# Legt die Entwicklungsdateien (Header, .pc-Dateien) für Debian/Ubuntu nach .toolchain/linux/,
# ohne Administratorrechte und ohne Änderungen am System.
#
# Der übliche Weg über «apt install libayatana-appindicator3-dev …» entfernt auf manchen Systemen
# libappindicator3-1 und damit andere Programme. Zum Bauen wird das Paket nicht gebraucht.
#
#   scripts/setup-linux.sh
#   source scripts/env.sh      # in jeder neuen Shell einmal
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sys="$root/.toolchain/linux/sysroot"
debs="$root/.toolchain/linux/debs"
triplet="$(gcc -dumpmachine)"
mkdir -p "$sys" "$debs"

want=(libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libssl-dev patchelf)
# Rust nur, wenn das vorhandene zu alt ist
rust=1.97
have="$(rustc --version 2>/dev/null | awk '{print $2}')"
if [[ "$(printf '%s\n' "$rust" "${have:-0}" | sort -V | head -1)" != "$rust" ]]; then want+=("rustc-$rust" "cargo-$rust"); fi
mapfile -t pkgs < <(LC_ALL=C apt-get -s install --no-install-recommends "${want[@]}" | sed -nE 's/^Inst ([^ ]+) .*/\1/p')
if ((${#pkgs[@]})); then
  echo "Lade ${#pkgs[@]} Pakete aus den eingerichteten Paketquellen …"
  # Einzeln, damit ein gerade nicht erreichbarer Server nicht alles aufhält. Ersatzweise eine ältere Version aus einer anderen Quelle
  cd "$debs"
  apt-get download "${pkgs[@]}" || for p in "${pkgs[@]}"; do
    compgen -G "${p}_*.deb" >/dev/null && continue
    for v in $(apt-cache madison "$p" | awk '{print $3}'); do apt-get download "$p=$v" && break; done
    compgen -G "${p}_*.deb" >/dev/null || { echo "Paket $p ist nicht erreichbar" >&2; exit 1; }
  done
  cd "$root"
  for d in "$debs"/*.deb; do dpkg-deb -x "$d" "$sys"; done
fi

# Die .so-Verweise zeigen auf Laufzeitbibliotheken, die im System liegen, nicht hier
find "$sys" -xtype l -name '*.so*' | while read -r l; do
  t="$(basename "$(readlink "$l")")"
  for dir in "/usr/lib/$triplet" "/lib/$triplet" /usr/lib; do
    if [[ -e "$dir/$t" ]]; then ln -sfn "$dir/$t" "$l"; break; fi
  done
done
# Das Symbol im Infobereich lädt seine Bibliothek erst zur Laufzeit. Der Paketierer will trotzdem wissen, welche es ist,
# und trägt sie als Abhängigkeit ein: die, die auf diesem System schon installiert ist
pc="$sys/usr/lib/$triplet/pkgconfig"
mkdir -p "$pc"
for name in ayatana-appindicator3 appindicator3; do
  lib="/usr/lib/$triplet/lib$name.so.1"
  [[ -e "$lib" ]] || continue
  ln -sfn "$lib" "$sys$lib"
  printf 'libdir=/usr/lib/%s\nName: %s\nDescription: Symbol im Infobereich\nVersion: 0.1\nLibs: -L${libdir} -l%s\n' "$triplet" "$name" "$name" >"$pc/$name-0.1.pc"
  break
done
echo "Fertig. Jetzt: source scripts/env.sh"
