#!/usr/bin/env bash
# Reproducible ARMv7 glibc build for Xash3D FWGS + HLSDK-portable on Roku.
#
# IMPORTANT ABI NOTE
#   The Roku H536X CPU is an ARMv7 Cortex-A55 (with VFP/NEON), but Roku OS's
#   glibc 2.38 / libstdc++ / libgcc_s (extracted in /tmp/opencode/glibc-arm)
#   are built with the SOFT-FLOAT ABI (ELF e_flags 0x5000200; float args are
#   passed in integer registers).  The cross toolchain's default hard-float
#   ABI (0x5000400) is rejected by Roku's ld-linux.so.3 for any shared object
#   ("internal error") and mis-calls libm/strtod/etc.  We therefore compile
#   everything with -mfloat-abi=softfp (VFP instructions, soft-float calling
#   convention = ABI compatible with Roku OS libraries), link directly
#   against the TV glibc 2.38 libs, and tag DSOs with soft-float e_flags.
#
# Usage:
#   ./build_arm.sh                    # build hlsdk + xash (reuse existing configure)
#   CLEAN=1 ./build_arm.sh            # wipe build/ dirs first
#   RECONFIGURE=1 ./build_arm.sh      # force waf configure
#   SDL2_PREFIX=/path ./build_arm.sh  # link xash against a specific SDL2 install
#                                     # (needs $SDL2_PREFIX/include/SDL2 and lib/libSDL2.so)
#   ALLOW_TEMP_SDL2=1 ./build_arm.sh  # if SDL2_PREFIX missing, build validation-only
#                                     # upstream SDL2 2.32.10 in /tmp/opencode/sdl2-temp
#   JOBS=2 ./build_arm.sh             # parallel compile jobs
#
# Environment overrides:
#   TC_ROOT=/home/teogabriel/tc/armhf-glibc   cross toolchain (GCC 14 + headers)
#   TV_GLIBC_ROOT=/tmp/opencode/glibc-arm      extracted Roku glibc 2.38 + libstdc++

set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TC_ROOT="${TC_ROOT:-/home/teogabriel/tc/armhf-glibc}"
TV_GLIBC_ROOT="${TV_GLIBC_ROOT:-/tmp/opencode/glibc-arm}"
WRAP_DIR="$BASE/toolchain"
SHIM_DIR="$WRAP_DIR/shim"
TVLIB_DIR="$WRAP_DIR/tvlib"
OUT="${OUT:-$BASE/artifacts}"
JOBS="${JOBS:-2}"
CLEAN="${CLEAN:-0}"
RECONFIGURE="${RECONFIGURE:-0}"
ALLOW_TEMP_SDL2="${ALLOW_TEMP_SDL2:-0}"
SDL2_PREFIX="${SDL2_PREFIX:-}"

die() { echo "ERROR: $*" >&2; exit 1; }

[ -x "$TC_ROOT/usr/bin/arm-linux-gnueabihf-gcc" ] || die "Toolchain not found in $TC_ROOT"
[ -f "$TV_GLIBC_ROOT/lib/libc.so.6" ] && [ -f "$TV_GLIBC_ROOT/lib/ld-linux.so.3" ] || \
    die "Roku glibc tree not found in $TV_GLIBC_ROOT (need lib/libc.so.6 and lib/ld-linux.so.3)"
mkdir -p "$WRAP_DIR" "$SHIM_DIR/gnu" "$TVLIB_DIR" "$OUT"

# --- soft-float header shim + TV library linker scripts ---------------------
INC="$TC_ROOT/usr/arm-linux-gnueabihf/include/gnu"
[ -f "$SHIM_DIR/gnu/stubs-soft.h" ] || cp -f "$INC/stubs-hard.h" "$SHIM_DIR/gnu/stubs-soft.h"
[ -f "$SHIM_DIR/gnu/lib-names-soft.h" ] || cp -f "$INC/lib-names-hard.h" "$SHIM_DIR/gnu/lib-names-soft.h"

