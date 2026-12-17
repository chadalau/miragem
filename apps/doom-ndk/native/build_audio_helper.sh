#!/usr/bin/env bash
# build_audio_helper.sh - recompila bin/doom_audio_helper (ELF dinâmico glibc
# ligado à libasound.so.2 do Roku). O binário pronto já está no repo.
# SYSROOT default /tmp/opencode/glibc-arm (libs glibc+libasound do TV e
# crt1/crti/crtn do libc6-dev-armhf-cross; ver native/build_input_helper.sh).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SYSROOT="${SYSROOT:-/tmp/opencode/glibc-arm}"
CROSS="${CROSS:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-gcc}"
CRT="$SYSROOT/root/usr/arm-linux-gnueabihf/lib"
OUT="${OUT:-$HERE/../bin/doom_audio_helper}"
"$CROSS" -O2 -fno-stack-protector -fno-pic -fno-pie -no-pie \
  "$CRT/crt1.o" "$CRT/crti.o" "$HERE/doom_audio_helper.c" "$CRT/crtn.o" \
  -nostdlib -Wl,--dynamic-linker=/lib/ld-linux.so.3 -Wl,-rpath,/lib:/usr/lib \
  -Wl,--allow-shlib-undefined -Wl,--no-as-needed \
  "$SYSROOT/lib/libasound.so.2" "$SYSROOT/lib/libm.so.6" \
  "$SYSROOT/lib/libc.so.6" "$SYSROOT/lib/libgcc_s.so.1" \
  "$SYSROOT/lib/libpthread.so.0" "$SYSROOT/lib/librt.so.1" \
  "$SYSROOT/lib/libdl.so.2" "$SYSROOT/lib/ld-linux.so.3" -o "$OUT"
ls -la "$OUT"
