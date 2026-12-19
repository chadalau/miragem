#!/usr/bin/env bash
# ssh_setup.sh - instala/atualiza o servidor SSH (Dropbear) na TV e sobe na
# porta 22. Binarios e chaves ficam em /nvram/miragem/ssh (persistem entre
# sessoes; root continua sendo por boot).
#
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh            # instala/atualiza
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --ensure   # so se SSH nao estiver no ar
#   ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --restart  # reinicia o Dropbear (via legado/raw)
#
# Chaves publicas autorizadas (nenhuma chave privada vai para o repo/TV):
#   - ROKU_SSH_AUTHORIZED_KEYS=<arquivo> usa o arquivo inteiro; ou
#   - ROKU_SSH_PUBKEY=<arquivo ou linha chave> + ROKU_SSH_KEY=<privada> +
#     ~/.ssh/id_ed25519.pub, ~/.ssh/id_ecdsa.pub, ~/.ssh/id_rsa.pub.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
TV="${ROKU_HOST:?defina ROKU_HOST com o IP da TV}"
export ROKU_HOST="$TV"
MODE=install
for _a in "$@"; do
    case "$_a" in
        --ensure) MODE=ensure ;;
        --restart) MODE=restart ;;
        --force) MODE=install ;;
        -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "ssh_setup: opcao desconhecida $_a" >&2; exit 2 ;;
    esac
done

SSH_DIR="$HERE/ssh"
for f in "$SSH_DIR/dropbear.arm" "$SSH_DIR/dropbearkey.arm" \
         "$SSH_DIR/sftp-server.arm" "$SSH_DIR/scp.arm" "$SSH_DIR/start_ssh.sh"; do
    [ -f "$f" ] || { echo "ssh_setup: falta $f (rode tools/ssh/build_dropbear.sh)" >&2; exit 1; }
done

if [ "$MODE" = "ensure" ]; then
    if ROKU_TRANSPORT=ssh python3 "$HERE/tvcmd.py" 'id' >/dev/null 2>&1; then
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
put_retry /nvram/miragem/ssh/start.sh "$SSH_DIR/start_ssh.sh"
python3 "$HERE/tvcmd.py" 'chmod 755 /nvram/miragem/ssh/dropbear /nvram/miragem/ssh/dropbearkey /nvram/miragem/ssh/sftp-server /nvram/miragem/ssh/scp /nvram/miragem/ssh/start.sh; chown 0:0 /nvram/miragem/ssh/* 2>/dev/null' >/dev/null || {
    echo "ssh_setup: falha ao ajustar permissoes no /nvram" >&2; exit 1; }

# authorized_keys: monta arquivo local (fora do repo) e envia
AK_TMP="$(mktemp "${TMPDIR:-/tmp}/miragem_ak.XXXXXX")"
trap 'rm -f "$AK_TMP" "$AK_TMP.clean"' EXIT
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
if [ ! -s "$AK_TMP" ]; then
    echo "ssh_setup: nenhuma chave publica encontrada." >&2
    echo "  Gere/use uma chave e exporte ROKU_SSH_KEY (ex.: ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519)" >&2
    echo "  ou passe ROKU_SSH_AUTHORIZED_KEYS=/caminho/authorized_keys" >&2
    exit 1
fi
put_retry /nvram/miragem/ssh/authorized_keys "$AK_TMP"
python3 "$HERE/tvcmd.py" 'chown 0:0 /nvram/miragem/ssh/authorized_keys 2>/dev/null; chmod 600 /nvram/miragem/ssh/authorized_keys; chown 0:0 /nvram/miragem/ssh 2>/dev/null; chmod 755 /nvram/miragem/ssh' >/dev/null || exit 1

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
    if ROKU_TRANSPORT=ssh ROKU_SSH_PORT="$PORT" python3 "$HERE/tvcmd.py" 'id' >/dev/null 2>&1; then
        ok=1; break
    fi
    sleep 1
done
if [ "$ok" != 1 ]; then
    echo "ssh_setup: Dropbear subiu mas o login SSH nao respondeu em $TV:$PORT." >&2
    echo "  confira authorized_keys/chave (ROKU_SSH_KEY) e o log /tmp/miragem/ssh/dropbear.log" >&2
    exit 1
fi
echo "PRONTO: SSH root@$TV (porta $PORT, chave publica; scp/sftp disponiveis)"
echo "  teste: ssh -p $PORT root@$TV 'id; uname -a'"
