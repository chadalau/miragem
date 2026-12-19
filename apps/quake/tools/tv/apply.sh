#!/usr/bin/env bash
# apply.sh - instala/reaplica o app Quake NDK + watcher de /tmp/miragem (root+superroot).
# Uso: ROKU_HOST=192.168.18.76 bash apps/quake/apply.sh [slot]
#   slot padrao: 696684 (tema oculto seguro "Hora magica: Outono", livre)
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
SLOT="${1:-${QUAKE_SLOT:-696684}}"
export ROKU_HOST="$TV"

# 1) envia/inicia o watcher de mount do /tmp/miragem para os plugin dirs do Quake
python3 "$REPO/tools/tvput.py" /tmp/quake_mount_watch.sh "$HERE/quake_mount_watch.sh" >/dev/null || {
    echo "tvput do quake_mount_watch.sh falhou" >&2; exit 1; }
python3 "$REPO/tools/tvcmd.py" 'chmod 755 /tmp/quake_mount_watch.sh; mkdir -p /tmp/miragem /tmp/miragem/quake-home; chmod 1777 /tmp/miragem; chmod 777 /tmp/miragem/quake-home; for p in /proc/[0-9]*; do c=$(tr "\0" " " < $p/cmdline 2>/dev/null); case "$c" in *quake_mount_watch.sh*) kill ${p#/proc/} 2>/dev/null;; esac; done; /bin/busybox setsid /bin/sh /tmp/quake_mount_watch.sh </dev/null >/dev/null 2>&1 & sleep 1; echo QUAKE_MOUNT_WATCHER_STARTED' >/dev/null

# 2) instala via apps.sh (auto escolhe slot oculto seguro; nao toca doom/xash)
MIRAGEM_APP_PACKAGE="${MIRAGEM_APP_PACKAGE:-$HERE/dist/quake.zip}" \
    bash "$REPO/tools/apps.sh" install quake "$SLOT"
# 3) o overlay watcher do apps.sh reseta /tmp/miragem para 755; devolve 1777
#    para o launcher (uid 500) gravar logs/frames no /tmp/miragem do host.
python3 "$REPO/tools/tvcmd.py" 'mkdir -p /tmp/miragem/quake-home 2>/dev/null; chmod 1777 /tmp/miragem; chmod 777 /tmp/miragem/quake-home; ls -ld /tmp/miragem /tmp/miragem/quake-home' || true