LIBC_NONSHARED="$TC_ROOT/usr/arm-linux-gnueabihf/lib/libc_nonshared.a"
cat > "$TVLIB_DIR/libc.so" <<EOF
GROUP ( $TV_GLIBC_ROOT/lib/libc.so.6 $LIBC_NONSHARED AS_NEEDED ( $TV_GLIBC_ROOT/lib/ld-linux.so.3 ) )
EOF
for pair in "m:libm.so.6" "dl:libdl.so.2" "pthread:libpthread.so.0" "rt:librt.so.1" \
            "gcc_s:libgcc_s.so.1" "atomic:libatomic.so.1"; do
    lname="${pair%%:*}"; soname="${pair##*:}"
    [ -f "$TV_GLIBC_ROOT/lib/$soname" ] && echo "INPUT ( $TV_GLIBC_ROOT/lib/$soname )" > "$TVLIB_DIR/lib$lname.so"
done
[ -f "$TV_GLIBC_ROOT/usr/lib/libstdc++.so.6" ] && \
    echo "INPUT ( $TV_GLIBC_ROOT/usr/lib/libstdc++.so.6 )" > "$TVLIB_DIR/libstdc++.so"

# --- compiler/binutils wrappers --------------------------------------------
gen_wrapper() {
    local name="$1" tool="$2"
    cat > "$WRAP_DIR/$name" <<EOF
#!/bin/sh
ROOT="$TC_ROOT"
export LD_LIBRARY_PATH="\$ROOT/usr/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "\$ROOT/usr/bin/$tool" "\$@"
EOF
    chmod +x "$WRAP_DIR/$name"
}

gen_compiler_wrapper() {
    local name="$1" tool="$2"; shift 2
    local addlibs="$*"
    cat > "$WRAP_DIR/$name" <<EOF
#!/bin/sh
ROOT="$TC_ROOT"
TVS="$TV_GLIBC_ROOT"
TVLIB="$TVLIB_DIR"
SHIM="$SHIM_DIR"
export LD_LIBRARY_PATH="\$ROOT/usr/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
compile_only=0
shared=0
for a in "\$@"; do
    case "\$a" in
        -c|-E|-S|-M|-MM|-MD|-MMD|-print-file-name=*|-print-prog-name=*|-dumpmachine|-dumpversion) compile_only=1 ;;
        -shared) shared=1 ;;
    esac
done
common="--sysroot=\$ROOT -mfloat-abi=softfp -I\$SHIM"
if [ "\$compile_only" = 1 ]; then
    exec "\$ROOT/usr/bin/$tool" \$common "\$@"
fi
extra=""
if [ "\$shared" = 0 ]; then
    extra="-Wl,--dynamic-linker=/lib/ld-linux.so.3"
fi
exec "\$ROOT/usr/bin/$tool" \$common \$extra \
    -nodefaultlibs -L"\$TVLIB" -Wl,--no-warn-mismatch \
    -Wl,-rpath-link,"\$TVS/lib:\$TVS/usr/lib" \
    "\$@" $addlibs
EOF
    chmod +x "$WRAP_DIR/$name"
}

gen_compiler_wrapper arm-roku-gcc arm-linux-gnueabihf-gcc -latomic -lgcc_s -lm -lc
gen_compiler_wrapper arm-roku-g++ arm-linux-gnueabihf-g++ -lstdc++ -latomic -lgcc_s -lm -lc
gen_wrapper arm-roku-ar      arm-linux-gnueabihf-ar
gen_wrapper arm-roku-ranlib  arm-linux-gnueabihf-ranlib
gen_wrapper arm-roku-strip   arm-linux-gnueabihf-strip
gen_wrapper arm-roku-objdump arm-linux-gnueabihf-objdump
gen_wrapper arm-roku-objcopy arm-linux-gnueabihf-objcopy

