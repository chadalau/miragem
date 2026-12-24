#!/usr/bin/env bash
# install_manager.sh - instala/atualiza o gerenciador (miragemd), o srpatch e
# o servidor SSH (Dropbear/porta 22) na TV, com root ativo (SSH ou legado 2222),
# e deixa srpatch/binarios SSH persistidos em /nvram/miragem.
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
BOOTSTRAP=0
for _a in "$@"; do
    case "$_a" in --bootstrap) BOOTSTRAP=1;; esac
done
case "${MIRAGEM_BOOTSTRAP:-0}" in 1|true|yes|on) BOOTSTRAP=1;; esac
[ "${MIRAGEM_NO_BOOTSTRAP:-0}" = "1" ] && BOOTSTRAP=0
PLUGIN_POC="${MIRAGEM_PLUGIN_POC:-/home/teogabriel/roku-2/roku/analysis/plugin-poc}"
NATIVE_POC="${MIRAGEM_NATIVE_POC:-/home/teogabriel/roku-2/roku/analysis/native-poc}"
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

# 1) diretorios basicos (tvput/tvcmd escolhem SSH 22 ou fallback legado 2222/2323)
python3 "$HERE/tvcmd.py" "mkdir -p /tmp/miragem/zipapp/backup /tmp/miragem/dlna /tmp/miragem/www /tmp/miragem/store/packages /tmp/miragem/apps /tmp/miragem/bin /tmp/miragem/ssh/bin /tmp/miragem/ssh/home /nvram/miragem /nvram/miragem/ssh /nvram/miragem/apps/packages /nvram/miragem/apps/backups /nvram/miragem/store/packages /nvram/miragem/bin" >/dev/null 2>&1 || true

# 1b) SSH (Dropbear 22 + SCP/SFTP): envia/persiste binarios e chaves e sobe
if [ -f "$HERE/ssh_setup.sh" ]; then
    echo "== SSH (Dropbear) na TV"
    if ! ROKU_HOST="$TV" bash "$HERE/ssh_setup.sh"; then
        echo "aviso: SSH nao configurou; seguindo com o transporte legado se disponivel"
    fi
