#!/usr/bin/env bash
# ssh_setup.sh - instala/atualiza o servidor SSH (Dropbear) na TV e sobe na
# porta 22. Binarios e chaves ficam em /nvram/miragem/ssh (persistem entre
# sessoes; root continua sendo por boot).
#
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh            # instala/atualiza
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --ensure   # so se SSH nao estiver no ar
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --restart  # reinicia o Dropbear (via legado/raw)
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --password 'novasenha'
#   ROKU_SSH_PASSWORD='novasenha' ROKU_HOST=... bash tools/ssh_setup.sh
#
# Chaves publicas autorizadas (nenhuma chave privada vai para o repo/TV):
#   - ROKU_SSH_AUTHORIZED_KEYS=<arquivo> usa o arquivo inteiro; ou
#   - ROKU_SSH_PUBKEY=<arquivo ou linha chave> + ROKU_SSH_KEY=<privada> +
#     ~/.ssh/id_ed25519.pub, ~/.ssh/id_ecdsa.pub, ~/.ssh/id_rsa.pub.
# Senha root: hash SHA-512 persistido em /nvram/miragem/ssh/shadow; default
# 'miragem' na primeira instalacao. Use --password/ROKU_SSH_PASSWORD para trocar.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
TV="${ROKU_HOST:?defina ROKU_HOST com o IP da TV}"
export ROKU_HOST="$TV"
MODE=install
NEW_PW=""
PW_SET=0
if [ -n "${ROKU_SSH_PASSWORD+x}" ]; then
    NEW_PW="${ROKU_SSH_PASSWORD}"
    PW_SET=1
fi
while [ $# -gt 0 ]; do
    case "$1" in
        --ensure) MODE=ensure; shift ;;
        --restart) MODE=restart; shift ;;
        --force) MODE=install; shift ;;
        --password)
            [ $# -ge 2 ] || { echo "ssh_setup: --password precisa de um valor" >&2; exit 2; }
            NEW_PW="$2"; PW_SET=1; shift 2 ;;
        --password=*)
            NEW_PW="${1#--password=}"; PW_SET=1; shift ;;
        -h|--help) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "ssh_setup: opcao desconhecida $1" >&2; exit 2 ;;
    esac
done
if [ "$PW_SET" = 1 ] && [ -z "${NEW_PW:-}" ]; then
    echo "ssh_setup: senha vazia nao permitida" >&2; exit 2
fi

SSH_DIR="$HERE/ssh"
for f in "$SSH_DIR/dropbear.arm" "$SSH_DIR/dropbearkey.arm" \
         "$SSH_DIR/sftp-server.arm" "$SSH_DIR/scp.arm" "$SSH_DIR/cryptpw.arm" \
         "$SSH_DIR/start_ssh.sh" "$SSH_DIR/neofetch.sh"; do
    [ -f "$f" ] || { echo "ssh_setup: falta $f (rode tools/ssh/build_dropbear.sh)" >&2; exit 1; }
done

ssh_banner_up() {
    python3 - "$TV" "${ROKU_SSH_PORT:-22}" <<'PYEOF' >/dev/null 2>&1
import socket, sys
try:
    s = socket.create_connection((sys.argv[1], int(sys.argv[2])), timeout=2)
    s.settimeout(2)
    sys.exit(0 if s.recv(4).startswith(b"SSH-") else 1)
except Exception:
    sys.exit(1)
PYEOF
}

if [ "$MODE" = "ensure" ] && [ "$PW_SET" = 0 ]; then
    if ROKU_TRANSPORT=ssh python3 "$HERE/tvcmd.py" 'id' >/dev/null 2>&1 || ssh_banner_up; then
        echo "ssh: ja ativo em $TV:${ROKU_SSH_PORT:-22}"
        exit 0
    fi
fi

# tvput/tvcmd usam SSH se ja estiver de pe; senao caem no legado 2222/2323.
command -v python3 >/dev/null || { echo "ssh_setup: python3 ausente" >&2; exit 1; }
command -v ssh >/dev/null || { echo "ssh_setup: cliente OpenSSH (ssh/scp) ausente no PC" >&2; exit 1; }
command -v scp >/dev/null || { echo "ssh_setup: cliente scp ausente no PC" >&2; exit 1; }

echo "== preparando /nvram/miragem/ssh na TV $TV"
python3 "$HERE/tvcmd.py" 'mkdir -p /nvram/miragem/ssh /tmp/miragem/ssh/bin /tmp/miragem/ssh/home; chown 0:0 /nvram/miragem/ssh 2>/dev/null || true; chown 0:0 /tmp/miragem/ssh /tmp/miragem/ssh/bin /tmp/miragem/ssh/home 2>/dev/null || true; chmod 755 /nvram/miragem/ssh /tmp/miragem/ssh /tmp/miragem/ssh/bin /tmp/miragem/ssh/home 2>/dev/null || true' >/dev/null || {
    echo "ssh_setup: sem root/acesso a TV (2222 legado ou SSH na 22)" >&2; exit 1; }

