#!/usr/bin/env bash
# screen_record.sh - grava video (espelho LZ4) + AUDIO da TV (ALSA hw:0,1 via
# chroot Alpine no pendrive) num MP4 sincronizado, usando ffmpeg no PC.
#
#   ROKU_HOST=192.168.18.76 bash tools/screen_record.sh saida.mp4 --duration 30
#   (opcoes extras sao repassadas ao screen.sh start --record, ex.: --fps 30)
#
# Requer root na TV (2222) para o chroot/ALSA e o agente 2323 (upload/fetch).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
[ "$#" -ge 1 ] || { echo "uso: $0 saida.mp4 [--duration S ...]" >&2; exit 2; }
OUT="$1"; shift
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
VTMP="/tmp/opencode/miragem_video_$$.mp4"
ATMP="/tmp/opencode/miragem_audio_$$.wav"
SYNC="/tmp/opencode/miragem_sync_$$"
mkdir -p /tmp/opencode
port_open() { timeout 1 bash -c "echo > /dev/tcp/$TV/$1" 2>/dev/null; }
tv() { python3 "$HERE/tvcmd.py" "$1" 2>/dev/null; }

AUDIO_OK=0; MOUNTED=0
if port_open 2222 && tv 'id' | tr -d '\r' | grep -q 'uid=0'; then
  # monta o chroot Alpine (se ja estiver montado, reutiliza)
  RES="$(tv '
M=/tmp/alp; LOOP=/dev/loop30; IMG="/media/RW/ext1:/alpine/alpine.img"
mkdir -p $M
if grep -q " $M " /proc/mounts; then echo EXISTED; exit 0; fi
[ -f "$IMG" ] || { echo NOIMG; exit 0; }
[ -b $LOOP ] || mknod $LOOP b 7 30 2>/dev/null
CUR=$(cat /sys/block/loop30/loop/backing_file 2>/dev/null || true)
[ -z "$CUR" ] && losetup $LOOP "$IMG" 2>/dev/null
mount $LOOP $M 2>/dev/null && echo MOUNTED || echo MOUNTFAIL
')"
  case "$RES" in *MOUNTED*) MOUNTED=1; RES=OK;; *EXISTED*) RES=OK;; *) RES=NO;; esac
  if [ "$RES" = OK ]; then
    tv 'M=/tmp/alp; mkdir -p $M/dev $M/proc; grep -q " $M/dev " /proc/mounts || mount --bind /dev $M/dev 2>/dev/null; rm -f "$M/tmp/miragem_audio.wav" /tmp/miragem_audio.log; chroot $M /usr/bin/ffmpeg -hide_banner -loglevel warning -f alsa -i hw:0,1 -ac 2 -ar 48000 -c:a pcm_s16le -y /tmp/miragem_audio.wav </dev/null >/tmp/miragem_audio.log 2>&1 & echo $! > /tmp/miragem_audio.pid; echo AUDIO_STARTED' >/dev/null
    TAUDIO="$(date +%s.%N)"
    AUDIO_OK=1
    sleep 1
  fi
else
  echo "AVISO: sem root na TV (2222) - gravando somente video." >&2
fi

TVSCREEN_SYNC_FILE="$SYNC" bash "$HERE/screen.sh" start --record "$VTMP" "$@" || { echo "ERRO na gravacao de video" >&2; [ "$AUDIO_OK" = 1 ] && tv 'kill $(cat /tmp/miragem_audio.pid 2>/dev/null) 2>/dev/null; true' >/dev/null; exit 1; }

if [ "$AUDIO_OK" = 1 ]; then
  tv 'P=$(cat /tmp/miragem_audio.pid 2>/dev/null); [ -n "$P" ] && kill -INT "$P" 2>/dev/null; sleep 1; [ -n "$P" ] && kill -9 "$P" 2>/dev/null; sleep 1; ls -l /tmp/alp/tmp/miragem_audio.wav 2>&1' >/dev/null
  if ! port_open 2323; then tv '(nohup /tmp/ra6 bind 2323 >/dev/null 2>&1 &); sleep 1' >/dev/null; fi
  if python3 "$HERE/tvget.py" /tmp/alp/tmp/miragem_audio.wav "$ATMP" >/dev/null 2>&1 && [ -s "$ATMP" ]; then
    VDUR="$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$VTMP" 2>/dev/null || echo 0)"
    ADUR="$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$ATMP" 2>/dev/null || echo 0)"
    VSTART="$(sed -n '1p' "$SYNC" 2>/dev/null || echo 0)"
    LEAD="$(python3 - "$TAUDIO" "$VSTART" "$ADUR" "$VDUR" <<'PY'
import sys
ta=float(sys.argv[1]) - 0.10; vs=float(sys.argv[2]); ad=float(sys.argv[3]); vd=float(sys.argv[4])
lead = max(0.0, vs - ta)
if ad > 0 and lead > ad - 0.5: lead = max(0.0, ad - 0.5)
# alinha o fim se o audio tiver sobrado muito
lead = min(lead, max(0.0, ad - vd) if ad > vd else lead)
print("%.3f" % lead)
PY
)"
    ffmpeg -hide_banner -loglevel error -y -i "$VTMP" -ss "$LEAD" -i "$ATMP" -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -shortest -movflags +faststart "$OUT" \
      && echo "gravado AV: $OUT (video ${VDUR}s, audio ${ADUR}s, trim ${LEAD}s)" \
      || { echo "AVISO: falha ao muxar audio; salvando so video." >&2; cp -f "$VTMP" "$OUT"; }
  else
    echo "AVISO: captura de audio falhou; salvando somente video." >&2
    cp -f "$VTMP" "$OUT"
  fi
  tv 'M=/tmp/alp; rm -f "$M/tmp/miragem_audio.wav"; true' >/dev/null
  if [ "$MOUNTED" = 1 ]; then
    tv 'umount /tmp/alp/dev 2>/dev/null; umount /tmp/alp 2>/dev/null; losetup -d /dev/loop30 2>/dev/null; true' >/dev/null
  fi
  rm -f "$ATMP"
else
  cp -f "$VTMP" "$OUT"
fi
rm -f "$VTMP" "$SYNC"
ls -lh "$OUT"
