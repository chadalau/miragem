#!/usr/bin/env bash
# deploy_tv.sh - envia runtime SDL2 Roku (lib, helper, demo, libDfb) para a TV
# em /tmp/miragem/sdl2 via shell root (porta 2222) + agente de upload (2323).
#
# Uso: ROKU_HOST=192.168.18.76 bash scripts/deploy_tv.sh
# Depois:
#   ssh root@$TV ... ou tools/tvcmd.py:
#   cd /tmp/miragem/sdl2/bin && ./sdl_demo --size 640x480
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$APP/../.." && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
DEST="${TV_DEST:-/tmp/miragem/sdl2}"
tv() { python3 "$REPO/tools/tvcmd.py" "$@" >/dev/null; }
put() { ROKU_HOST="$TV" python3 "$REPO/tools/tvput.py" "$1" "$2" >/dev/null || { echo "tvput falhou: $2" >&2; exit 1; }; }

[ -f "$APP/bin/sdl_demo" ] || { echo "rode ./build.sh primeiro" >&2; exit 1; }
echo "==> preparando $DEST na TV $TV"
tv "mkdir -p '$DEST/bin' '$DEST/lib' '$DEST/libDfb/directfb-1.4-2/systems' '$DEST/libDfb/directfb-1.4-2/wm'"
echo "==> enviando bin/lib"
put "$DEST/bin/sdl_demo" "$APP/bin/sdl_demo"
put "$DEST/bin/roku_display_helper" "$APP/bin/roku_display_helper"
put "$DEST/lib/libSDL2-2.0.so.0.3200.11" "$APP/lib/libSDL2-2.0.so.0.3200.11"
echo "==> enviando libDfb (DirectFB 1.4 system=roku)"
for f in $(cd "$APP/libDfb" && find . -type f | sort); do
    put "$DEST/libDfb/${f#./}" "$APP/libDfb/${f#./}"
done
tv "chmod 755 '$DEST/bin/'* '$DEST/lib/'*.so* '$DEST/libDfb/'*.so* '$DEST/libDfb/directfb-1.4-2/'*/*.so; cd '$DEST/lib' && ln -sf libSDL2-2.0.so.0.3200.11 libSDL2-2.0.so.0 && ln -sf libSDL2-2.0.so.0 libSDL2.so"
echo "==> OK: $DEST/bin/sdl_demo + $DEST/bin/roku_display_helper + $DEST/lib/libSDL2-2.0.so.0"
echo "    rode: cd $DEST/bin && ./sdl_demo --size 640x480"
