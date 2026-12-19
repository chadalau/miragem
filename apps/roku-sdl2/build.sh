#!/usr/bin/env bash
# build.sh - build idempotente da fundacao SDL2 Roku (H536X, OS 15.0.4.5537).
#
# Gera:
#   include/SDL2/                    headers do SDL2 (com SDL_config.h do build)
#   lib/libSDL2-2.0.so.0.3200.11     libSDL2.so soft-float (SONAME libSDL2-2.0.so.0)
#   lib/libSDL2-2.0.so.0, libSDL2.so symlinks
#   lib/libSDL2.a                    lib estatica soft-float
#   lib/pkgconfig/sdl2.pc            pkg-config (prefix = este diretorio)
#   bin/sdl2-config                  script relocavel (compativel com waf/autotools)
#   bin/roku_display_helper          helper DirectFB system=roku (soft-float)
#   bin/sdl_demo                     demo/teste (SDL2 + GLES2 + audio + input celular)
#   patches/sdl2-roku.patch          patch aplicado em ports/SDL (release-2.32.x)
#
# Requisitos (mesmos caminhos ja usados no projeto; sobrescreva por env):
#   TC_ROOT=/home/teogabriel/tc/armhf-glibc      toolchain Debian armhf GCC 14
#   TV_GLIBC_ROOT=/tmp/opencode/glibc-arm        glibc 2.38/libstdc++/libasound da TV
#   SDL_SRC=/home/teogabriel/roku-2/ports/SDL    fonte SDL2 (branch release-2.32.x)
#
# ABI: as libs do Roku sao soft-float (e_flags 0x05000200) e o ld-linux.so.3
# rejeita .so hard-float ("internal error") e chama libm/libc com ABI soft.
# Compilamos com -mfloat-abi=softfp (instrucoes VFP/NEON, convencao soft) via
# tools/roku-cc e linkamos contra as libs da TV; a saida sai soft-float 0x05000200.
set -euo pipefail

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$APP/../../.." && pwd)"
SDL_SRC="${SDL_SRC:-$ROOT_DIR/ports/SDL}"
BUILD_DIR="${BUILD_DIR:-$SDL_SRC/build-roku}"
TC_ROOT="${TC_ROOT:-/home/teogabriel/tc/armhf-glibc}"
TV_GLIBC_ROOT="${TV_GLIBC_ROOT:-/tmp/opencode/glibc-arm}"
JOBS="${JOBS:-$(nproc 2>/dev/null || echo 2)}"

say() { echo "==> $*"; }
die() { echo "ERRO: $*" >&2; exit 1; }

[ -d "$SDL_SRC/src/video/offscreen" ] || die "SDL_SRC invalido: $SDL_SRC"
[ -x "$TC_ROOT/usr/bin/arm-linux-gnueabihf-gcc" ] || die "toolchain nao encontrado em $TC_ROOT"
[ -f "$TV_GLIBC_ROOT/lib/libc.so.6" ] && [ -f "$TV_GLIBC_ROOT/lib/ld-linux.so.3" ] || \
    die "glibc da TV nao encontrada em $TV_GLIBC_ROOT (veja README)"

# ---------------------------------------------------------------------------
# 1. Dependencias de link (symlinks para as libs da TV + scripts do linker)
# ---------------------------------------------------------------------------
TVLIB="$APP/third_party/tvlib"
CRT="$APP/third_party/crt"
mkdir -p "$TVLIB" "$CRT" "$APP/third_party/alsa/include" "$APP/third_party/softfp-include/gnu"
for n in libc.so.6 libm.so.6 libdl.so.2 libpthread.so.0 librt.so.1 libgcc_s.so.1 ld-linux.so.3 libasound.so.2 libatomic.so.1; do
    [ -f "$TV_GLIBC_ROOT/lib/$n" ] && ln -sfn "$TV_GLIBC_ROOT/lib/$n" "$TVLIB/$n"
done
for pair in "libm.so:libm.so.6" "libdl.so:libdl.so.2" "libpthread.so:libpthread.so.0" \
            "librt.so:librt.so.1" "libgcc_s.so:libgcc_s.so.1" "libasound.so:libasound.so.2" "libatomic.so:libatomic.so.1"; do
    l="${pair%%:*}"; s="${pair##*:}"
    [ -e "$TVLIB/$s" ] && ln -sfn "$s" "$TVLIB/$l"
done
if [ -f "$TV_GLIBC_ROOT/usr/lib/libstdc++.so.6" ]; then
    ln -sfn "$TV_GLIBC_ROOT/usr/lib/libstdc++.so.6" "$TVLIB/libstdc++.so.6"
    ln -sfn "libstdc++.so.6" "$TVLIB/libstdc++.so"
