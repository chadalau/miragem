#!/bin/bash
# Offline link/ELF/smoke validation for the Roku NDK port WITHOUT the real
# SDL2 Roku library.
#
# Generates a throw-away static SDL2 stub (zero-return functions for every
# SDL_* symbol referenced by the already-compiled game objects), links the
# real ARM artifacts against libmali.so.0 + the TV glibc + the stub, then
# checks the ELF (softfp e_flags, PT_INTERP = /lib/ld-linux.so.3,
# GLIBC <= 2.38, GLIBCXX/CXXABI <= TV, symbol closure via check_abi.py)
# and finally runs `fruit-ninja --help` / missing-data diagnostics under
# qemu-arm with the TV libs.
#
# NOTE: kept as a FALLBACK for when the SDL2 Roku library is unavailable.
# Now that libSDL2-2.0.so.0 exists, tools/roku/build.sh links the real thing.
#
# This is a link/smoke test only. The stub does NOT implement video, audio,
# input or EGL -- a real device build needs the actual SDL2 Roku library.
#
# Usage:
#   bash tools/roku/linkcheck-stub.sh                  # separate build/roku-linkcheck tree
#   INPLACE=1 bash tools/roku/linkcheck-stub.sh        # reuse build/roku objects, restore afterwards
set -euo pipefail

PROJ="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD_DIR="${BUILD_DIR:-$PROJ/build/roku}"
INPLACE="${INPLACE:-0}"
if [ "$INPLACE" = "1" ]; then
    CHECK_DIR="$BUILD_DIR"
else
    CHECK_DIR="${CHECK_DIR:-$PROJ/build/roku-linkcheck}"
fi
STUB_DIR="${STUB_DIR:-$CHECK_DIR/stub-sdl2}"
ROKU_TC_ROOT="${ROKU_TC_ROOT:-/home/teogabriel/tc/armhf-glibc}"
ROKU_TV_SYSROOT="${ROKU_TV_SYSROOT:-/tmp/opencode/glibc-arm}"
ROKU_GL_LIB="${ROKU_GL_LIB:-$PROJ/../../gfx-dump/libmali.so.0}"
if [ -z "${ROKU_SDL2_INCLUDE_DIR:-}" ]; then
    if [ -f "$PROJ/../../miragem-repo/apps/roku-sdl2/include/SDL2/SDL.h" ]; then
        ROKU_SDL2_INCLUDE_DIR="$PROJ/../../miragem-repo/apps/roku-sdl2/include/SDL2"
    else
        ROKU_SDL2_INCLUDE_DIR="$PROJ/../SDL/include"
    fi
fi

if [ ! -f "$BUILD_DIR/CMakeCache.txt" ]; then
    echo "ERROR: compile-only build tree not found at $BUILD_DIR; run tools/roku/build.sh first." >&2
    exit 1
fi
if ! command -v "${CMAKE:-cmake}" >/dev/null 2>&1 &&
   [ -x /tmp/opencode/roku-venv/bin/cmake ]; then
    export PATH="/tmp/opencode/roku-venv/bin:$PATH"
fi
CMAKE="${CMAKE:-cmake}"
NINJA_BIN="$(command -v "${NINJA:-ninja}" 2>/dev/null || true)"
if [ -z "$NINJA_BIN" ] && [ -x /tmp/opencode/roku-venv/bin/ninja ]; then
    NINJA_BIN=/tmp/opencode/roku-venv/bin/ninja
fi

mkdir -p "$STUB_DIR"
OBJS=()
[ -f "$BUILD_DIR/libfruit-ninja-game.a" ] && OBJS+=("$BUILD_DIR/libfruit-ninja-game.a")
[ -f "$BUILD_DIR/src/engine/libmortar_engine.a" ] && OBJS+=("$BUILD_DIR/src/engine/libmortar_engine.a")
while IFS= read -r o; do OBJS+=("$o"); done < <(find "$BUILD_DIR/CMakeFiles/fn_roku_main.dir" "$BUILD_DIR/CMakeFiles/fruit-ninja.dir" -name '*.o' 2>/dev/null)
if [ "${#OBJS[@]}" -eq 0 ]; then
    echo "ERROR: no compiled game objects found in $BUILD_DIR" >&2
    exit 1