put_retry() { # $1=remote $2=local
    local r="$1" l="$2" ok=0 i
    for i in 1 2 3; do
        if python3 "$HERE/tvput.py" "$r" "$l" >/dev/null 2>&1; then ok=1; break; fi
        sleep 1
    done
    [ "$ok" = 1 ] || { echo "ssh_setup: falha ao enviar $l -> $r" >&2; exit 1; }
}

# Binarios
put_retry /nvram/miragem/ssh/dropbear "$SSH_DIR/dropbear.arm"
put_retry /nvram/miragem/ssh/dropbearkey "$SSH_DIR/dropbearkey.arm"
put_retry /nvram/miragem/ssh/sftp-server "$SSH_DIR/sftp-server.arm"
put_retry /nvram/miragem/ssh/scp "$SSH_DIR/scp.arm"
put_retry /nvram/miragem/ssh/cryptpw "$SSH_DIR/cryptpw.arm"
put_retry /nvram/miragem/ssh/start.sh "$SSH_DIR/start_ssh.sh"
put_retry /nvram/miragem/ssh/neofetch "$SSH_DIR/neofetch.sh"
python3 "$HERE/tvcmd.py" 'chmod 755 /nvram/miragem/ssh/dropbear /nvram/miragem/ssh/dropbearkey /nvram/miragem/ssh/sftp-server /nvram/miragem/ssh/scp /nvram/miragem/ssh/cryptpw /nvram/miragem/ssh/start.sh /nvram/miragem/ssh/neofetch; chown 0:0 /nvram/miragem/ssh/* 2>/dev/null' >/dev/null || {
    echo "ssh_setup: falha ao ajustar permissoes no /nvram" >&2; exit 1; }

# authorized_keys: monta arquivo local (fora do repo) e envia
AK_TMP="$(mktemp "${TMPDIR:-/tmp}/miragem_ak.XXXXXX")"
SHADOW_TMP=""
trap 'rm -f "$AK_TMP" "$AK_TMP.clean" "${SHADOW_TMP:-}" "${SHADOW_TMP:-}.clean"' EXIT
if [ -n "${ROKU_SSH_AUTHORIZED_KEYS:-}" ]; then
    [ -f "$ROKU_SSH_AUTHORIZED_KEYS" ] || { echo "ssh_setup: ROKU_SSH_AUTHORIZED_KEYS nao existe" >&2; exit 1; }
    cat "$ROKU_SSH_AUTHORIZED_KEYS" >> "$AK_TMP"
else
    if [ -n "${ROKU_SSH_PUBKEY:-}" ]; then
        if [ -f "$ROKU_SSH_PUBKEY" ]; then cat "$ROKU_SSH_PUBKEY" >> "$AK_TMP"
        else printf '%s\n' "$ROKU_SSH_PUBKEY" >> "$AK_TMP"; fi
    fi
    if [ -n "${ROKU_SSH_KEY:-}" ] && [ -f "${ROKU_SSH_KEY}.pub" ]; then
        cat "${ROKU_SSH_KEY}.pub" >> "$AK_TMP"
    fi
    for _pub in "$HOME/.ssh/id_ed25519.pub" "$HOME/.ssh/id_ecdsa.pub" \
                "$HOME/.ssh/id_rsa.pub" "$HOME/.ssh/roku_root.pub"; do
        [ -f "$_pub" ] && cat "$_pub" >> "$AK_TMP"
    done
fi
# remove linhas vazias/comentarios e duplica; valida formato de chave publica
awk 'NF>=2 && $1 !~ /^#/ && ($1 ~ /^(ssh-|ecdsa-|sk-)/) {print}' "$AK_TMP" | sort -u > "$AK_TMP.clean"
mv -f "$AK_TMP.clean" "$AK_TMP"
AK_OK=1
if [ ! -s "$AK_TMP" ]; then
    echo "== aviso: nenhuma chave publica no PC; o SSH vai autenticar por senha" >&2
    echo "   (gere/use uma chave e rode de novo com ROKU_SSH_KEY=... ou ROKU_SSH_AUTHORIZED_KEYS=...)" >&2
    AK_OK=0
else
    put_retry /nvram/miragem/ssh/authorized_keys "$AK_TMP"
fi

