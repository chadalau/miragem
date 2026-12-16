#!/usr/bin/env bash
# install_manager.sh - instala/atualiza o gerenciador (miragemd) e o srpatch
# na TV, com root ativo (porta 2222), e deixa o srpatch persistido em /nvram.
#
#   ROKU_HOST=192.168.1.100 bash tools/install_manager.sh
#   ROKU_TARGET=h536x-15.0.4.5537 (default)
#
# O srpatch fica em /nvram/miragem/srpatch (sobrevive ao reboot) e o miragemd
# restaura /tmp/srpatch no boot. Assim o botão Superroot funciona sem reenvio.
set -u
TV="${ROKU_HOST:?defina ROKU_HOST com o IP da TV}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
TARGET="${ROKU_TARGET:-h536x-15.0.4.5537}"
MG="$HERE/miragemd.arm"
SR="$REPO/payload/$TARGET/srpatch"
MQFD="$HERE/mqfd.arm"
ECP="$HERE/ecp.arm"
ZSH="$HERE/zipapp_apply.sh"
DSH="$HERE/dlna_apply.sh"
FB="$HERE/fbserve.arm"
KJ="$REPO/kernels.json"

[ -f "$MG" ] || { echo "ERRO: $MG nao existe"; exit 1; }
[ -f "$SR" ] || { echo "ERRO: $SR nao existe (rode tools/build.mjs)"; exit 1; }
[ -f "$MQFD" ] || { echo "ERRO: $MQFD nao existe"; exit 1; }
[ -f "$ECP" ] || { echo "ERRO: $ECP nao existe"; exit 1; }
[ -f "$FB" ] || { echo "ERRO: $FB nao existe"; exit 1; }

export ROKU_HOST="$TV"
echo "== TV $TV · alvo $TARGET"

# 1) agente 2323 (o tvput usa; precisa de root na 2222)
python3 "$HERE/tvcmd.py" "/tmp/ra6 bind 2323 >/dev/null 2>&1 &" >/dev/null 2>&1 || true
sleep 1

# 2) envia os binarios (o diretorio precisa existir antes do tvput)
python3 "$HERE/tvcmd.py" "mkdir -p /tmp/miragem/zipapp/backup /tmp/miragem/dlna /tmp/miragem/www" >/dev/null 2>&1 || true
python3 "$HERE/tvput.py" /tmp/miragemd "$MG" || { echo "ERRO: envio do miragemd"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/www/index.html "$REPO/app/manager.html" || { echo "ERRO: envio do manager.html"; exit 1; }
python3 "$HERE/tvput.py" /tmp/srpatch "$SR" || { echo "ERRO: envio do srpatch"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/mqfd "$MQFD" || { echo "ERRO: envio do mqfd"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/ecp "$ECP" || { echo "ERRO: envio do ecp"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/zipapp_apply.sh "$ZSH" || { echo "ERRO: envio do zipapp_apply.sh"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/dlna_apply.sh "$DSH" || { echo "ERRO: envio do dlna_apply.sh"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/fbserve "$FB" || { echo "ERRO: envio do fbserve"; exit 1; }
[ -f "$KJ" ] && python3 "$HERE/tvput.py" /tmp/miragem/kernels.json "$KJ" || true
TENV="$(mktemp)"
python3 - "$KJ" "$TARGET" > "$TENV" <<'PYEOF'
import json, sys
try:
    data = json.load(open(sys.argv[1]))
except Exception:
    data = {"targets": []}
tid = sys.argv[2]
t = next((x for x in data.get("targets", []) if x.get("id") == tid), None)
if not t:
    print("id=%s" % tid)
    print("supported=0")
    sys.exit(0)
sr = t.get("superroot") or {}
print("id=%s" % t.get("id", ""))
print("build=%s" % t.get("build", ""))
print("kernel=%s" % t.get("kernel", ""))
print("os=%s" % t.get("os", ""))
print("supported=%d" % (1 if sr else 0))
print("lock_optional=%d" % (1 if sr.get("lock_optional") else 0))
print("lock=%s" % sr.get("grsec_lock", ""))
PYEOF
python3 "$HERE/tvput.py" /tmp/miragem/target.env "$TENV" || { rm -f "$TENV"; echo "ERRO: envio do target.env"; exit 1; }
rm -f "$TENV"

# 3) instala, persiste em /nvram, reinicia o miragemd
python3 "$HERE/tvcmd.py" '
set -e
mkdir -p /tmp/miragem /tmp/miragem/zipapp/backup /tmp/miragem/dlna /nvram/miragem
cp /tmp/srpatch /nvram/miragem/srpatch
cp /tmp/srpatch /tmp/miragem/srpatch
cp /tmp/miragemd /tmp/miragem/miragemd
chmod 755 /tmp/miragem/miragemd /tmp/srpatch /nvram/miragem/srpatch
chmod 644 /tmp/miragem/target.env /tmp/miragem/kernels.json 2>/dev/null
chmod 755 /tmp/miragem/mqfd /tmp/miragem/ecp /tmp/miragem/zipapp_apply.sh /tmp/miragem/dlna_apply.sh /tmp/miragem/fbserve
for p in /proc/[0-9]*; do c=$(cat $p/comm 2>/dev/null); [ "$c" = "miragemd" ] && kill ${p#/proc/} 2>/dev/null; done
sleep 1
nohup /tmp/miragem/miragemd -a 0.0.0.0 -p 8090 -d /tmp/miragem/www >/tmp/miragem/miragemd.log 2>&1 &
sleep 1
echo "-- instalado:"
ls -l /tmp/miragem/miragemd /tmp/srpatch /tmp/miragem/target.env /tmp/miragem/kernels.json /tmp/miragem/mqfd /tmp/miragem/ecp /tmp/miragem/fbserve
' || { echo "ERRO ao instalar na TV"; exit 1; }

# 4) relay ECP no PC (o ECP da TV recusa loopback; o helper da TV usa este
#    relay quando o launch local retorna 403)
ROKU_HOST="$TV" bash "$HERE/zipapp.sh" relay-bg || echo "aviso: relay ECP nao configurado (launch local pode dar 403)"
echo "PRONTO: gerenciador na 127.0.0.1:8090 e srpatch persistido em /nvram/miragem"