fi
python3 "$HERE/tvput.py" /tmp/miragemd "$MG" || { echo "ERRO: envio do miragemd"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/www/index.html "$REPO/app/manager.html" || { echo "ERRO: envio do manager.html"; exit 1; }
python3 "$HERE/tvput.py" /tmp/srpatch "$SR" || { echo "ERRO: envio do srpatch"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/mqfd "$MQFD" || { echo "ERRO: envio do mqfd"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/ecp "$ECP" || { echo "ERRO: envio do ecp"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/zipapp_apply.sh "$ZSH" || { echo "ERRO: envio do zipapp_apply.sh"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/dlna_apply.sh "$DSH" || { echo "ERRO: envio do dlna_apply.sh"; exit 1; }
python3 "$HERE/tvput.py" /tmp/miragem/fbserve "$FB" || { echo "ERRO: envio do fbserve"; exit 1; }
[ -f "$KJ" ] && python3 "$HERE/tvput.py" /tmp/miragem/kernels.json "$KJ" || true

# 2b) Loja/Apps: scripts, helpers ARM, indice e pacotes locais (se existirem)
APPS_SH="$HERE/apps.sh"
BOOT_SH="$HERE/miragem_bootstrap.sh"
STORE_IDX="$REPO/store/index.json"
if [ -f "$APPS_SH" ]; then
    python3 "$HERE/tvput.py" /tmp/miragem/apps.sh "$APPS_SH" || { echo "ERRO: envio do apps.sh"; exit 1; }
fi
if [ -f "$BOOT_SH" ]; then
    python3 "$HERE/tvput.py" /tmp/miragem/miragem_bootstrap.sh "$BOOT_SH" || { echo "ERRO: envio do miragem_bootstrap.sh"; exit 1; }
fi
if [ -f "$STORE_IDX" ]; then
    python3 "$HERE/tvput.py" /tmp/miragem/store/index.json "$STORE_IDX" || { echo "ERRO: envio do store/index.json"; exit 1; }
fi
put_opt() { # $1=remote $2=local
    [ -f "$2" ] || return 0
    python3 "$HERE/tvput.py" "$1" "$2" >/dev/null || echo "aviso: falha ao enviar $2"
}
for _n in patchtool pluglist attrdump; do
    put_opt "/tmp/miragem/bin/$_n" "$PLUGIN_POC/$_n"
done
for _n in procwrite ptraceput; do
    put_opt "/tmp/miragem/bin/$_n" "$NATIVE_POC/tools/$_n"
done
if [ -d "$REPO/store/packages" ]; then
    for _f in "$REPO"/store/packages/*.zip; do
        [ -f "$_f" ] || continue
        put_opt "/tmp/miragem/store/packages/${_f##*/}" "$_f"
    done
fi
for _pair in \
    "miragem-ndk.zip:$REPO/apps/miragem-ndk/dist/miragem-ndk.zip" \
    "miragem-roku.zip:$REPO/apps/miragem-roku/dist/miragem-roku.zip" \
    "doom_dev.zip:$REPO/apps/doom-ndk/doom_dev.zip"; do
    _name="${_pair%%:*}"
    _file="${_pair#*:}"
    if [ -f "$_file" ] && [ ! -f "$REPO/store/packages/$_name" ]; then
        put_opt "/tmp/miragem/store/packages/$_name" "$_file"
    fi
done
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
glv = t.get("ghostlock_version")
if glv not in (1, 2):
    legacy = (t.get("id") == "h536x-15.0.4.5537" and t.get("kernel") == "4.9.118" and "04E05537A" in str(t.get("build") or ""))
    glv = 1 if legacy else 2
print("format=1")
print("id=%s" % t.get("id", ""))
print("ghostlock_version=%d" % glv)
if glv == 2:
    sm = str(t.get("stamp_mode") or "v2").strip().lower()
    if sm not in ("classic", "v2"):
        raise SystemExit("stamp_mode invalido: %r" % sm)
    print("stamp_mode=%s" % sm)
print("model=%s" % t.get("model", ""))
print("model_ids=%s" % ",".join(str(x).strip().upper() for x in (t.get("model_ids") or [])))
print("model_numbers=%s" % ",".join(str(x).strip().upper() for x in (t.get("model_numbers") or [])))
print("model_names=%s" % ",".join(str(x).strip().upper() for x in (t.get("model_names") or [])))
print("hw_models=%s" % ",".join(str(x).strip().upper() for x in (t.get("hw_models") or [])))
print("build=%s" % t.get("build", ""))
print("build_suffix=%s" % (t.get("build_suffix") or (t.get("build", "").split(".", 1)[1] if "." in t.get("build", "") else t.get("build", ""))))
print("kernel=%s" % t.get("kernel", ""))
print("os=%s" % t.get("os", ""))
print("arch=%s" % t.get("arch", ""))
print("supported=%d" % (1 if sr else 0))
print("lock_optional=%d" % (1 if sr.get("lock_optional") else 0))
print("lock=%s" % sr.get("grsec_lock", ""))
if sr:
    print("grsec_block=%s" % sr.get("grsec_block", ""))
    print("grsec_lock=%s" % sr.get("grsec_lock", ""))
    keys = ["_stext","init_cred","tcp_wmem_data","__per_cpu_offset","runqueues","rq_curr","rq_idle","task_fs","task_nsproxy","task_real_cred","task_cred","fs_root","mnt_namespace_root","rb_erase","current_chrooted","page_offset","task_size","thread_size"]
    if glv == 2:
        keys += ["ghost_buf","init_task","init_fs","init_nsproxy","panic_on_oops"]
    for k in keys:
        if k in (t.get("offsets") or {}): print("%s=%s" % (k, t["offsets"][k]))
    print("apply=%s" % ",".join(sr.get("apply") or []))
    print("left_enabled=%s" % ",".join(sr.get("left_enabled") or []))
    for k,v in (sr.get("flags") or {}).items(): print("flag.%s=%s" % (k, v))
PYEOF
python3 "$HERE/tvput.py" /tmp/miragem/target.env "$TENV" || { rm -f "$TENV"; echo "ERRO: envio do target.env"; exit 1; }
rm -f "$TENV"

# 3) instala, persiste em /nvram, reinicia o miragemd
python3 "$HERE/tvcmd.py" '
set -e
mkdir -p /tmp/miragem /tmp/miragem/zipapp/backup /tmp/miragem/dlna /tmp/miragem/www /tmp/miragem/store/packages /tmp/miragem/apps /tmp/miragem/bin /nvram/miragem /nvram/miragem/apps/packages /nvram/miragem/apps/backups /nvram/miragem/store/packages /nvram/miragem/bin
cp -f /tmp/srpatch /nvram/miragem/srpatch.new && mv -f /nvram/miragem/srpatch.new /nvram/miragem/srpatch
cp -f /tmp/srpatch /tmp/miragem/srpatch.new && chmod 755 /tmp/miragem/srpatch.new && mv -f /tmp/miragem/srpatch.new /tmp/miragem/srpatch
cp -f /tmp/miragemd /tmp/miragem/miragemd.new && chmod 755 /tmp/miragem/miragemd.new && mv -f /tmp/miragem/miragemd.new /tmp/miragem/miragemd
chmod 755 /tmp/srpatch /nvram/miragem/srpatch
chmod 644 /tmp/miragem/target.env /tmp/miragem/kernels.json 2>/dev/null
chmod 755 /tmp/miragem/mqfd /tmp/miragem/ecp /tmp/miragem/zipapp_apply.sh /tmp/miragem/dlna_apply.sh /tmp/miragem/fbserve
[ -f /tmp/miragem/apps.sh ] && { cp -f /tmp/miragem/apps.sh /nvram/miragem/apps.sh; chmod 755 /tmp/miragem/apps.sh /nvram/miragem/apps.sh; }
[ -f /tmp/miragem/miragem_bootstrap.sh ] && { cp -f /tmp/miragem/miragem_bootstrap.sh /nvram/miragem/miragem_bootstrap.sh; chmod 755 /tmp/miragem/miragem_bootstrap.sh /nvram/miragem/miragem_bootstrap.sh; }
[ -f /tmp/miragem/store/index.json ] && { cp -f /tmp/miragem/store/index.json /nvram/miragem/store/index.json; chmod 644 /tmp/miragem/store/index.json /nvram/miragem/store/index.json; }
for n in patchtool pluglist attrdump procwrite ptraceput; do
  if [ -f /tmp/miragem/bin/$n ]; then cp -f /tmp/miragem/bin/$n /nvram/miragem/bin/$n; chmod 755 /nvram/miragem/bin/$n; fi
done
for z in /tmp/miragem/store/packages/*.zip; do
  [ -f "$z" ] || continue
  cp -f "$z" /nvram/miragem/store/packages/ 2>/dev/null || true
  chmod 644 "/nvram/miragem/store/packages/${z##*/}" 2>/dev/null || true
done
# Loja de apps dentro do gerenciador: garante o repo Miragem Apps no repos.conf
# (migra o default antigo do repo miragem; preserva repos customizados)
REPOS=/nvram/miragem/store/repos.conf
NEWURL="https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json"
mkdir -p /nvram/miragem/store
if [ -f "$REPOS" ]; then
  if ! grep -q "miragem-apps/main/index.json" "$REPOS" 2>/dev/null; then
    grep -v "raw.githubusercontent.com/teogabrielofc/miragem/main/store/index.json" "$REPOS" > "$REPOS.tmp" 2>/dev/null || true
    mv -f "$REPOS.tmp" "$REPOS" 2>/dev/null || rm -f "$REPOS.tmp"
    printf "\n1|Miragem Apps|%s\n" "$NEWURL" >> "$REPOS"
  fi
else
  printf "1|Miragem Apps|%s\n" "$NEWURL" > "$REPOS"
fi
chmod 644 "$REPOS" 2>/dev/null || true
for p in /proc/[0-9]*; do c=$(cat $p/comm 2>/dev/null) || true; if [ "$c" = "miragemd" ]; then kill ${p#/proc/} 2>/dev/null || true; fi; done
sleep 1
nohup /tmp/miragem/miragemd -a 0.0.0.0 -p 8090 -d /tmp/miragem/www >/tmp/miragem/miragemd.log 2>&1 &
sleep 1
echo "-- instalado:"
ls -l /tmp/miragem/miragemd /tmp/srpatch /tmp/miragem/target.env /tmp/miragem/kernels.json /tmp/miragem/mqfd /tmp/miragem/ecp /tmp/miragem/fbserve
' || { echo "ERRO ao instalar na TV"; exit 1; }

# 4) relay ECP no PC (o ECP da TV recusa loopback; o helper da TV usa este
#    relay quando o launch local retorna 403)
ROKU_HOST="$TV" bash "$HERE/zipapp.sh" relay-bg || echo "aviso: relay ECP nao configurado (launch local pode dar 403)"

# 5) bootstrap opcional (MIRAGEM_BOOTSTRAP=1 ou --bootstrap): superroot +
#    manager + apps do registro. Nao roda por padrao para manter o fluxo antigo.
if [ "$BOOTSTRAP" = "1" ] && [ -f "$BOOT_SH" ]; then
    echo "== bootstrap automatico (superroot + apps)"
    ROKU_HOST="$TV" ROKU_TARGET="$TARGET" MIRAGEM_REPO="$REPO" MIRAGEM_NO_BOOTSTRAP=1 \
        bash "$BOOT_SH" || echo "aviso: miragem_bootstrap.sh retornou $?"
fi
echo "PRONTO: gerenciador na 127.0.0.1:8090 e srpatch persistido em /nvram/miragem"
