#!/bin/sh
# fruitninja_mount_watch.sh - (root, sessao) expoe o pendrive (/media/RW/ext1:)
# e /tmp/miragem no chroot de cada plugin dir do Fruit Ninja NDK.
# O sandbox NDK (chroot em /tmp/plugin/<dir>) nao tem /media e tem /tmp privado;
# criamos bind mounts de /media e /tmp/miragem dentro do root do plugin, via
# symlink /tmp/e1src -> /media/RW/ext1: (contorno para ':' no nome).
# Roda como daemon root nesta sessao (nao persiste reboot; reaplique com
# apps/fruitninja/apply.sh apos reativar root).
LOG=/tmp/miragem/fruitninja_mount_watch.log
mkdir -p /tmp/miragem/fruitninja-home 2>/dev/null
chmod 1777 /tmp/miragem 2>/dev/null || true
chmod 777 /tmp/miragem/fruitninja-home 2>/dev/null || true
ln -sfn "/media/RW/ext1:" /tmp/e1src
echo "[$(date '+%H:%M:%S')] fruitninja_mount_watch start" >> "$LOG"
while :; do
    for d in /tmp/plugin/*; do
        [ -d "$d" ] || continue
        if [ -f "$d/pkg:/bin/fruitninja_launcher" ] || [ -f "$d/pkg_/bin/fruitninja_launcher" ] || \
           [ -f "$d/pkg:/bin/fruit-ninja" ] || [ -f "$d/pkg_/bin/fruit-ninja" ]; then
            mkdir -p "$d/media/RW/ext1:" "$d/media/ext1:" "$d/media/miragem" "$d/tmp/miragem" 2>/dev/null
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
                mount --bind /tmp/miragem "$d/media/miragem" 2>/dev/null
            fi
            if ! grep -q " $d/tmp/miragem " /proc/self/mountinfo 2>/dev/null; then
                mount --bind /tmp/miragem "$d/tmp/miragem" 2>/dev/null
            fi
        fi
    done
    sleep 1
done
