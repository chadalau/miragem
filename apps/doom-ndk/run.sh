#!/usr/bin/env bash
# run.sh - atalho automatico do Doom no canal dev:
#   1) sem root na TV (2222 fechada/nao-root) -> erro claro e sai (codigo 2);
#   2) com root: garante o pacote Doom no dev, aplica o patch GOT RAM-only se
#      necessario e lanca; se o patch ja estiver ativo, so lanca.
#   (o proprio app tambem mostra uma tela de erro se roNDK vier invalid)
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
REPO="$(cd "$HERE/../.." && pwd)"
port_open() { timeout 1 bash -c "echo > /dev/tcp/$TV/$1" 2>/dev/null; }
die() { echo "ERRO: $*" >&2; exit 2; }

port_open 2222 || die "sem root na TV ($TV:2222 fechada). Reative o root (Ginga/instalador) e rode de novo."
ID="$(python3 "$REPO/tools/tvcmd.py" 'id' 2>/dev/null | tr -d '\r' | grep -m1 'uid=0' || true)"
[ -n "$ID" ] || die "2222 aberta mas sem uid=0. Reative o root com superroot."
port_open 2323 || python3 "$REPO/tools/tvcmd.py" '(nohup /tmp/ra6 bind 2323 >/dev/null 2>&1 &); sleep 1' >/dev/null 2>&1 || true

if port_open 45679 && curl -s -m2 "http://$TV:45679/status" | grep -q '"ok":true'; then
    echo "Doom ja esta rodando no dev ($TV)."
    exit 0
fi

echo "root OK; verificando dev/patch e lancando Doom..."
exec bash "$HERE/apply.sh" apply dev
