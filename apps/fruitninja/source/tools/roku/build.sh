#!/bin/bash
# Roku NDK build orchestration for Fruit Ninja (ARMv7 softfp ABI, glibc 2.38,
# SDL2 Roku shared library + GLES2 via libmali.so.0).
#
# CRITICAL ABI: Roku OS 15 ships glibc/libstdc++/libm/libgcc_s built for the
# SOFT-FLOAT calling convention (ELF e_flags 0x5000200). The toolchain
# (tools/roku/roku.toolchain.cmake) compiles everything with -mfloat-abi=softfp
# and links against the TV's soft-float shared libraries. A hard-float binary
# is rejected by Roku's ld-linux.so.3 and mis-calls libm/libc.
#
# Usage:
#   bash tools/roku/build.sh
#
# Environment overrides:
#   BUILD_DIR              CMake build tree                (default: <repo>/build/roku)
#   CLEAN                  1 = wipe BUILD_DIR before configure
#   ROKU_TC_ROOT           arm-linux-gnueabihf glibc toolchain root
#                                                          (default: /home/teogabriel/tc/armhf-glibc)
#   ROKU_TV_SYSROOT        TV glibc 2.38/libstdc++ libs root (default: /tmp/opencode/glibc-arm)
#   ROKU_SDL2_PREFIX       SDL2 Roku install prefix
#                          (default: <repo>/../../miragem-repo/apps/roku-sdl2)
#   ROKU_SDL2_INCLUDE_DIR  SDL2 headers                    (default: $ROKU_SDL2_PREFIX/include/SDL2)
#   ROKU_SDL2_LIB_DIR      directory searched for libSDL2*  (default: $ROKU_SDL2_PREFIX/lib)
#   ROKU_SDL2_LIB          explicit SDL2 Roku library       (default: auto, shared preferred:
#                                                           libSDL2-2.0.so.0; fallback libSDL2.a)
#   ROKU_GL_LIB            libmali.so.0 for GLES2/EGL link  (default: <repo>/../../gfx-dump/libmali.so.0)
#   FN_ROKU_DATA_DIR       compiled default USB Data dir    (default: /media/RW/ext1:/fruitninja/Data)
#   Python3_EXECUTABLE     host python for asset staging    (default: python3)
#   CMAKE / NINJA          cmake/ninja binaries (fallback: /tmp/opencode/roku-venv/bin)
set -euo pipefail

PROJ="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD_DIR="${BUILD_DIR:-$PROJ/build/roku}"
ROKU_TC_ROOT="${ROKU_TC_ROOT:-/home/teogabriel/tc/armhf-glibc}"
ROKU_TV_SYSROOT="${ROKU_TV_SYSROOT:-/tmp/opencode/glibc-arm}"
ROKU_SDL2_PREFIX="${ROKU_SDL2_PREFIX:-$PROJ/../../miragem-repo/apps/roku-sdl2}"
if [ -z "${ROKU_SDL2_INCLUDE_DIR:-}" ]; then
    if [ -f "$ROKU_SDL2_PREFIX/include/SDL2/SDL.h" ]; then
        ROKU_SDL2_INCLUDE_DIR="$ROKU_SDL2_PREFIX/include/SDL2"
    else
        ROKU_SDL2_INCLUDE_DIR="$PROJ/../SDL/include"
    fi
fi
ROKU_SDL2_LIB_DIR="${ROKU_SDL2_LIB_DIR:-$ROKU_SDL2_PREFIX/lib}"
ROKU_SDL2_LIB="${ROKU_SDL2_LIB:-}"
ROKU_GL_LIB="${ROKU_GL_LIB:-}"
FN_ROKU_DATA_DIR="${FN_ROKU_DATA_DIR:-/media/RW/ext1:/fruitninja/Data}"
Python3_EXECUTABLE="${Python3_EXECUTABLE:-$(command -v python3 || true)}"

# Local dev convenience: use the pip-installed cmake/ninja venv if the tools
# are not on PATH.
if ! command -v "${CMAKE:-cmake}" >/dev/null 2>&1 &&
   [ -x /tmp/opencode/roku-venv/bin/cmake ]; then
    export PATH="/tmp/opencode/roku-venv/bin:$PATH"
