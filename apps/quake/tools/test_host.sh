#!/usr/bin/env bash
# Optional host (x86_64) smoke test for the exact Roku sources.
# Uses host SDL2's offscreen driver + Mesa llvmpipe GLES2 (no Xvfb/root needed)
# and TyrQuake's software renderer.  Writes evidence/host_{start,menu,e1m1}.{log,png}.
#
# Requirements: host gcc, libSDL2 runtime (/lib/x86_64-linux-gnu/libSDL2-2.0.so.0),
# Mesa EGL/GLES2 (llvmpipe is fine), python3.  Does not touch any TV.
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDL2_INC="${SDL2_INC:-/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/include/SDL2}"
SDL2_HOST_LIB="${SDL2_HOST_LIB:-/lib/x86_64-linux-gnu/libSDL2-2.0.so.0}"
HOST_BUILD="$BASE/build/host"

[ -f "$SDL2_INC/SDL.h" ] || { echo "SDL2 headers missing at $SDL2_INC" >&2; exit 1; }
[ -f "$SDL2_HOST_LIB" ] || { echo "host libSDL2 missing at $SDL2_HOST_LIB" >&2; exit 1; }

echo "==> Building host TyrQuake (native gcc, Roku sources)"
make -C "$BASE/tyrquake" -j"$(nproc 2>/dev/null || echo 2)" \
    TARGET_OS=UNIX TARGET_UNIX=linux \
    VID_TARGET=sdl IN_TARGET=sdl SND_TARGET=sdl CD_TARGET=null \
    USE_X86_ASM=N DEBUG=N OPTIMIZED_CFLAGS=Y \
    BUILD_DIR="$HOST_BUILD/make" BIN_DIR="$HOST_BUILD/bin" \
    CC=gcc STRIP=true \
    SDL_CFLAGS="-I$SDL2_INC" \
    SDL_LFLAGS="$SDL2_HOST_LIB" \
    QBASEDIR=. \
    "$HOST_BUILD/bin/tyr-quake" >/dev/null

HOST_BIN="$HOST_BUILD/bin/tyr-quake"
mkdir -p "$BASE/evidence"

run_shot() {
    local name="$1" script="$2"
    local hd="/tmp/opencode/quake-host-$name"
    rm -rf "$hd"; mkdir -p "$hd/id1"
    printf '%s\n' "$script" > "$hd/id1/autoexec.cfg"
    set +e
    ( cd "$BASE" && timeout 6 script -q -c \
        "env SDL_VIDEODRIVER=offscreen TYRQUAKE_USERDIR=$hd $HOST_BIN -nosound -basedir ./data" \
        /dev/null ) > "$BASE/evidence/host_${name}.log" 2>&1
    set -e
    if [ ! -f "$hd/id1/quake00.tga" ]; then
        echo "ERROR: no screenshot for $name" >&2
        exit 1
    fi
    python3 - "$hd/id1/quake00.tga" "$BASE/evidence/host_${name}.png" <<'PY'
import sys, struct, zlib
d = open(sys.argv[1], 'rb').read()
w = int.from_bytes(d[12:14], 'little'); h = int.from_bytes(d[14:16], 'little')
assert d[2] == 2 and d[16] == 24
off = 18 + d[0]; pix = d[off:off + w*h*3]
rows = [pix[y*w*3:(y+1)*w*3] for y in range(h)]
if not (d[17] & 0x20): rows = rows[::-1]
outrows = []
for r in rows:
    rr = bytearray()
    for i in range(0, len(r), 3): rr += bytes((r[i+2], r[i+1], r[i]))
    outrows.append(bytes(rr))
raw = b''.join(b'\x00' + r for r in outrows)
def chunk(t, b):
    return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
png = (b'\x89PNG\r\n\x1a\n' +
       chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) +
       chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
open(sys.argv[2], 'wb').write(png)
print("wrote", sys.argv[2], w, "x", h)
PY
}

waits() { local i; for ((i=0; i<$1; i++)); do echo wait; done; }

run_shot start "$(printf 'wait\nwait\nmap start\n%s\nscreenshot\n%s\n' "$(waits 60)" "$(waits 600)")"
run_shot menu "$(printf 'wait\nwait\nmap start\n%s\ntogglemenu\n%s\nscreenshot\n%s\n' "$(waits 30)" "$(waits 10)" "$(waits 600)")"
run_shot e1m1 "$(printf 'wait\nwait\nmap e1m1\n%s\nscreenshot\n%s\n' "$(waits 60)" "$(waits 600)")"
echo "Host screenshots written under $BASE/evidence/"
