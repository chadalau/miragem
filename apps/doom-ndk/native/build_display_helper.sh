#!/usr/bin/env bash
# build_display_helper.sh - compila bin/doom_display_helper (ELF dinamico
# glibc ARM) ligado ao DirectFB 1.4 do pacote libDfb.
# Requer headers DirectFB 1.4.2 em DFB_SRC (ou DFB_INC) e sysroot glibc-arm.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/.." && pwd)"
SYSROOT="${SYSROOT:-/tmp/opencode/glibc-arm}"
DFB="${DFB:-$APP/libDfb}"
DFB_SRC="${DFB_SRC:-/tmp/opencode/dfb142/DirectFB-1.4.2}"
INC="${DFB_INC:-$DFB_SRC/include}"
LIBINC="${DFB_LIBINC:-$DFB_SRC/lib}"
CROSS="${CROSS:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-gcc}"
CRT="$SYSROOT/root/usr/arm-linux-gnueabihf/lib"
OUT="${OUT:-$APP/bin/doom_display_helper}"
[ -f "$INC/directfb.h" ] || { echo "faltando headers DirectFB em $INC (DFB_SRC/DFB_INC)"; exit 1; }
"$CROSS" -O2 -fno-stack-protector -fno-pic -fno-pie -no-pie \
  -I"$INC" -I"$LIBINC" \
  "$CRT/crt1.o" "$CRT/crti.o" "$HERE/doom_display_helper.c" "$CRT/crtn.o" \
  -nostdlib -Wl,--dynamic-linker=/lib/ld-linux.so.3 \
  -Wl,-rpath,/pkg_/libDfb:/lib:/usr/lib \
  -Wl,--allow-shlib-undefined -Wl,--no-as-needed \
  "$DFB/libdirectfb-1.4.so.2" "$DFB/libdirect-1.4.so.2" "$DFB/libfusion-1.4.so.2" \
  "$SYSROOT/usr/lib/libstdc++.so.6" "$SYSROOT/lib/libm.so.6" "$SYSROOT/lib/libc.so.6" \
  "$SYSROOT/lib/libgcc_s.so.1" "$SYSROOT/lib/libpthread.so.0" "$SYSROOT/lib/librt.so.1" \
  "$SYSROOT/lib/libdl.so.2" "$SYSROOT/lib/ld-linux.so.3" -o "$OUT"
ls -la "$OUT"
