#!/usr/bin/env bash
# build_native.sh - compila o app nativo Miragem (ARMv7 musl estatico).
# Nao toca a TV. Gera bin/miragem_ndk.
#
# Uso: bash native/build_native.sh
# Toolchain: ARMv7 musl (default ~/tc/arm-linux-musleabihf-cross),
#            override com CC=/caminho/arm-linux-musleabihf-gcc.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/.." && pwd)"
CC="${CC:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-gcc}"
STRIP="${STRIP:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-strip}"
OUT="${OUT:-$APP/bin/miragem_ndk}"

[ -x "$CC" ] || { echo "ERRO: toolchain musl ARM nao encontrada: $CC" >&2; exit 1; }
mkdir -p "$(dirname "$OUT")"
echo "CC=$CC OUT=$OUT"
nice -n 10 "$CC" -O2 -marm -static -no-pie -fno-stack-protector \
  -Wall -Wextra "$HERE/miragem_ndk.c" -o "$OUT"
if [ -x "$STRIP" ]; then "$STRIP" "$OUT" || true; fi
ls -la "$OUT"
