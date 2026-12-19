#!/usr/bin/env bash
# apply.sh - instala/reaplica o app Fruit Ninja NDK + watcher de mounts
# (root+superroot). Uso: ROKU_HOST=192.168.18.76 bash apps/fruitninja/apply.sh
#   - envia/inicia o daemon root fruitninja_mount_watch.sh (bind de /media,
#     /media/RW/ext1: e /tmp/miragem dentro de cada /tmp/plugin/<dir>);
#   - instala/reaplica via tools/apps.sh install fruitninja (auto escolhe slot
#     oculto seguro livre; nao toca doom/dev, xash3d, quake);
#   - restaura chmod 1777 de /tmp/miragem (o overlay watcher reseta para 755).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"

python3 "$REPO/tools/tvput.py" /tmp/fruitninja_mount_watch.sh "$HERE/fruitninja_mount_watch.sh" >/dev/null || {
    echo "tvput do fruitninja_mount_watch.sh falhou" >&2; exit 1; }
python3 "$REPO/tools/tvcmd.py" 'chmod 755 /tmp/fruitninja_mount_watch.sh; mkdir -p /tmp/miragem /tmp/miragem/fruitninja-home; chmod 1777 /tmp/miragem; chmod 777 /tmp/miragem/fruitninja-home; for p in /proc/[0-9]*; do c=$(tr "\0" " " < $p/cmdline 2>/dev/null); case "$c" in *fruitninja_mount_watch.sh*) kill ${p#/proc/} 2>/dev/null;; esac; done; /bin/busybox setsid /bin/sh /tmp/fruitninja_mount_watch.sh </dev/null >/dev/null 2>&1 & sleep 1; echo FRUITNINJA_MOUNT_WATCH_STARTED' >/dev/null

MIRAGEM_APP_PACKAGE="${MIRAGEM_APP_PACKAGE:-$HERE/dist/fruitninja.zip}" \
    bash "$REPO/tools/apps.sh" install fruitninja "${1:-}"
python3 "$REPO/tools/tvcmd.py" 'mkdir -p /tmp/miragem/fruitninja-home 2>/dev/null; chmod 1777 /tmp/miragem; chmod 777 /tmp/miragem/fruitninja-home; ls -ld /tmp/miragem /tmp/miragem/fruitninja-home' || true
