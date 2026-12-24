#!/bin/sh
# build.sh - compila o Miragem Privacy nativo (ARMv7 estatico) e o binario
# host de testes. Saida ARM: tools/miragem-privacy.arm (ao lado de tools/).
set -eu
HERE=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
ROOT=$(CDPATH= cd -- "$HERE/../.." && pwd)
OUT=${OUT:-$ROOT/tools/miragem-privacy.arm}
ARMEL_ROOT=${ARMEL_ROOT:-$ROOT/../brightscript-re/armel-root}
CC=${CC:-$ARMEL_ROOT/usr/bin/arm-linux-gnueabi-gcc-14}
SRC="$HERE/privacy_core.c $HERE/main.c"
CFLAGS_COMMON="-std=c99 -O2 -Wall -Wextra -Wno-unused-parameter"

mkdir -p "$(dirname "$OUT")"
if [ ! -x "$CC" ]; then
    echo "toolchain ausente: $CC (defina ARMEL_ROOT/CC)" >&2
    exit 1
fi
LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}:$ARMEL_ROOT/usr/lib/x86_64-linux-gnu" \
"$CC" --sysroot="$ARMEL_ROOT" \
    -B"$ARMEL_ROOT/usr/lib/gcc-cross/arm-linux-gnueabi/14" \
    -B"$ARMEL_ROOT/usr/libexec/gcc-cross/arm-linux-gnueabi/14" \
    -march=armv7-a -mfpu=vfpv3-d16 $CFLAGS_COMMON \
    -static -no-pie -s -o "$OUT" $SRC
echo "built $OUT"
ls -l "$OUT"
file "$OUT"
