#!/usr/bin/env bash
# install_dev_channel.sh - deixa o Doom instalado como o canal dev persistente:
# substitui /nvram/incoming/dev.zip + metadata/hash (backup do original em
# /nvram/miragem/backup/dev-original). Nao altera LinkDB nem outros plugins.
# Requer root (2222) + agente 2323. O patch GOT do SdkLauncher continua sendo
# aplicado por sessao via apply.sh (dev nao tem attr m.ndk_app_path/whitelist).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
ZIP="${1:-$HERE/doom_dev.zip}"
[ -f "$ZIP" ] || { echo "ERRO: zip nao existe: $ZIP" >&2; exit 1; }
export ROKU_HOST="$TV"
port_open() { timeout 1 bash -c "echo > /dev/tcp/$TV/$1" 2>/dev/null; }
port_open 2222 || { echo "ERRO: root 2222 fechado" >&2; exit 1; }
if ! port_open 2323; then
  python3 "$REPO/tools/tvcmd.py" '(nohup /tmp/ra6 bind 2323 >/dev/null 2>&1 &); sleep 1' >/dev/null || true
  sleep 1
fi
port_open 2323 || { echo "ERRO: 2323 fechada" >&2; exit 1; }
NEWMD5="$(md5sum "$ZIP" | awk '{print $1}')"
echo "== enviando Doom dev ($(stat -c%s "$ZIP") bytes md5 $NEWMD5)"
python3 "$REPO/tools/tvput.py" /tmp/doom_dev_new.zip "$ZIP" >/dev/null
python3 "$REPO/tools/tvcmd.py" "
set -e
mkdir -p /nvram/miragem/backup/dev-original
if [ ! -f /nvram/miragem/backup/dev-original/dev.zip ]; then
  cp -a /nvram/incoming/dev.zip /nvram/incoming/dev.zip.info /nvram/incoming/dev.zip.info.md5 /nvram/incoming/dev.zip.metadata.json /nvram/miragem/backup/dev-original/ 2>/dev/null || true
fi
cp /tmp/doom_dev_new.zip /nvram/incoming/dev.zip.new
chown www-data:33 /nvram/incoming/dev.zip.new
chmod 644 /nvram/incoming/dev.zip.new
mv /nvram/incoming/dev.zip.new /nvram/incoming/dev.zip
printf '{\"archiveFilename\":\"sg_dev.zip\",\"hash\":\"$NEWMD5\"}' > /nvram/incoming/dev.zip.metadata.json
chown www-data:33 /nvram/incoming/dev.zip.metadata.json
chmod 644 /nvram/incoming/dev.zip.metadata.json
if [ -f /nvram/incoming/dev.zip.info ]; then
  md5sum /nvram/incoming/dev.zip.info | awk '{print \$1}' > /nvram/incoming/dev.zip.info.md5
  chown www-data:33 /nvram/incoming/dev.zip.info.md5
  chmod 644 /nvram/incoming/dev.zip.info.md5
fi
rm -f /tmp/doom_dev_new.zip
echo installed
ls -l /nvram/incoming/dev.zip*
cat /nvram/incoming/dev.zip.metadata.json; echo
md5sum /nvram/incoming/dev.zip
" 2>&1 | tail -12
