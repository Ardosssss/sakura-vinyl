# Mit «source scripts/env.sh» laden. Nutzt die Dateien aus scripts/setup-linux.sh.
_sv_root="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
_sv_sys="$_sv_root/.toolchain/linux/sysroot"
_sv_tri="$(gcc -dumpmachine)"
if [ -d "$_sv_sys/usr" ]; then
  export PKG_CONFIG_SYSROOT_DIR="$_sv_sys"
  export PKG_CONFIG_LIBDIR="$_sv_sys/usr/lib/$_sv_tri/pkgconfig:$_sv_sys/usr/share/pkgconfig:/usr/lib/$_sv_tri/pkgconfig:/usr/share/pkgconfig"
  export CPATH="$_sv_sys/usr/include/$_sv_tri${CPATH:+:$CPATH}" # opensslconf.h liegt je Architektur getrennt
  export PATH="$PATH:$_sv_sys/usr/bin" # patchelf für das AppImage
fi
if [ -x "$_sv_sys/usr/lib/rust-1.97/bin/rustc" ]; then
  export PATH="$_sv_sys/usr/lib/rust-1.97/bin:$PATH"
  export LD_LIBRARY_PATH="$_sv_sys/usr/lib/$_sv_tri${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi
unset _sv_root _sv_sys _sv_tri