# Senha root: gera hash $6$ no PC (openssl, fallback perl) e persiste shadow.
gen_pw_hash() {
    local pw="$1" salt="" h=""
    if command -v openssl >/dev/null 2>&1; then
        salt="$( (head -c 16 /dev/urandom 2>/dev/null || true) | base64 2>/dev/null | tr -dc 'A-Za-z0-9./' | cut -c1-16 )"
        [ "${#salt}" -ge 16 ] || salt="$(date +%s%N 2>/dev/null | sha256sum | cut -c1-16)"
        [ "${#salt}" -ge 16 ] || salt="miragemsalt123456"
        h="$(printf '%s' "$pw" | openssl passwd -6 -salt "$salt" -stdin 2>/dev/null || true)"
    fi
    if [ -z "$h" ] && command -v perl >/dev/null 2>&1; then
        h="$(perl -e 'my $pw=shift; my @c=("a".."z","A".."Z",0..9,".","/"); srand(time()^$$); my $s=""; $s.=$c[int(rand(@c))] for 1..16; my $h=crypt($pw, "\$6\$".$s); print $h if $h;' "$pw" 2>/dev/null || true)"
    fi
    [ -n "$h" ] || return 1
    printf '%s\n' "$h"
}

SHADOW_NEED=1
if [ "$PW_SET" = 0 ]; then
    if python3 "$HERE/tvcmd.py" 'test -s /nvram/miragem/ssh/shadow && echo MIRAGEM_SHADOW_OK' 2>/dev/null | grep -q MIRAGEM_SHADOW_OK; then
        SHADOW_NEED=0
    else
        NEW_PW="miragem"
    fi
fi
if [ "$SHADOW_NEED" = 1 ]; then
    HASH="$(gen_pw_hash "$NEW_PW")" || {
        echo "ssh_setup: falha ao gerar hash da senha (instale openssl ou perl no PC)" >&2; exit 1; }
    case "$HASH" in
        '$6$'*) : ;;
        *) echo "ssh_setup: hash de senha invalido" >&2; exit 1 ;;
    esac
    SHADOW_TMP="$(mktemp "${TMPDIR:-/tmp}/miragem_shadow.XXXXXX")"
    umask 077
    printf 'root:%s\n' "$HASH" > "$SHADOW_TMP"
    chmod 600 "$SHADOW_TMP"
    put_retry /nvram/miragem/ssh/shadow "$SHADOW_TMP"
    if [ "$PW_SET" = 1 ]; then
        echo "== senha root atualizada (hash SHA-512 em /nvram/miragem/ssh/shadow)"
    else
        echo "== senha root padrao instalada (default: miragem; troque com --password)"
    fi
else
    echo "== mantendo senha root existente em /nvram/miragem/ssh/shadow (use --password para trocar)"
fi
python3 "$HERE/tvcmd.py" '[ -f /nvram/miragem/ssh/authorized_keys ] && { chown 0:0 /nvram/miragem/ssh/authorized_keys 2>/dev/null; chmod 600 /nvram/miragem/ssh/authorized_keys; }; [ -f /nvram/miragem/ssh/shadow ] && { chown 0:0 /nvram/miragem/ssh/shadow 2>/dev/null; chmod 600 /nvram/miragem/ssh/shadow; }; chown 0:0 /nvram/miragem/ssh 2>/dev/null; chmod 755 /nvram/miragem/ssh' >/dev/null || exit 1

START_CMD="sh /nvram/miragem/ssh/start.sh"
if [ "$MODE" = "restart" ]; then
    START_CMD="sh /nvram/miragem/ssh/start.sh restart"
fi
echo "== iniciando Dropbear na TV"
# Se restart: evita matar a propria sessao SSH usando o shell legado/raw 2222.
if [ "$MODE" = "restart" ]; then
    ROKU_TRANSPORT=raw python3 "$HERE/tvcmd.py" "$START_CMD" || {
        echo "ssh_setup: --restart precisa do shell legado 2222 ativo (ou use a TV/manager)" >&2; exit 1; }
else
    python3 "$HERE/tvcmd.py" "$START_CMD" || exit 1
fi

# Verifica SSH de verdade (sem cair no legado)
PORT="${ROKU_SSH_PORT:-22}"
ok=0
for i in 1 2 3 4 5 6 7 8; do
    if [ "$AK_OK" = 1 ]; then
        if ROKU_TRANSPORT=ssh ROKU_SSH_PORT="$PORT" python3 "$HERE/tvcmd.py" 'id' >/dev/null 2>&1; then
            ok=1; break
        fi
    else
        if [ "$PORT" = "${ROKU_SSH_PORT:-22}" ] && ssh_banner_up; then
            ok=1; break
        fi
    fi
    sleep 1
done
if [ "$ok" != 1 ]; then
    echo "ssh_setup: Dropbear subiu mas o login SSH nao respondeu em $TV:$PORT." >&2
    echo "  confira authorized_keys/chave/senha e o log /tmp/miragem/ssh/dropbear.log" >&2
    exit 1
fi
echo "PRONTO: SSH root@$TV (porta $PORT; chave publica + senha root; scp/sftp disponiveis)"
echo "  teste: ssh -p $PORT root@$TV 'id; uname -a'   (a senha default e 'miragem' se nao trocada)"
