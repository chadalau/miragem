#!/usr/bin/env bash
# Reproducible ARMv7 soft-float (Roku H536X) build of TyrQuake + GLES2 presenter.
#
# Roku OS 15 ships glibc 2.38 / libm / libgcc_s built for the soft-float ABI
# (ELF e_flags 0x5000200; float args in integer registers).  This script:
#   1. prepares softfp header shims, .ARM.attributes-free CRT objects and TV
#      library linker scripts under build/arm/toolchain/;
#   2. cross-compiles TyrQuake's software-renderer client (tyr-quake) with
#      -march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp via tools/roku-cc;
#   3. links against the TV's glibc 2.38/libgcc_s and the SDL2 Roku shared
#      library (libSDL2-2.0.so.0, soft-float), with
#      --dynamic-linker=/lib/ld-linux.so.3 and RUNPATH $ORIGIN/../lib;
#   4. stages artifacts/bin/quake + artifacts/lib/libSDL2-2.0.so.0, validates
#      e_flags / GLIBC / symbols with tools/check_abi.py, and runs qemu-arm
#      smoke tests (--help and headless data/server loading).
#
# Usage:
#   ./build_arm.sh                # normal build
#   CLEAN=1 ./build_arm.sh        # clean objects first
#   JOBS=4 ./build_arm.sh
#
# Overridable environment:
#   TC_ROOT         /home/teogabriel/tc/armhf-glibc
#   TV_GLIBC_ROOT   /tmp/opencode/glibc-arm
#   SDL2_PREFIX     /home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2
#   BUILD_DIR       <ports/quake>/build/arm
#   OUT             <ports/quake>/artifacts
#   JOBS            nproc (max 4)
#   SKIP_QEMU=1     skip qemu smoke tests
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TC_ROOT="${TC_ROOT:-/home/teogabriel/tc/armhf-glibc}"
TV_GLIBC_ROOT="${TV_GLIBC_ROOT:-/tmp/opencode/glibc-arm}"
SDL2_PREFIX="${SDL2_PREFIX:-/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2}"
BUILD_DIR="${BUILD_DIR:-$BASE/build/arm}"
OUT="${OUT:-$BASE/artifacts}"
JOBS="${JOBS:-$(nproc 2>/dev/null || echo 2)}"
[ "$JOBS" -gt 4 ] && JOBS=4
CLEAN="${CLEAN:-0}"
SKIP_QEMU="${SKIP_QEMU:-0}"

die() { echo "ERROR: $*" >&2; exit 1; }

[ -x "$TC_ROOT/usr/bin/arm-linux-gnueabihf-gcc" ] || die "toolchain not found at $TC_ROOT"
[ -f "$TV_GLIBC_ROOT/lib/libc.so.6" ] && [ -f "$TV_GLIBC_ROOT/lib/ld-linux.so.3" ] || \
    die "Roku TV glibc tree not found at $TV_GLIBC_ROOT"
[ -f "$SDL2_PREFIX/include/SDL2/SDL.h" ] || die "SDL2 Roku headers missing under $SDL2_PREFIX/include/SDL2"
SDL2_LIB="$(readlink -f "$SDL2_PREFIX/lib/libSDL2-2.0.so.0" 2>/dev/null || true)"
[ -f "$SDL2_LIB" ] || die "SDL2 Roku shared library missing under $SDL2_PREFIX/lib"
SDL2_INC="$SDL2_PREFIX/include/SDL2"
SDL2_LIB_DIR="$(dirname "$SDL2_LIB")"

[ -f "$BASE/tyrquake/common/vid_sdl.c" ] || die "tyrquake sources missing under $BASE/tyrquake"

export LC_ALL=C
export LD_LIBRARY_PATH="$TC_ROOT/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
chmod +x "$BASE/tools/roku-cc" "$BASE/tools/roku-strip" "$BASE/tools/check_abi.py"

TOOLDIR="$BUILD_DIR/toolchain"
CRT="$TOOLDIR/crt"
SHIM="$TOOLDIR/softfp-include"
TVLIB="$TOOLDIR/tvlib"

echo "==> Preparing softfp toolchain support under $TOOLDIR"
mkdir -p "$CRT" "$SHIM/gnu" "$TVLIB" "$BUILD_DIR/make" "$BUILD_DIR/bin" "$BUILD_DIR/lib" "$OUT/bin" "$OUT/lib"

