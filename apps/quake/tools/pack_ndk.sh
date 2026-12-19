#!/usr/bin/env bash
# Assemble (SKETCH ONLY) a Roku NDK dev-channel package for the Quake port.
# Does NOT touch or install anything on any TV.
#
# Outputs:
#   artifacts/ndk/                  package tree (manifest, source, bin, lib, data)
#   artifacts/quake-ndk.zip         zip of that tree
#
# Package layout matches the validated Doom/FruitNinja NDK + SDL2 Roku layout:
#   manifest
#   source/main.brs                 roNDK launcher with env (no SceneGraph overlays)
#   components/QuakeErrorScene.{xml,brs}
#   bin/quake                       ARM softfp executable
#   bin/roku_display_helper         DirectFB system=roku presentation helper
#   lib/libSDL2-2.0.so.0            SDL2 Roku (soft-float)
#   libDfb/...                      DirectFB 1.4 + libdirect/fusion + system=roku
#   data/id1/pak0.pak (+ autoexec.cfg), data/ID-SHAREWARE-LICENSE/...
#
# Runtime inside the roNDK chroot:
#   /pkg_/bin/quake, /pkg_/lib/libSDL2-2.0.so.0, /pkg_/bin/roku_display_helper
#   /pkg_/libDfb, /pkg_/data/id1/pak0.pak
# The quake binary has RUNPATH $ORIGIN/../lib.
#
# Usage: bash tools/pack_ndk.sh
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDL2_PREFIX="${SDL2_PREFIX:-/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2}"
OUT="${OUT:-$BASE/artifacts}"
PKG_DIR="${PKG_DIR:-$OUT/ndk}"
ZIP="${ZIP:-$OUT/quake-ndk.zip}"

BIN="$OUT/bin/quake"
SDL2_LIB="$OUT/lib/libSDL2-2.0.so.0"
[ -f "$BIN" ] || { echo "ERROR: $BIN missing; run build_arm.sh first" >&2; exit 1; }
[ -f "$SDL2_LIB" ] || [ -f "$SDL2_PREFIX/lib/libSDL2-2.0.so.0" ] || {
    echo "ERROR: libSDL2-2.0.so.0 not found" >&2; exit 1; }
[ -f "$SDL2_PREFIX/bin/roku_display_helper" ] || { echo "ERROR: roster helper missing" >&2; exit 1; }
[ -d "$SDL2_PREFIX/libDfb" ] || { echo "ERROR: libDfb missing" >&2; exit 1; }
[ -f "$BASE/data/id1/pak0.pak" ] || { echo "ERROR: data/id1/pak0.pak missing" >&2; exit 1; }

rm -rf "$PKG_DIR"
mkdir -p "$PKG_DIR/bin" "$PKG_DIR/lib" "$PKG_DIR/libDfb" \
         "$PKG_DIR/source" "$PKG_DIR/components" \
         "$PKG_DIR/data/id1" "$PKG_DIR/data/ID-SHAREWARE-LICENSE"

cp -f "$BIN" "$PKG_DIR/bin/quake"
cp -f "$SDL2_PREFIX/bin/roku_display_helper" "$PKG_DIR/bin/roku_display_helper"
if [ -f "$SDL2_LIB" ]; then
    cp -f "$SDL2_LIB" "$PKG_DIR/lib/libSDL2-2.0.so.0"
else
    cp -f "$(readlink -f "$SDL2_PREFIX/lib/libSDL2-2.0.so.0")" "$PKG_DIR/lib/libSDL2-2.0.so.0"
fi
cp -a "$SDL2_PREFIX/libDfb/." "$PKG_DIR/libDfb/"
cp -f "$BASE/data/id1/pak0.pak" "$PKG_DIR/data/id1/pak0.pak"
cp -f "$BASE/data/id1/autoexec.cfg" "$PKG_DIR/data/id1/autoexec.cfg"
cp -f "$BASE/data/ID-SHAREWARE-LICENSE/"* "$PKG_DIR/data/ID-SHAREWARE-LICENSE/"
cp -f "$BASE/patches/tyrquake-roku.patch" "$PKG_DIR/data/tyrquake-roku.patch"
cp -a "$BASE/LICENSES" "$PKG_DIR/data/LICENSES"

chmod 755 "$PKG_DIR/bin/quake" "$PKG_DIR/bin/roku_display_helper"
find "$PKG_DIR/libDfb" -type f \( -name '*.so' -o -name '*.so.*' \) -exec chmod 755 {} +

cat > "$PKG_DIR/manifest" <<'EOF'
title=Quake
subtitle=Quake 1 Shareware - TyrQuake GLES2 port
major_version=1
minor_version=0
build_version=1
splash_color=#0A0505
ui_resolutions=fhd,hd
supports_input_launch=1
ndk_app_path=/bin/quake
EOF