fi

SYMS="$(nm -u "${OBJS[@]}" 2>/dev/null | awk '{print $NF}' | sed 's/@.*//' | grep -E '^SDL_' | sort -u)"
if [ -z "$SYMS" ]; then
    echo "ERROR: no SDL_* undefined symbols found" >&2
    exit 1
fi
{
    echo "/* Auto-generated throw-away SDL2 link stub -- NOT a real SDL implementation. */"
    while IFS= read -r sym; do
        echo "long long ${sym}(void) { return 0; }"
    done <<< "$SYMS"
} > "$STUB_DIR/stub_sdl2.c"
echo "Generated SDL2 stub with $(echo "$SYMS" | wc -l) symbols: $STUB_DIR/stub_sdl2.c"

GCC_WRAP="$BUILD_DIR/roku-toolchain/arm-linux-gnueabihf-gcc"
AR_WRAP="$BUILD_DIR/roku-toolchain/arm-linux-gnueabihf-ar"
if [ ! -x "$GCC_WRAP" ]; then
    GCC_WRAP="$ROKU_TC_ROOT/usr/bin/arm-linux-gnueabihf-gcc"
    AR_WRAP="$ROKU_TC_ROOT/usr/bin/arm-linux-gnueabihf-ar"
fi
export LD_LIBRARY_PATH="$ROKU_TC_ROOT/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
# The generated toolchain wrapper adds --sysroot + -mfloat-abi=softfp + shim;
# passing --sysroot again is harmless.
"$GCC_WRAP" --sysroot="$ROKU_TC_ROOT" -O2 -c "$STUB_DIR/stub_sdl2.c" -o "$STUB_DIR/stub_sdl2.o"
"$AR_WRAP" rcs "$STUB_DIR/libSDL2.a" "$STUB_DIR/stub_sdl2.o"

if [ "$INPLACE" = "1" ]; then
    ORIG_SDL2_LIB="$(sed -n 's/^ROKU_SDL2_LIB:[^=]*=//p' "$BUILD_DIR/CMakeCache.txt" | head -1)"
    restore_build() {
        "$CMAKE" -S "$PROJ" -B "$CHECK_DIR" -DROKU_SDL2_LIB="$ORIG_SDL2_LIB" >/dev/null 2>&1 || true
        if [ -z "$ORIG_SDL2_LIB" ]; then
            rm -f "$CHECK_DIR/fruit-ninja"
        else
            "$CMAKE" --build "$CHECK_DIR" --target fruit-ninja -j"$(nproc)" >/dev/null 2>&1 || true
        fi
    }
    trap restore_build EXIT
    "$CMAKE" -S "$PROJ" -B "$CHECK_DIR" -DROKU_SDL2_LIB="$STUB_DIR/libSDL2.a" >/dev/null
else
    GEN_ARGS=()
    if [ -n "$NINJA_BIN" ]; then
        GEN_ARGS=(-G Ninja "-DCMAKE_MAKE_PROGRAM=$NINJA_BIN")
    fi
    EXTRA=()
    for _dep in tinyxml2 libwebp; do
        _upper="$(echo "$_dep" | tr '[:lower:]' '[:upper:]')"
        if [ -d "$BUILD_DIR/_deps/${_dep}-src" ]; then
            EXTRA+=("-DFETCHCONTENT_SOURCE_DIR_${_upper}=$BUILD_DIR/_deps/${_dep}-src")
        fi
    done
    "$CMAKE" -S "$PROJ" -B "$CHECK_DIR" "${GEN_ARGS[@]}" \
        -DCMAKE_TOOLCHAIN_FILE="$PROJ/tools/roku/roku.toolchain.cmake" \
        -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
        -DFRUIT_PLATFORM_ROKU=ON \
        -DFRUIT_GL_API=ES2 \
        -DFN_TTF_BACKEND=stb \
        -DFN_BUILD_TESTS=OFF \
        -DROKU_SDL2_INCLUDE_DIR="$ROKU_SDL2_INCLUDE_DIR" \
        -DROKU_SDL2_LIB="$STUB_DIR/libSDL2.a" \
        -DROKU_GL_LIB="$ROKU_GL_LIB" \
        "${EXTRA[@]}"