fi
NONSHARED="$TV_GLIBC_ROOT/root/usr/arm-linux-gnueabihf/lib/libc_nonshared.a"
[ -f "$NONSHARED" ] || NONSHARED="$TC_ROOT/usr/arm-linux-gnueabihf/lib/libc_nonshared.a"
[ -f "$NONSHARED" ] || die "libc_nonshared.a nao encontrado"
ln -sfn "$NONSHARED" "$TVLIB/libc_nonshared.a"
rm -f "$TVLIB/libc.so"
cat > "$TVLIB/libc.so" <<'EOF'
/* GNU ld script: libc da TV + libc_nonshared (atexit) + ld-linux */
GROUP ( libc.so.6 libc_nonshared.a AS_NEEDED ( ld-linux.so.3 ) )
EOF
if [ ! -f "$CRT/crt1.o" ] || [ ! -f "$CRT/crtbeginS.o" ]; then
    say "gerando crt objects soft-float em $CRT"
    for f in crt1.o crti.o crtn.o; do
        cp "$TV_GLIBC_ROOT/root/usr/arm-linux-gnueabihf/lib/$f" "$CRT/$f"
        LD_LIBRARY_PATH="$TC_ROOT/usr/lib/x86_64-linux-gnu" \
            "$TC_ROOT/usr/bin/arm-linux-gnueabihf-objcopy" --remove-section=.ARM.attributes "$CRT/$f"
    done
    GCCDIR="$(LD_LIBRARY_PATH="$TC_ROOT/usr/lib/x86_64-linux-gnu" "$TC_ROOT/usr/bin/arm-linux-gnueabihf-gcc" --sysroot="$TC_ROOT" -print-file-name=crtbegin.o | xargs dirname)"
    for f in crtbegin.o crtend.o crtbeginS.o crtendS.o; do
        cp "$GCCDIR/$f" "$CRT/$f"
        LD_LIBRARY_PATH="$TC_ROOT/usr/lib/x86_64-linux-gnu" \
            "$TC_ROOT/usr/bin/arm-linux-gnueabihf-objcopy" --remove-section=.ARM.attributes "$CRT/$f"
    done
fi
if [ ! -f "$APP/third_party/softfp-include/gnu/stubs-soft.h" ]; then
    cp "$TC_ROOT/usr/arm-linux-gnueabihf/include/gnu/stubs-hard.h" \
       "$APP/third_party/softfp-include/gnu/stubs-soft.h"
fi
chmod +x "$APP/tools/roku-cc" "$APP/tools/roku-cxx" "$APP/tools/check_abi.py" "$APP/tools/gen_html.py"
export ROKU_TC_ROOT="$TC_ROOT"
export ROKU_TVLIB_DIR="$TVLIB"
export ROKU_CRT_DIR="$CRT"
export ROKU_SOFTFP_INC="$APP/third_party/softfp-include"

# ---------------------------------------------------------------------------
# 2. Patch no SDL2 (se ainda nao aplicado) + header HTML gerado
# ---------------------------------------------------------------------------
if ! grep -q "ROKU_Remote_Init" "$SDL_SRC/src/video/offscreen/SDL_offscreenvideo.c" 2>/dev/null; then
    say "aplicando patches/sdl2-roku.patch em $SDL_SRC"
    ( cd "$SDL_SRC" && patch -p1 --forward < "$APP/patches/sdl2-roku.patch" ) || die "falha ao aplicar patch no SDL"
fi
python3 "$APP/tools/gen_html.py" "$SDL_SRC/src/video/offscreen/SDL_roku_remote_html.h"

# ---------------------------------------------------------------------------
# 3. Configure + make do SDL2 (out-of-tree em $BUILD_DIR)
# ---------------------------------------------------------------------------
export LD_LIBRARY_PATH="$TC_ROOT/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export CC="$APP/tools/roku-cc"
export AR="$TC_ROOT/usr/bin/arm-linux-gnueabihf-ar"
export RANLIB="$TC_ROOT/usr/bin/arm-linux-gnueabihf-ranlib"
export STRIP="$TC_ROOT/usr/bin/arm-linux-gnueabihf-strip"
export CFLAGS="-O2 -march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp -fPIC -fno-stack-protector"
export LDFLAGS=""
mkdir -p "$BUILD_DIR"
if [ ! -f "$BUILD_DIR/Makefile" ]; then
    say "configurando SDL2 (out-of-tree) em $BUILD_DIR"
    ( cd "$BUILD_DIR" && "$SDL_SRC/configure" --host=arm-linux-gnueabihf --build=x86_64-pc-linux-gnu \
        --prefix="$BUILD_DIR/install" --disable-rpath --enable-shared --enable-static \
        --enable-video-offscreen --disable-video-x11 --disable-video-wayland --disable-video-kmsdrm \
        --disable-video-directfb --enable-video-dummy --disable-video-rpi --disable-video-vivante \
        --disable-video-cocoa --disable-video-metal --disable-video-opengl --disable-video-vulkan \
        --enable-video-opengles --enable-video-opengles1 --enable-video-opengles2 \
        --enable-alsa --enable-alsa-shared --with-alsa-inc-prefix="$APP/third_party/alsa/include" \
        --disable-oss --disable-jack --disable-esd --disable-pipewire --disable-pulseaudio \
        --disable-arts --disable-nas --disable-sndio --disable-fusionsound --enable-diskaudio --enable-dummyaudio \
        --disable-hidapi --disable-sensor --disable-power --disable-haptic --disable-libudev --disable-dbus \
        --disable-ime --disable-ibus --disable-fcitx --enable-joystick --enable-joystick-virtual \
        > configure.log 2>&1 ) || { tail -40 "$BUILD_DIR/configure.log"; die "configure do SDL falhou"; }
