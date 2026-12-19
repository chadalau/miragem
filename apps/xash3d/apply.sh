#!/usr/bin/env bash
# apply.sh - (re)aplica o sandbox de dados do Xash3D/Roku NDK (root+superroot).
# Uso: ROKU_HOST=192.168.18.76 bash apps/xash3d/apply.sh
#   - inicia o daemon root xash_mount_watch.sh (bind de /media e /tmp/miragem
#     dentro de cada /tmp/plugin/<dir> do Xash3D);
#   - re-instala/reaplica o retag do app xash3d via tools/apps.sh install.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
python3 "$REPO/tools/tvput.py" /tmp/xash_mount_watch.sh "$HERE/xash_mount_watch.sh" >/dev/null || { echo "tvput watcher falhou" >&2; exit 1; }
python3 "$REPO/tools/tvcmd.py" 'chmod 755 /tmp/xash_mount_watch.sh; mkdir -p /tmp/miragem; chmod 1777 /tmp/miragem; for p in /proc/[0-9]*; do c=$(cat $p/cmdline 2>/dev/null | tr "\0" " "); case "$c" in *xash_mount_watch.sh*) kill ${p#/proc/} 2>/dev/null;; esac; done; /bin/busybox setsid /bin/sh /tmp/xash_mount_watch.sh </dev/null >/dev/null 2>&1 & sleep 1; echo MOUNT_WATCH_STARTED' >/dev/null
bash "$REPO/tools/apps.sh" install xash3d
python3 "$REPO/tools/tvcmd.py" 'chmod 1777 /tmp/miragem 2>/dev/null || true' >/dev/null