fi

"$CMAKE" --build "$CHECK_DIR" --target fruit-ninja -j"$(nproc)"

BIN="$CHECK_DIR/fruit-ninja"
echo
echo "== ELF checks ($BIN) =="
MAX_GLIBC="$(readelf --version-info "$BIN" | grep -o 'GLIBC_[0-9.]*' | sed 's/GLIBC_//' | sort -V | uniq | tail -1)"
echo "  size: $(stat -c%s "$BIN") bytes"
echo "  max GLIBC symbol version: $MAX_GLIBC"
printf '  interpreter: '; readelf -l "$BIN" | grep -i 'interpret' | sed 's/.*: //; s/]$//'
echo "  DT_NEEDED:"; readelf -d "$BIN" | sed -n 's/.*NEEDED.*\[\(.*\)\]/    \1/p'
# Note: softfp Roku links the TV's dynamic soft-float libstdc++.so.6
# (GLIBCXX <= 3.4.33), so a dynamic libstdc++ dependency is expected here;
# tools/roku/check_abi.py verifies the GLIBCXX/CXXABI versions and symbols.
if [ -f "$PROJ/tools/roku/check_abi.py" ]; then
    TARGET_GLIBC_ROOT="$ROKU_TV_SYSROOT" ROKU_GL_LIB_DIR="$(dirname "$ROKU_GL_LIB")" \
        python3 "$PROJ/tools/roku/check_abi.py" "$BIN" || exit 1
fi
if [ "$(printf '%s\n' "$MAX_GLIBC" "2.38" | sort -V | tail -1)" != "2.38" ]; then
    echo "ERROR: binary requires GLIBC > 2.38 (TV has 2.38)" >&2
    exit 1
fi
if command -v qemu-arm >/dev/null 2>&1; then
    echo
    echo "== qemu-arm smoke tests =="
    QEMU_LD="$ROKU_TV_SYSROOT"
    SDL2_REAL_DIR="$PROJ/../../miragem-repo/apps/roku-sdl2/lib"
    MALI_REAL_DIR="$(dirname "$(readlink -f "$ROKU_GL_LIB")")"
    QEMU_LD_PATH="$(realpath --relative-to="$CHECK_DIR" "$SDL2_REAL_DIR" 2>/dev/null || echo .)"
    QEMU_LD_PATH="$QEMU_LD_PATH:$(realpath --relative-to="$CHECK_DIR" "$MALI_REAL_DIR")"
    run_stub_qemu() {
        (cd "$CHECK_DIR" && LD_LIBRARY_PATH="$QEMU_LD_PATH" \
            qemu-arm -L "$QEMU_LD" ./fruit-ninja "$@")
    }
    echo "-- fruit-ninja --help --"
    run_stub_qemu --help
    echo "-- missing default Data dir (expect clear error, rc=1) --"
    set +e
    run_stub_qemu
    _rc=$?
    set -e
    echo "rc=$_rc"
    echo "-- env FN_DATA_DIR_OVERRIDE=/tmp/nope --"
    set +e
    FN_DATA_DIR_OVERRIDE=/tmp/nope run_stub_qemu
    _rc=$?
    set -e
    echo "rc=$_rc"
    echo "-- --data-dir /tmp/nope --"
    set +e
    run_stub_qemu --data-dir /tmp/nope
    _rc=$?
    set -e
    echo "rc=$_rc"
else
    echo "qemu-arm not installed; skipping runtime smoke test"
fi