fi
CMAKE="${CMAKE:-cmake}"
NINJA="${NINJA:-ninja}"
command -v "$CMAKE" >/dev/null 2>&1 || {
    echo "ERROR: cmake not found. Install cmake+ninja (or pip install cmake ninja)." >&2; exit 1; }
NINJA_BIN="$(command -v "$NINJA" 2>/dev/null || true)"

if [ "${CLEAN:-0}" = "1" ]; then
    rm -rf "$BUILD_DIR"
elif [ -f "$BUILD_DIR/CMakeCache.txt" ] &&
     ! grep -q '^FN_ROKU_SOFTFP_ABI:' "$BUILD_DIR/CMakeCache.txt"; then
    echo "==> stale pre-softfp build tree detected; wiping $BUILD_DIR"
    rm -rf "$BUILD_DIR"
fi

if [ -z "$ROKU_GL_LIB" ]; then
    for _cand in "$PROJ/../../gfx-dump/libmali.so.0" "/lib/libmali.so.0"; do
        if [ -f "$_cand" ]; then ROKU_GL_LIB="$_cand"; break; fi
    done
fi
if [ -z "$ROKU_SDL2_LIB" ] && [ -d "$ROKU_SDL2_LIB_DIR" ]; then
    # Shared SDL2 first (DT_NEEDED libSDL2-2.0.so.0); static libSDL2.a fallback.
    for _name in libSDL2-2.0.so.0 libSDL2.so libSDL2.so.0 libSDL2-2.0.so \
                 libSDL2.a libSDL2_static.a libSDL2-2.0.a; do
        if [ -f "$ROKU_SDL2_LIB_DIR/$_name" ]; then
            ROKU_SDL2_LIB="$ROKU_SDL2_LIB_DIR/$_name"; break
        fi
    done
fi

export LD_LIBRARY_PATH="$ROKU_TC_ROOT/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

GEN_ARGS=()
if [ -n "$NINJA_BIN" ]; then
    GEN_ARGS=(-G Ninja "-DCMAKE_MAKE_PROGRAM=$NINJA_BIN")
fi

echo "== Fruit Ninja Roku NDK build (softfp ABI) =="
echo "  project:      $PROJ"
echo "  build dir:    $BUILD_DIR"
echo "  toolchain:    $ROKU_TC_ROOT"
echo "  TV libs:      $ROKU_TV_SYSROOT"
echo "  SDL2 headers: $ROKU_SDL2_INCLUDE_DIR"
echo "  SDL2 lib:     ${ROKU_SDL2_LIB:-<not found -- compile-only>}"
echo "  GL lib:       ${ROKU_GL_LIB:-<not found -- compile-only>}"
echo "  Python:       ${Python3_EXECUTABLE:-python3}"
echo

"$CMAKE" -S "$PROJ" -B "$BUILD_DIR" "${GEN_ARGS[@]}" \
    -DCMAKE_TOOLCHAIN_FILE="$PROJ/tools/roku/roku.toolchain.cmake" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DFRUIT_PLATFORM_ROKU=ON \
    -DFRUIT_GL_API=ES2 \
    -DFN_TTF_BACKEND=stb \
    -DFN_BUILD_TESTS=OFF \
    -DFN_ROKU_DATA_DIR="$FN_ROKU_DATA_DIR" \
    -DROKU_SDL2_INCLUDE_DIR="$ROKU_SDL2_INCLUDE_DIR" \
    -DROKU_SDL2_LIB_DIR="$ROKU_SDL2_LIB_DIR" \
    -DROKU_SDL2_LIB="$ROKU_SDL2_LIB" \
    -DROKU_GL_LIB="$ROKU_GL_LIB" \
    -DPython3_EXECUTABLE="${Python3_EXECUTABLE:-python3}"

if [ -n "$ROKU_SDL2_LIB" ]; then
    "$CMAKE" --build "$BUILD_DIR" --target fruit-ninja -j"$(nproc)"
