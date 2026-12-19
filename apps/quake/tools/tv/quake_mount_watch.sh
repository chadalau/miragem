#!/bin/sh
# quake_mount_watch.sh - (root, sessao) expoe /tmp/miragem no chroot do Quake NDK.
# O sandbox NDK roda em chroot /tmp/plugin/<dir>; /media fica visivel e e
# bindado de /tmp/miragem do host. O launcher prefere /media/miragem para
# logs/frames/config (visiveis em /tmp/miragem/quake*.log, sdl_*.log, frame).
LOG=/tmp/miragem/quake_mount_watch.log
mkdir -p /tmp/miragem/quake-home 2>/dev/null
chmod 1777 /tmp/miragem 2>/dev/null || true
chmod 777 /tmp/miragem/quake-home 2>/dev/null || true
echo "[$(date '+%H:%M:%S')] quake_mount_watch start" >> "$LOG"
while :; do
    for d in /tmp/plugin/*; do
        [ -d "$d" ] || continue
        if [ -f "$d/pkg:/bin/quake_launcher" ] || [ -f "$d/pkg_/bin/quake_launcher" ]; then
            mkdir -p "$d/media" 2>/dev/null
            if ! grep -q " $d/media/miragem " /proc/self/mountinfo 2>/dev/null; then
                mkdir -p "$d/media/miragem" 2>/dev/null
                if mount --bind /tmp/miragem "$d/media/miragem" 2>/dev/null; then
                    echo "[$(date '+%H:%M:%S')] bind $d/media/miragem -> /tmp/miragem" >> "$LOG"
                fi
            fi
            mkdir -p "$d/tmp/miragem" 2>/dev/null
            if ! grep -q " $d/tmp/miragem " /proc/self/mountinfo 2>/dev/null; then
                mount --bind /tmp/miragem "$d/tmp/miragem" 2>/dev/null
            fi
        fi
    done
    sleep 1
done
