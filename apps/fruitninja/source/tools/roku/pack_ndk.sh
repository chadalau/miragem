#!/bin/bash
# pack_ndk.sh - assemble (SKETCH) a Roku NDK dev-channel package for Fruit Ninja.
# Does NOT touch or install anything on the TV. Produces:
#   build/roku/ndk/               package tree
#   build/roku/fruit-ninja-ndk.zip (if python3/zip available)
#
# Layout mirrors the validated Doom NDK / SDL2 Roku layout:
#   manifest, source/main.brs, components/FruitNinjaErrorScene.{xml,brs}
#   bin/fruit-ninja, bin/roku_display_helper
#   lib/libSDL2-2.0.so.0 (+ real file)
#   libDfb/...  (DirectFB 1.4 system=roku copied from SDL2 Roku install)
#
# Game assets are NOT bundled: the launcher passes
# FN_DATA_DIR_OVERRIDE=/media/RW/ext1:/fruitninja/Data (user's own Bada dump
# on the USB drive) unless FN_DATA_DIR_OVERRIDE is overridden here.
#
# Usage: bash tools/roku/pack_ndk.sh
set -euo pipefail

PROJ="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD_DIR="${BUILD_DIR:-$PROJ/build/roku}"
ROKU_SDL2_PREFIX="${ROKU_SDL2_PREFIX:-$PROJ/../../miragem-repo/apps/roku-sdl2}"
DATA_DIR="${FN_ROKU_DATA_DIR:-/media/RW/ext1:/fruitninja/Data}"
PKG_DIR="${PKG_DIR:-$BUILD_DIR/ndk}"
ZIP="${ZIP:-$BUILD_DIR/fruit-ninja-ndk.zip}"
BIN="$BUILD_DIR/fruit-ninja"
HELPER="$ROKU_SDL2_PREFIX/bin/roku_display_helper"
LIBDFB="$ROKU_SDL2_PREFIX/libDfb"
SDL2_LIB="$(readlink -f "$ROKU_SDL2_PREFIX/lib/libSDL2-2.0.so.0" 2>/dev/null || true)"

if [ ! -f "$BIN" ]; then
    echo "ERROR: $BIN not built; run tools/roku/build.sh first." >&2
    exit 1
fi
if [ ! -f "$HELPER" ] || [ ! -d "$LIBDFB" ]; then
    echo "ERROR: SDL2 Roku runtime missing at $ROKU_SDL2_PREFIX (need bin/roku_display_helper and libDfb/)." >&2
    exit 1
fi
if [ -z "$SDL2_LIB" ] || [ ! -f "$SDL2_LIB" ]; then
    echo "ERROR: libSDL2-2.0.so.0 not found under $ROKU_SDL2_PREFIX/lib." >&2
    exit 1
fi

rm -rf "$PKG_DIR"
mkdir -p "$PKG_DIR/bin" "$PKG_DIR/lib" "$PKG_DIR/libDfb" "$PKG_DIR/source" "$PKG_DIR/components"

cp -f "$BIN" "$PKG_DIR/bin/fruit-ninja"
cp -f "$HELPER" "$PKG_DIR/bin/roku_display_helper"
# Regular-file copies (no symlinks in the zip): the SONAME name is what the
# executable's RPATH lookup needs.
cp -f "$SDL2_LIB" "$PKG_DIR/lib/libSDL2-2.0.so.0"
cp -f "$SDL2_LIB" "$PKG_DIR/lib/$(basename "$SDL2_LIB")"
cp -a "$LIBDFB/." "$PKG_DIR/libDfb/"
chmod 755 "$PKG_DIR/bin/fruit-ninja" "$PKG_DIR/bin/roku_display_helper"
find "$PKG_DIR/libDfb" -type f \( -name '*.so' -o -name '*.so.*' \) -exec chmod 755 {} +

cat > "$PKG_DIR/manifest" <<EOF
title=Fruit Ninja
subtitle=Fruit Ninja Roku NDK port
major_version=1
minor_version=0
build_version=1
ui_resolutions=fhd,hd
supports_input_launch=1
ndk_app_path=/bin/fruit-ninja
EOF

cat > "$PKG_DIR/source/main.brs" <<EOF
' Fruit Ninja NDK launcher (sketch; no SceneGraph UI needed once roNDK works).
sub ShowNoRoot()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("FruitNinjaErrorScene")
    if scene <> invalid then
        scene.message = "Fruit Ninja NDK: roNDK invalid (root + patch ausentes)."
    end if
    screen.show()
    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent" and msg.isScreenClosed() then exit while
    end while
end sub

sub Main()
    print "FRUITNINJA_MAIN_START"
    port = CreateObject("roMessagePort")
    wait(8000, port)
    ndk = CreateObject("roNDK")
    print "FRUITNINJA_RONDK=" + type(ndk)
    if ndk = invalid then
        ShowNoRoot()
        return
    end if
    env = [
        "FN_DATA_DIR_OVERRIDE=$DATA_DIR",
        "ROKU_SDL_PRESENT_MODE=logical",
        "ROKU_SDL_SCALE=fit",
        "ROKU_REMOTE_PORT=8123"
    ]
    ret = ndk.Start("pkg:/bin/fruit-ninja", [], env)
    print "FRUITNINJA_START_RET=" + type(ret) + " " + str(ret)
    while true
        wait(1000, port)
    end while
end sub
EOF

cat > "$PKG_DIR/components/FruitNinjaErrorScene.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8" ?>
<component name="FruitNinjaErrorScene" extends="Scene">
  <children>
    <Label id="err" text="" color="0xFFFFFFFF" font="font:LargeSystemFont" />
  </children>
  <script type="text/brightscript" uri="pkg:/components/FruitNinjaErrorScene.brs" />
</component>
EOF
cat > "$PKG_DIR/components/FruitNinjaErrorScene.brs" <<'EOF'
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

cat > "$PKG_DIR/README.txt" <<EOF
Fruit Ninja Roku NDK package (sketch, NOT installed on any TV).

Run from a dev channel with root/patch active (same roNDK environment as the
Doom NDK app). Game data is NOT bundled: put your own FruitNinjaBada/Data at
$DATA_DIR on the USB drive (or edit source/main.brs env FN_DATA_DIR_OVERRIDE).

Runtime layout expected by SDL2 Roku:
  bin/fruit-ninja, bin/roku_display_helper, lib/libSDL2-2.0.so.0, libDfb/
The executable RPATH is \$ORIGIN/../lib; phone remote is served on port 8123
(/slice touchpad for slicing, /pad gamepad).
EOF

echo "Package tree: $PKG_DIR"
ls -la "$PKG_DIR" "$PKG_DIR/bin" "$PKG_DIR/lib"
if command -v python3 >/dev/null 2>&1; then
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
            zi.external_attr = ((0o100000 | mode) << 16)
            zf.writestr(zi, open(full, "rb").read())
print("zip:", out, os.path.getsize(out), "bytes")
PY
fi