cat > "$PKG_DIR/source/main.brs" <<'EOF'
' Quake NDK launcher (sketch; no SceneGraph overlays while game runs).
' Without root + session GOT patch roNDK is invalid and an error scene is shown.
sub ShowNoRoot()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("QuakeErrorScene")
    if scene <> invalid then
        scene.message = "Quake NDK: roNDK invalid (root + patch ausentes)."
    end if
    screen.show()
    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent" and msg.isScreenClosed() then exit while
    end while
end sub

sub Main()
    print "QUAKE_MAIN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "QUAKE_RONDK=" + type(ndk)
    if ndk = invalid then
        ShowNoRoot()
        return
    end if
    env = [
        "HOME=/tmp/miragem/quake-home",
        "TYRQUAKE_USERDIR=/tmp/miragem/quake-home",
        "TYRQUAKE_BASEDIR=/pkg_/data",
        "ROKU_SDL_PRESENT_MODE=logical",
        "ROKU_SDL_SCALE=fit",
        "ROKU_SDL_LOG_DIR=/tmp/miragem",
        "ROKU_REMOTE=1",
        "ROKU_REMOTE_PORT=8123",
        "ROKU_ALSA_DEVICE=hw:0,1",
        "AUDIODEV=hw:0,1",
        "ROKU_DISPLAY_HELPER=/pkg_/bin/roku_display_helper",
        "ROKU_LIBDFB_DIR=/pkg_/libDfb",
        "LD_LIBRARY_PATH=/pkg_/lib:/pkg_/libDfb:/lib:/usr/lib"
    ]
    ret = ndk.Start("pkg:/bin/quake", [], env)
    print "QUAKE_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
EOF

cat > "$PKG_DIR/components/QuakeErrorScene.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8" ?>
<component name="QuakeErrorScene" extends="Scene">
  <children>
    <Label id="err" text="" color="0xFFFFFFFF" font="font:LargeSystemFont" />
  </children>
  <script type="text/brightscript" uri="pkg:/components/QuakeErrorScene.brs" />
</component>
EOF
cat > "$PKG_DIR/components/QuakeErrorScene.brs" <<'EOF'
sub init()
    m.err = m.top.findNode("err")
    m.err.translation = [120, 500]
    m.err.width = 1680
    m.err.height = 200
    m.err.wrap = true
end sub

sub setMessage(msg as string)
    if m.err <> invalid then m.err.text = msg
end sub
EOF

cat > "$PKG_DIR/README.txt" <<'EOF'
Quake 1 Shareware - Roku NDK package (SKETCH ONLY; not installed on any TV).

Contents:
  manifest, source/main.brs, components/QuakeErrorScene.{xml,brs}
  bin/quake                 ARMv7 softfp TyrQuake 0.71 + GLES2 presenter
  bin/roku_display_helper   SDL2 Roku presentation helper (DirectFB system=roku)
  lib/libSDL2-2.0.so.0      SDL2 Roku (softfp)
  libDfb/...                DirectFB 1.4 + libdirect/fusion + system=roku
  data/id1/pak0.pak         Quake 1 shareware v1.06 data (id Software)
  data/id1/autoexec.cfg     /pad binds + 640x480 / 320x240 defaults
  data/ID-SHAREWARE-LICENSE original license files + source hashes
  data/tyrquake-roku.patch  source modifications relative to upstream commit
  data/LICENSES/            TyrQuake GPLv2 + SDL2 zlib notices

Runtime in the roNDK chroot: /pkg_/bin/quake, /pkg_/lib/libSDL2-2.0.so.0,
/pk_g_/libDfb, /pkg_/data/id1/pak0.pak.
The launcher sets TYRQUAKE_BASEDIR=/pkg_/data and writes config/saves to
/tmp/miragem/quake-home.  Phone input: http://<TV-IP>:8123/ (choose Gamepad
or open /pad directly); W/A/S/D + relative mouse + Space/LeftCtrl/Esc.
EOF
# correct the chroot path spelling in the generated README
sed -i 's#/pk_g_/libDfb#/pkg_/libDfb#' "$PKG_DIR/README.txt"

python3 - "$PKG_DIR" "$ZIP" <<'PY'
import os, sys, zipfile
pkg, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, dirs, files in os.walk(pkg):
        dirs.sort(); files.sort()
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, pkg)
            zi = zipfile.ZipInfo(rel, date_time=(2026, 12, 18, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            mode = 0o755 if (rel.startswith(("bin/", "lib/")) or f.endswith(".so") or ".so." in f) else 0o644
            zi.external_attr = (0o100000 | mode) << 16
            with open(full, "rb") as fi:
                zf.writestr(zi, fi.read())
print("zip:", out, os.path.getsize(out), "bytes")
PY
echo "Package tree: $PKG_DIR"
du -sh "$PKG_DIR" "$ZIP" 2>/dev/null || true
find "$PKG_DIR" -maxdepth 3 -type f | sort | head -40