INC_GNU="$TC_ROOT/usr/arm-linux-gnueabihf/include/gnu"
cp -f "$INC_GNU/stubs-hard.h" "$SHIM/gnu/stubs-soft.h"
cp -f "$INC_GNU/lib-names-hard.h" "$SHIM/gnu/lib-names-soft.h"

OBJCOPY="$TC_ROOT/usr/bin/arm-linux-gnueabihf-objcopy"
strip_attrs() {
    "$OBJCOPY" --remove-section=.ARM.attributes "$1" 2>/dev/null || true
}

CRT_BASE="$TV_GLIBC_ROOT/root/usr/arm-linux-gnueabihf/lib"
[ -f "$CRT_BASE/crt1.o" ] || CRT_BASE="$TC_ROOT/usr/arm-linux-gnueabihf/lib"
[ -f "$CRT_BASE/crt1.o" ] || die "crt1.o not found"
for f in crt1.o crti.o crtn.o; do
    cp -f "$CRT_BASE/$f" "$CRT/$f"
    strip_attrs "$CRT/$f"
done

GCC_CRT_DIR="$(dirname "$(find "$TC_ROOT/usr/lib/gcc-cross/arm-linux-gnueabihf" -name crtbegin.o -print -quit)")"
[ -f "$GCC_CRT_DIR/crtbegin.o" ] || die "GCC crtbegin.o not found"
for f in crtbegin.o crtend.o crtbeginS.o crtendS.o; do
    cp -f "$GCC_CRT_DIR/$f" "$CRT/$f"
    strip_attrs "$CRT/$f"
done

LIBC_NONSHARED="$TV_GLIBC_ROOT/root/usr/arm-linux-gnueabihf/lib/libc_nonshared.a"
[ -f "$LIBC_NONSHARED" ] || LIBC_NONSHARED="$TC_ROOT/usr/arm-linux-gnueabihf/lib/libc_nonshared.a"
[ -f "$LIBC_NONSHARED" ] || die "libc_nonshared.a not found"
cat > "$TVLIB/libc.so" <<EOF
GROUP ( $TV_GLIBC_ROOT/lib/libc.so.6 $LIBC_NONSHARED AS_NEEDED ( $TV_GLIBC_ROOT/lib/ld-linux.so.3 ) )
EOF
for pair in "m:libm.so.6" "dl:libdl.so.2" "pthread:libpthread.so.0" "rt:librt.so.1" \
            "gcc_s:libgcc_s.so.1" "atomic:libatomic.so.1"; do
    lname="${pair%%:*}"; soname="${pair##*:}"
    [ -f "$TV_GLIBC_ROOT/lib/$soname" ] && \
        echo "INPUT ( $TV_GLIBC_ROOT/lib/$soname )" > "$TVLIB/lib$lname.so"
done

# Copy SDL2 Roku shared library into runtime layout next to the binary
cp -f "$SDL2_LIB" "$BUILD_DIR/lib/libSDL2-2.0.so.0"
cp -f "$SDL2_LIB" "$OUT/lib/libSDL2-2.0.so.0"

if [ "$CLEAN" = 1 ]; then
    rm -rf "$BUILD_DIR/make" "$BUILD_DIR/bin"
    mkdir -p "$BUILD_DIR/make" "$BUILD_DIR/bin"
fi

export ROKU_TC_ROOT="$TC_ROOT"
export ROKU_TV_SYSROOT="$TV_GLIBC_ROOT"
export ROKU_BUILD_DIR="$BUILD_DIR"
export ROKU_SDL2_LIB_DIR="$SDL2_LIB_DIR"

echo "==> Building TyrQuake software client (tyr-quake) for ARM softfp"
cd "$BASE/tyrquake"
make -j"$JOBS" \
    TARGET_OS=UNIX TARGET_UNIX=linux \
    VID_TARGET=sdl IN_TARGET=sdl SND_TARGET=sdl CD_TARGET=null \
    USE_X86_ASM=N DEBUG=N OPTIMIZED_CFLAGS=Y \
    BUILD_DIR="$BUILD_DIR/make" BIN_DIR="$BUILD_DIR/bin" \
    CC="$BASE/tools/roku-cc" STRIP="$BASE/tools/roku-strip" \
    SDL_CFLAGS="-I$SDL2_INC" \
    SDL_LFLAGS="-L$SDL2_LIB_DIR -lSDL2" \
    QBASEDIR="." \
    "$BUILD_DIR/bin/tyr-quake"

