#!/usr/bin/env bash
# revert_dev_channel.sh - restaura o canal dev original a partir do backup em
# /nvram/miragem/backup/dev-original (desfaz install_dev_channel.sh).
# A troca vale apos reiniciar a TV (o slot dev em memoria so recarrega no boot).
set -euo pipefail
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
python3 /home/teogabriel/roku-2/miragem-repo/tools/tvcmd.py '
set -e
B=/nvram/miragem/backup/dev-original
[ -f "$B/dev.zip" ] || { echo "ERRO: backup ausente em $B"; exit 1; }
cp -a "$B/dev.zip" /nvram/incoming/dev.zip.new
chown www-data:33 /nvram/incoming/dev.zip.new; chmod 644 /nvram/incoming/dev.zip.new
mv /nvram/incoming/dev.zip.new /nvram/incoming/dev.zip
if [ -f "$B/dev.zip.metadata.json" ]; then cp -a "$B/dev.zip.metadata.json" /nvram/incoming/dev.zip.metadata.json; fi
if [ -f "$B/dev.zip.info" ]; then cp -a "$B/dev.zip.info" /nvram/incoming/dev.zip.info; fi
if [ -f "$B/dev.zip.info.md5" ]; then cp -a "$B/dev.zip.info.md5" /nvram/incoming/dev.zip.info.md5; fi
chown www-data:33 /nvram/incoming/dev.zip* 2>/dev/null || true
chmod 644 /nvram/incoming/dev.zip* 2>/dev/null || true
md5sum /nvram/incoming/dev.zip
' 2>&1 | tail -8
echo "dev original restaurado em /nvram/incoming (reinicie a TV para o slot dev recarregar)."
