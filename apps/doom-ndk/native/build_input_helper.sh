#!/usr/bin/env bash
# build_input_helper.sh - recompila bin/roku_input_helper (ELF dinamico glibc).
#
# O helper usa libRokuNDK.so (RokuInputContext_*) do proprio chroot do TV e
# precisa ser linkado contra as libs glibc do Roku. O binario pronto ja esta em
# bin/roku_input_helper; este script so e' necessario para recompilar.
#
# SYSROOT esperado (default /tmp/opencode/glibc-arm):
#   $SYSROOT/lib/{libc.so.6,libm.so.6,libdl.so.2,libpthread.so.0,librt.so.1,
#                 libgcc_s.so.1,ld-linux.so.3,libRokuNDK.so}
#   $SYSROOT/usr/lib/libstdc++.so.6
#   $SYSROOT/root/usr/arm-linux-gnueabihf/lib/{crt1.o,crti.o,crtn.o}
# (libs copiadas do TV em /lib e /usr/lib; crt1/crti/crtn do pacote Debian
#  libc6-dev-armhf-cross via `apt-get download` + `dpkg-deb -x`.)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SYSROOT="${SYSROOT:-/tmp/opencode/glibc-arm}"
CROSS="${CROSS:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-gcc}"
CRT="$SYSROOT/root/usr/arm-linux-gnueabihf/lib"
OUT="${OUT:-$HERE/../bin/roku_input_helper}"
"$CROSS" -O2 -fno-stack-protector -fno-pic -fno-pie -no-pie \
  "$CRT/crt1.o" "$CRT/crti.o" "$HERE/roku_input_helper.c" "$CRT/crtn.o" \
  -nostdlib -Wl,--dynamic-linker=/lib/ld-linux.so.3 -Wl,-rpath,/lib:/usr/lib \
  -Wl,--allow-shlib-undefined -Wl,--no-as-needed \
  "$SYSROOT/lib/libRokuNDK.so" "$SYSROOT/usr/lib/libstdc++.so.6" \
  "$SYSROOT/lib/libm.so.6" "$SYSROOT/lib/libc.so.6" \
  "$SYSROOT/lib/libgcc_s.so.1" "$SYSROOT/lib/libpthread.so.0" \
  "$SYSROOT/lib/librt.so.1" "$SYSROOT/lib/libdl.so.2" \
  "$SYSROOT/lib/ld-linux.so.3" -o "$OUT"
ls -la "$OUT"
