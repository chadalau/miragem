#!/bin/sh
# xash_mount_watch.sh - (root, sessao) expoe o pendrive e /tmp/miragem no
# chroot de cada plugin dir do Xash3D.
# O sandbox NDK (chroot em /tmp/plugin/<dir>) nao tem /media; criamos
# bind mounts de /media e /tmp/miragem dentro do root do plugin (somente
# leitura para o app, via symlink /tmp/e1src -> /media/RW/ext1:).
# Roda como daemon root nesta sessao (nao persiste reboot; reaplique com
# apps/xash3d/apply.sh apos reativar root).
LOG=/tmp/miragem/xash_mount_watch.log
mkdir -p /tmp/miragem 2>/dev/null
chmod 1777 /tmp/miragem 2>/dev/null || true
ln -sfn "/media/RW/ext1:" /tmp/e1src
echo "[$(date '+%H:%M:%S')] xash_mount_watch start" >> "$LOG"
while :; do
    for d in /tmp/plugin/*; do
        [ -d "$d" ] || continue
        if [ -f "$d/pkg:/bin/xash3d_launcher" ] || [ -f "$d/pkg_/bin/xash3d_launcher" ]; then
            mkdir -p "$d/media" "$d/tmp/miragem" 2>/dev/null
            if ! grep -q " $d/media " /proc/self/mountinfo 2>/dev/null; then
                mount --bind /media "$d/media" 2>/dev/null
            fi
            if ! grep -q " $d/media/RW/ext1: " /proc/self/mountinfo 2>/dev/null; then
                mount --bind /tmp/e1src "$d/media/RW/ext1:" 2>/dev/null
            fi
            if ! grep -q " $d/media/ext1: " /proc/self/mountinfo 2>/dev/null; then
                mount --bind /tmp/e1src "$d/media/ext1:" 2>/dev/null
            fi
            if ! grep -q " $d/media/miragem " /proc/self/mountinfo 2>/dev/null; then
                mkdir -p "$d/media/miragem" 2>/dev/null
                mount --bind /tmp/miragem "$d/media/miragem" 2>/dev/null
            fi
            if ! grep -q " $d/tmp/miragem " /proc/self/mountinfo 2>/dev/null; then
                mount --bind /tmp/miragem "$d/tmp/miragem" 2>/dev/null
            fi
        fi
    done
    sleep 1
done