export LD_LIBRARY_PATH="$TC_ROOT/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export CC="$WRAP_DIR/arm-roku-gcc"
export CXX="$WRAP_DIR/arm-roku-g++"
export AR="$WRAP_DIR/arm-roku-ar"
export RANLIB="$WRAP_DIR/arm-roku-ranlib"
export STRIP="$WRAP_DIR/arm-roku-strip"
export OBJDUMP="$WRAP_DIR/arm-roku-objdump"
export OBJCOPY="$WRAP_DIR/arm-roku-objcopy"

# --- tag ARM ELF files with soft-float ABI e_flags (0x...200) ---------------
# crt1/crtbegin/crtbeginS from the Debian armhf toolchain still carry
# Tag_ABI_VFP_args=VFP; we link with --no-warn-mismatch (they only pass
# ints/pointers to libc) and then clear EF_ARM_ABI_FLOAT_HARD on the output.
patch_elf_soft() {
    python3 - "$@" <<'PY'
import struct, sys
for p in sys.argv[1:]:
    try:
        with open(p, 'r+b') as f:
            d = bytearray(f.read())
            if len(d) < 0x28 or d[:4] != b'\x7fELF' or d[4] != 1:
                continue
            if struct.unpack_from('<H', d, 0x12)[0] != 40:  # EM_ARM
                continue
            old = struct.unpack_from('<I', d, 0x24)[0]
            new = (old & ~0x400) | 0x200
            if new != old:
                struct.pack_into('<I', d, 0x24, new)
                f.seek(0); f.write(d)
                print(f"  soft-float tag: {p} {old:#x} -> {new:#x}")
    except Exception as e:
        print(f"  WARN: could not patch {p}: {e}", file=sys.stderr)
PY
}

# --- HLSDK-portable ---------------------------------------------------------
build_hlsdk() {
    echo "==> Building hlsdk-portable (client_*.so + hl_*.so; softfp suffix is armv7l)"
    cd "$BASE/hlsdk-portable"
    [ "$CLEAN" = 1 ] && rm -rf build
    if [ "$RECONFIGURE" = 1 ] || [ ! -f build/c4che/_cache.py ]; then
        python3 ./waf configure -T release --disable-werror
    fi
    python3 ./waf build -j"$JOBS"
    install_hlsdk_artifacts
}

install_hlsdk_artifacts() {
    mkdir -p "$OUT/valve/cl_dlls" "$OUT/valve/dlls"
    # Softfp ABI makes build.h report XASH_ARM_SOFTFP => library suffix armv7l.
    # Do not hardcode the suffix; pick the produced client_*.so / hl_*.so.
    local client_src hl_src
    client_src="$(ls -1 "$BASE"/hlsdk-portable/build/cl_dll/client_*.so | head -1)"
    hl_src="$(ls -1 "$BASE"/hlsdk-portable/build/dlls/hl_*.so | head -1)"
    [ -f "$client_src" ] && [ -f "$hl_src" ] || die "HLSDK libraries not found in hlsdk-portable/build"
    cp -f "$client_src" "$OUT/valve/cl_dlls/$(basename "$client_src")"
    cp -f "$hl_src" "$OUT/valve/dlls/$(basename "$hl_src")"
    "$STRIP" --strip-unneeded "$OUT/valve/cl_dlls/$(basename "$client_src")" "$OUT/valve/dlls/$(basename "$hl_src")"
    patch_elf_soft "$OUT/valve/cl_dlls/$(basename "$client_src")" "$OUT/valve/dlls/$(basename "$hl_src")"
}

