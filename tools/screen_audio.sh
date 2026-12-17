#!/usr/bin/env bash
# screen_audio.sh start|stop - espelha o audio da TV (ALSA hw:0,1 via chroot
# Alpine no pendrive) para tocar no PC. Usado por tools/screen.sh no modo ao
# vivo (para OBS capturar o audio do desktop junto com a janela do espelho).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
PORT="${SCREEN_AUDIO_PORT:-2390}"
TDIR="/tmp/opencode"; mkdir -p "$TDIR"
PIDF="$TDIR/tv_audio_pc.pid"; LOGF="$TDIR/tv_audio_pc.log"; MOUNTF="$TDIR/tv_audio_mounted"
port_open() { timeout 1 bash -c "echo > /dev/tcp/$TV/$1" 2>/dev/null; }
tv() { python3 "$HERE/tvcmd.py" "$1" 2>/dev/null; }
stop_all() {
  tv 'P=$(cat /tmp/miragem_audio_stream.pid 2>/dev/null); [ -n "$P" ] && kill -INT "$P" 2>/dev/null; sleep 1; [ -n "$P" ] && kill -9 "$P" 2>/dev/null; rm -f /tmp/miragem_audio_stream.pid; echo S' >/dev/null 2>&1 || true
  if [ -f "$MOUNTF" ]; then
    tv 'umount /tmp/alp/dev 2>/dev/null; umount /tmp/alp 2>/dev/null; losetup -d /dev/loop30 2>/dev/null; true' >/dev/null 2>&1 || true
    rm -f "$MOUNTF"
  fi
  if [ -f "$PIDF" ]; then
    P=$(cat "$PIDF" 2>/dev/null || true)
    [ -n "${P:-}" ] && kill "$P" 2>/dev/null || true
    rm -f "$PIDF"
  fi
  rm -f "$MOUNTF"
}
case "${1:-start}" in
  start)
    port_open 2222 || { echo "screen_audio: sem root na TV (2222); audio desligado" >&2; exit 1; }
    [ "$(tv 'id' | tr -d '\r' | grep -c 'uid=0')" -ge 1 ] || { echo "screen_audio: 2222 sem uid=0; audio desligado" >&2; exit 1; }
    PC_IP="${ROKU_PC_IP:-$(ip route get "$TV" 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)}"
    [ -n "$PC_IP" ] || { echo "screen_audio: IP do PC nao detectado" >&2; exit 1; }
    # PC receiver/player
    if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF" 2>/dev/null)" 2>/dev/null; then :; else
      nohup python3 "$HERE/tv_audio_pc.py" --port "$PORT" >"$LOGF" 2>&1 </dev/null &
      echo $! > "$PIDF"
      sleep 0.5
    fi
    # chroot Alpine + stream
    RES="$(tv '
M=/tmp/alp; LOOP=/dev/loop30; IMG="/media/RW/ext1:/alpine/alpine.img"
mkdir -p $M
if grep -q " $M " /proc/mounts; then echo EXISTED; else
  [ -f "$IMG" ] || { echo NOIMG; exit 0; }
  [ -b $LOOP ] || mknod $LOOP b 7 30 2>/dev/null
  CUR=$(cat /sys/block/loop30/loop/backing_file 2>/dev/null || true)
  [ -z "$CUR" ] && losetup $LOOP "$IMG" 2>/dev/null
  mount $LOOP $M 2>/dev/null && echo MOUNTED || echo MOUNTFAIL
fi
mkdir -p $M/dev $M/proc
grep -q " $M/dev " /proc/mounts || mount --bind /dev $M/dev 2>/dev/null
rm -f /tmp/miragem_audio_stream.pid
chroot $M /usr/bin/ffmpeg -hide_banner -loglevel error -f alsa -i hw:0,1 -ac 2 -ar 48000 -f s16le tcp://'"$PC_IP"':'"$PORT"' </dev/null >/tmp/miragem_audio_stream.log 2>&1 &
echo $! >/tmp/miragem_audio_stream.pid
echo STREAM_STARTED
')"
    case "$RES" in
      *MOUNTED*STREAM_STARTED*) echo 1 > "$MOUNTF";;
      *EXISTED*STREAM_STARTED*) ;;
      *) echo "screen_audio: falha ao iniciar stream ($RES)" >&2; stop_all; exit 1;;
    esac
    echo "audio: TV -> $PC_IP:$PORT (hw:0,1 48k stereo)" >&2
    ;;
  stop) stop_all ;;
  *) echo "uso: $0 start|stop" >&2; exit 2;;
esac
