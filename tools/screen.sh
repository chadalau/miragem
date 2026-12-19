#!/usr/bin/env bash
# screen.sh - Miragem: espelha a tela da TV (fb1) no PC, tipo um "scrcpy".
#
#   ROKU_HOST=192.168.1.100 bash tools/screen.sh            # janela ao vivo
#   ROKU_HOST=192.168.1.100 bash tools/screen.sh shot tela.png
#   ROKU_HOST=192.168.1.100 bash tools/screen.sh start --record video.mp4
#   ROKU_HOST=192.168.1.100 bash tools/screen.sh stop
#
# Requer shell root na TV (SSH 22 com Dropbear ou legado 2222); o upload usa
# SCP/sftp (ou fallback 2323) via tools/tvput.py. O instalador/gerenciador
# (tools/install_manager.sh) sobe o SSH. fbserve.arm vai para /tmp/fbserve.
#
# A janela usa ffplay (se existir) ou Tk; --tk forca Tk, --scale N amplia.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
TV="${ROKU_HOST:?defina ROKU_HOST com o IP da TV}"
export ROKU_HOST="$TV"
PORT="${SCREEN_PORT:-2331}"
FPS="${SCREEN_FPS:-30}"
BIN="$HERE/fbserve.arm"
VIEWER="$HERE/tvscreen.py"
CMD="${1:-start}"
[ "$#" -gt 0 ] && shift
if [ "$CMD" = "shot" ]; then
    : "${SCREEN_BPP:=32}"
    : "${SCREEN_SCALE:=1}"
else
    : "${SCREEN_BPP:=16}"
    : "${SCREEN_SCALE:=2}"
fi
BPP="$SCREEN_BPP"
SCALE="$SCREEN_SCALE"
EXTRA=""
[ "$BPP" = "16" ] && EXTRA="-16"
LZ4="${SCREEN_LZ4:-1}"
[ "$LZ4" = "1" ] && EXTRA="$EXTRA -z"
[ "$SCALE" -gt 1 ] 2>/dev/null && EXTRA="$EXTRA -s $SCALE"

die() { echo "ERRO: $*" >&2; exit 1; }

have_root() {
    ROKU_HOST="$TV" python3 "$HERE/tvcmd.py" 'id' 2>/dev/null | tr -d '\r' | grep -q 'uid=0'
}

push_bin() {
    have_root || die "sem shell root na TV $TV (SSH 22/legado 2222): abra o instalador/root primeiro"
    [ -f "$BIN" ] || die "$BIN nao existe (compile com a toolchain ARM; veja docs/SCREEN.md)"
    ROKU_HOST="$TV" python3 "$HERE/tvput.py" /tmp/fbserve "$BIN" >/dev/null || die "envio do fbserve"
    ROKU_HOST="$TV" python3 "$HERE/tvcmd.py" 'chmod 755 /tmp/fbserve' >/dev/null 2>&1 || true
}

stop_tv() {
    python3 "$HERE/tvcmd.py" 'killall fbserve 2>/dev/null; sleep 0.2; killall -9 fbserve 2>/dev/null; true' >/dev/null 2>&1 || true
    sleep 0.2
}

start_tv() {  # $1 = flags extras (ex.: "-n 1")
    stop_tv
    python3 "$HERE/tvcmd.py" ": > /tmp/fbserve.log; nohup /tmp/fbserve -d /dev/fb1 -p $PORT -f $FPS $1 >>/tmp/fbserve.log 2>&1 & sleep 0.5; echo ok" >/dev/null 2>&1 || true
    # sem checar a porta com TCP: um connect vazio conta como "cliente" e,
    # no modo -n 1, o servidor sairia antes do viewer. O viewer tenta sozinho.
    sleep 0.8
}

case "$CMD" in
    start)
        push_bin
        start_tv "$EXTRA"
        LIVE_AUDIO="${SCREEN_AUDIO:-1}"
        case " $* " in *" --record "*|*" --shot "*) LIVE_AUDIO=0 ;; esac
        if [ "$LIVE_AUDIO" = "1" ]; then
            if bash "$HERE/screen_audio.sh" start; then :; else
                echo "aviso: audio ao vivo indisponivel (root/chroot/ALSA); seguindo so video" >&2
            fi
        fi
        echo "tvscreen: abrindo janela (Ctrl-C encerra; audio TV->PC=${LIVE_AUDIO}; --control para teclado)"
        trap 'bash "$HERE/screen_audio.sh" stop >/dev/null 2>&1 || true; stop_tv' EXIT INT TERM
        ROKU_HOST="$TV" SCREEN_PORT="$PORT" python3 "$VIEWER" --host "$TV" --port "$PORT" "$@"
        ;;
    shot)
        OUT="${1:-tela.png}"
        push_bin
        start_tv "-n 1 $EXTRA"
        ROKU_HOST="$TV" SCREEN_PORT="$PORT" python3 "$VIEWER" --host "$TV" --port "$PORT" --shot "$OUT"
        RC=$?
        stop_tv
        exit "$RC"
        ;;
    stop)
        bash "$HERE/screen_audio.sh" stop >/dev/null 2>&1 || true
        stop_tv
        echo "fbserve/audio encerrados na TV"
        ;;
    *)
        echo "uso: ROKU_HOST=IP $0 {start [--control] [--scale N] [--tk] [--record out.mp4 [--duration S]] | shot <png> | stop}" >&2
        echo "  SCREEN_BPP=16 · SCREEN_SCALE=2 (fast) · SCREEN_FPS=30 · SCREEN_LZ4=1 · SCREEN_AUDIO=1 (ao vivo) · SCREEN_PORT=2331" >&2
        exit 2
        ;;
esac