# --- Temporary validation-only SDL2 ----------------------------------------
build_temp_sdl2() {
    local prefix="$SDL2_PREFIX"
    local src="/tmp/opencode/sdl2-temp-src"
    local bld="/tmp/opencode/sdl2-temp-build"
    echo "==> Building temporary validation-only SDL2 2.32.10 (softfp) -> $prefix"
    if [ ! -f "$src/configure" ]; then
        rm -rf "$src"
        git clone --depth 1 --branch release-2.32.10 https://github.com/libsdl-org/SDL.git "$src"
    fi
    rm -rf "$bld" "$prefix"; mkdir -p "$bld" "$prefix"
    cd "$bld"
    "$src/configure" --host=arm-linux-gnueabihf --prefix="$prefix" \
        --disable-static --enable-shared \
        --disable-video-x11 --disable-video-wayland --disable-video-rpi \
        --disable-video-vivante --disable-video-kmsdrm --disable-video-directfb \
        --disable-video-dummy --disable-video-offscreen \
        --disable-video-opengl --disable-video-opengles --disable-video-opengles1 \
        --disable-video-opengles2 --disable-joystick --disable-haptic \
        --disable-sensor --disable-power --disable-filesystem --disable-libudev \
        --disable-dbus --disable-ime --disable-locale --disable-audio-alsa \
        --disable-audio-pulseaudio --disable-audio-jack --disable-audio-pipewire \
        --disable-audio-oss --disable-audio-arts --disable-audio-esd \
        --disable-audio-nas --disable-audio-sndio --disable-audio-fusionsound \
        > /tmp/opencode/sdl2-configure.log 2>&1 || { tail -40 /tmp/opencode/sdl2-configure.log; die "SDL2 configure failed"; }
    make -j"$JOBS" > /tmp/opencode/sdl2-make.log 2>&1 || { tail -40 /tmp/opencode/sdl2-make.log; die "SDL2 build failed"; }
    make install > /tmp/opencode/sdl2-install.log 2>&1
    patch_elf_soft "$prefix"/lib/libSDL2-2.0.so.0.*
}

resolve_sdl2() {
    if [ -n "$SDL2_PREFIX" ] && [ -f "$SDL2_PREFIX/lib/libSDL2.so" ]; then
        return 0
    fi
    if [ -z "$SDL2_PREFIX" ] && [ -f /tmp/opencode/sdl2-temp/lib/libSDL2.so ]; then
        SDL2_PREFIX=/tmp/opencode/sdl2-temp
        echo "==> Using existing validation SDL2 prefix: $SDL2_PREFIX"
        return 0
    fi
    if [ "$ALLOW_TEMP_SDL2" = 1 ]; then
        SDL2_PREFIX="${SDL2_PREFIX:-/tmp/opencode/sdl2-temp}"
        build_temp_sdl2
        return 0
    fi
    die "SDL2_PREFIX not set/found. Set SDL2_PREFIX=/path/to/sdl2 (with include/SDL2 and lib/libSDL2.so), e.g. the Roku SDL2 install when available; or ALLOW_TEMP_SDL2=1 to build a validation-only upstream SDL2 2.32.10."
}

# --- Xash3D FWGS ------------------------------------------------------------
build_xash() {
    resolve_sdl2
    echo "==> Building xash3d-fwgs (SDL2 + ref_gles3compat, bundled deps, stbtt)"
    cd "$BASE/xash3d-fwgs"
    [ "$CLEAN" = 1 ] && rm -rf build
    local stamp="$BASE/.xash_sdl2_prefix"
    if [ "$RECONFIGURE" = 1 ] || [ ! -f build/c4che/_cache.py ] || [ ! -f "$stamp" ] || [ "$(cat "$stamp" 2>/dev/null)" != "$SDL2_PREFIX" ]; then
        python3 ./waf configure -T release -s "$SDL2_PREFIX" \
            --disable-gl --enable-gles3compat \
            --enable-bundled-deps --enable-stbtt --disable-werror
        echo "$SDL2_PREFIX" > "$stamp"
    fi
    python3 ./waf build -j"$JOBS"
    rm -rf "$OUT"
    mkdir -p "$OUT"
    python3 ./waf install --destdir="$OUT"
    patch_elf_soft "$OUT"/*.so "$OUT/xash3d"
    install_hlsdk_artifacts
}

case "${1:-all}" in
    hlsdk) build_hlsdk ;;
    xash)  build_xash ;;
    all)   build_hlsdk; build_xash ;;
    *) die "Unknown target '$1' (use: hlsdk | xash | all)" ;;
esac

echo "==> Done. Artifacts in $OUT"
ls -lh "$OUT" "$OUT/valve/cl_dlls" "$OUT/valve/dlls" 2>/dev/null || true