else
    "$CMAKE" --build "$BUILD_DIR" --target fruit-ninja-game mortar_engine fn_roku_main -j"$(nproc)"
fi

echo
echo "== Artifacts =="
for f in "$BUILD_DIR/fruit-ninja" \
         "$BUILD_DIR/libfruit-ninja-game.a" \
         "$BUILD_DIR/src/engine/libmortar_engine.a" \
         "$BUILD_DIR/CMakeFiles/fn_roku_main.dir/src/mainSDL.cpp.o"; do
    if [ -f "$f" ]; then
        ls -la "$f"
    fi
done

if [ -f "$BUILD_DIR/fruit-ninja" ]; then
    echo
    echo "== ELF/ABI check (fruit-ninja) =="
    export LC_ALL=C
    echo "  size: $(stat -c%s "$BUILD_DIR/fruit-ninja") bytes"
    readelf -h "$BUILD_DIR/fruit-ninja" | grep -E 'Machine:|Flags:'
    printf '  interpreter: '; readelf -l "$BUILD_DIR/fruit-ninja" | grep -i 'interpret' | sed 's/.*: //; s/]$//'
    echo "  DT_NEEDED:"; readelf -d "$BUILD_DIR/fruit-ninja" | sed -n 's/.*NEEDED.*\[\(.*\)\]/    \1/p'
    readelf -d "$BUILD_DIR/fruit-ninja" | grep -E 'RPATH|RUNPATH' | sed 's/^/  /' || true
    TARGET_GLIBC_ROOT="$ROKU_TV_SYSROOT" \
    ROKU_SDL2_LIB_DIR="$(dirname "$(readlink -f "$ROKU_SDL2_LIB")")" \
    ROKU_GL_LIB_DIR="$(dirname "$(readlink -f "$ROKU_GL_LIB")")" \
    python3 "$PROJ/tools/roku/check_abi.py" "$BUILD_DIR/fruit-ninja"

    if command -v qemu-arm >/dev/null 2>&1; then
        echo
        echo "== qemu-arm smoke tests =="
        # qemu -L prefixes absolute guest paths; use a relative LD_LIBRARY_PATH
        # from BUILD_DIR so the guest loader finds the host SDL2 Roku .so.
        SDL2_LIB_REAL="$(readlink -f "$ROKU_SDL2_LIB")"
        SDL2_LIB_REAL_DIR="$(dirname "$SDL2_LIB_REAL")"
        QEMU_SDL_REL="$(realpath --relative-to="$BUILD_DIR" "$SDL2_LIB_REAL_DIR")"
        MALI_LIB_REAL="$(readlink -f "$ROKU_GL_LIB")"
        QEMU_MALI_REL="$(realpath --relative-to="$BUILD_DIR" "$(dirname "$MALI_LIB_REAL")")"
        QEMU_LD_PATH="$QEMU_SDL_REL:$QEMU_MALI_REL"
        run_qemu() {
            (cd "$BUILD_DIR" && \
             LD_LIBRARY_PATH="$QEMU_LD_PATH" qemu-arm -L "$ROKU_TV_SYSROOT" ./fruit-ninja "$@")
        }
        echo "-- --help --"
        run_qemu --help
        echo "-- missing default Data dir (expect clear error, rc=1) --"
        set +e
        run_qemu
        _rc=$?
        set -e
        echo "rc=$_rc"
        echo "-- --data-dir /tmp/nope --"
        set +e
        run_qemu --data-dir /tmp/nope
        _rc=$?
        set -e
        echo "rc=$_rc"
        echo "-- env FN_DATA_DIR_OVERRIDE=/tmp/nope --"
        set +e
        FN_DATA_DIR_OVERRIDE=/tmp/nope run_qemu
        _rc=$?
        set -e
        echo "rc=$_rc"
    fi
else
    echo
    echo "Compile-only build complete: SDL2 Roku library not present."
    echo "Next step: set ROKU_SDL2_LIB or ROKU_SDL2_LIB_DIR and re-run this script."
fi