fi
say "compilando SDL2 (make -j$JOBS)"
( cd "$BUILD_DIR" && make -j"$JOBS" > make.log 2>&1 ) || { grep -nE "error:|Error [0-9]" "$BUILD_DIR/make.log" | head -20; tail -25 "$BUILD_DIR/make.log"; die "make do SDL falhou"; }

# ---------------------------------------------------------------------------
# 4. Instalar layout de prefixo (include/SDL2, lib, bin/sdl2-config, pkgconfig)
# ---------------------------------------------------------------------------
say "instalando headers/libs em $APP"
mkdir -p "$APP/include/SDL2" "$APP/lib/pkgconfig" "$APP/bin" "$APP/share/aclocal"
cp -f "$SDL_SRC/include/"*.h "$APP/include/SDL2/"
cp -f "$BUILD_DIR/include/SDL_config.h" "$APP/include/SDL2/SDL_config.h"
cp -f "$BUILD_DIR/build/.libs/libSDL2-2.0.so.0.3200.11" "$APP/lib/libSDL2-2.0.so.0.3200.11"
ln -sfn libSDL2-2.0.so.0.3200.11 "$APP/lib/libSDL2-2.0.so.0"
ln -sfn libSDL2-2.0.so.0 "$APP/lib/libSDL2.so"
cp -f "$BUILD_DIR/build/.libs/libSDL2.a" "$APP/lib/libSDL2.a"
cp -f "$BUILD_DIR/sdl2-config" "$APP/bin/sdl2-config"
chmod 755 "$APP/bin/sdl2-config"
sed -e "s|^prefix=.*|prefix=$APP|" -e "s|^exec_prefix=.*|exec_prefix=$APP|" \
    "$BUILD_DIR/sdl2.pc" > "$APP/lib/pkgconfig/sdl2.pc"
cp -f "$SDL_SRC/sdl2.m4" "$APP/share/aclocal/sdl2.m4"

# ---------------------------------------------------------------------------
# 5. Helper DirectFB (system=roku) e demo/teste
# ---------------------------------------------------------------------------
say "compilando roku_display_helper"
mkdir -p "$APP/bin"
"$APP/tools/roku-cc" -O2 \
    -I"$APP/third_party/directfb/include" -I"$APP/third_party/directfb/lib" \
    "$APP/native/roku_display_helper.c" -o "$APP/bin/roku_display_helper" \
    -L"$APP/libDfb" -Wl,-rpath-link,"$APP/libDfb" -Wl,-rpath,'$ORIGIN/../libDfb' \
    -ldirectfb -ldirect -lfusion

say "compilando sdl_demo"
"$APP/tools/roku-cc" -O2 -I"$APP/include/SDL2" "$APP/test/sdl_demo.c" -o "$APP/bin/sdl_demo" \
    -L"$APP/lib" -lSDL2 -lm -Wl,-rpath,'$ORIGIN/../lib'

# ---------------------------------------------------------------------------
# 6. Validacao de ABI (soft-float 0x05000200 + GLIBC <= 2.38 + simbolos)
# ---------------------------------------------------------------------------
say "validando ABI"
python3 "$APP/tools/check_abi.py" \
    "$APP/lib/libSDL2-2.0.so.0.3200.11" "$APP/bin/sdl_demo" "$APP/bin/roku_display_helper"
echo
echo "BUILD OK:"
ls -l "$APP/lib/libSDL2-2.0.so.0.3200.11" "$APP/lib/libSDL2.a" "$APP/bin/roku_display_helper" "$APP/bin/sdl_demo" | awk '{print "  "$5" "$9}'
echo "  host build em: $(uname -m) | SDL_SRC=$SDL_SRC | BUILD_DIR=$BUILD_DIR"