# Ensure e_flags soft-float (0x200 set, 0x400 clear) even if a crt object carried
# stale attributes.
python3 - "$BUILD_DIR/bin/tyr-quake" <<'PY'
import struct, sys
for p in sys.argv[1:]:
    with open(p, 'r+b') as f:
        d = bytearray(f.read())
        if d[:4] == b'\x7fELF' and d[4] == 1:
            old = struct.unpack_from('<I', d, 0x24)[0]
            new = (old & ~0x400) | 0x200
            if new != old:
                struct.pack_into('<I', d, 0x24, new)
                f.seek(0); f.write(d)
                print("soft-float tag patched: 0x%x -> 0x%x" % (old, new))
PY

chmod 755 "$BUILD_DIR/bin/tyr-quake"
cp -f "$BUILD_DIR/bin/tyr-quake" "$OUT/bin/quake"
cp -f "$SDL2_LIB" "$OUT/lib/libSDL2-2.0.so.0"
chmod 755 "$OUT/bin/quake"

echo
echo "==> ELF / ABI summary ($OUT/bin/quake)"
readelf -h "$OUT/bin/quake" | grep -E 'Class:|Machine:|Flags:'
readelf -l "$OUT/bin/quake" | grep -i 'interpreter'
readelf -d "$OUT/bin/quake" | grep -E 'NEEDED|RPATH|RUNPATH'
ls -lh "$OUT/bin/quake" "$OUT/lib/libSDL2-2.0.so.0"

echo
echo "==> Running check_abi.py"
TARGET_GLIBC_ROOT="$TV_GLIBC_ROOT" ROKU_SDL2_LIB_DIR="$SDL2_LIB_DIR" \
    python3 "$BASE/tools/check_abi.py" "$OUT/bin/quake"

if [ "$SKIP_QEMU" = 0 ] && command -v qemu-arm >/dev/null 2>&1; then
    echo
    echo "==> qemu-arm headless smoke tests"
    # qemu -L prefixes absolute guest paths, so use relative LD_LIBRARY_PATH from
    # the build/bin directory (Qt/TyrQuake RUNPATH $ORIGIN/../lib also finds
    # build/lib/libSDL2-2.0.so.0).
    ( cd "$BUILD_DIR/bin" && \
      LD_LIBRARY_PATH="$(realpath --relative-to=. "$SDL2_LIB_DIR")" \
      qemu-arm -L "$TV_GLIBC_ROOT" ./tyr-quake --help )
    echo "-- missing data dir (expect clear error, rc=1) --"
    set +e
    ( cd "$BUILD_DIR/bin" && \
      LD_LIBRARY_PATH="$(realpath --relative-to=. "$SDL2_LIB_DIR")" \
      qemu-arm -L "$TV_GLIBC_ROOT" ./tyr-quake -basedir /tmp/nope-quake-data -nomouse ) \
      >"$BUILD_DIR/qemu_missing_data.log" 2>&1
    _rc=$?
    set -e
    cat "$BUILD_DIR/qemu_missing_data.log" | tail -8
    echo "rc=$_rc"

    if [ -f "$BASE/data/id1/pak0.pak" ]; then
        echo "-- headless dedicated server: +map start +wait (shareware data) --"
        mkdir -p "$BUILD_DIR/qemu_home"
        set +e
        ( cd "$BUILD_DIR/bin" && \
          TYRQUAKE_USERDIR="$BUILD_DIR/qemu_home" \
          LD_LIBRARY_PATH="$(realpath --relative-to=. "$SDL2_LIB_DIR")" \
          timeout 6 qemu-arm -L "$TV_GLIBC_ROOT" ./tyr-quake \
            -dedicated 8 -basedir "$BASE/data" +map start +wait \
            +echo QUAKE_MAP_START_OK +quit ) \
          >"$BUILD_DIR/qemu_dedicated.log" 2>&1
        _rc=$?
        set -e
        grep -v 'COM_CreatePath' "$BUILD_DIR/qemu_dedicated.log" | tail -12 || true
        if grep -q 'QUAKE_MAP_START_OK' "$BUILD_DIR/qemu_dedicated.log"; then
            echo "dedicated map-start smoke: OK (rc=$_rc)"
        else
            echo "WARN: dedicated map-start smoke did not reach QUAKE_MAP_START_OK" >&2
        fi
    else
        echo "data/id1/pak0.pak absent; skipping dedicated map smoke"
    fi
fi

echo
echo "==> Done. Artifacts:"
ls -lh "$OUT/bin/quake" "$OUT/lib/libSDL2-2.0.so.0"
