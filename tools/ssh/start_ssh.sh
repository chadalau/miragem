#!/bin/sh
# start_ssh.sh - sobe/mantem o Dropbear (SSH) na TV no Miragem.
#
# Uso (na TV, como root):
#   sh /nvram/miragem/ssh/start.sh [start|restart|stop]
#   sh /nvram/miragem/ssh/start.sh --set-password [nova_senha]
#
# Binarios e chaves ficam em /nvram/miragem/ssh (sobrevivem ao /tmp).
# A cada sessao root este script restaura os binarios para /tmp/miragem/ssh/bin
# (executaveis; /nvram e noexec) e sobe o Dropbear na porta 22 (MIRAGEM_SSH_PORT).
# Autenticacao: chave publica (authorized_keys) E senha root (hash SHA-512 em
# /nvram/miragem/ssh/shadow, restaurado em /tmp/miragem/ssh/shadow).
set -u

PORT="${MIRAGEM_SSH_PORT:-22}"
DIR=/tmp/miragem/ssh
BIN="$DIR/bin"
PERSIST=/nvram/miragem/ssh
ACTION="${1:-start}"

mkdir -p "$BIN" "$DIR/home" "$PERSIST" 2>/dev/null || true
chmod 755 /tmp/miragem "$DIR" "$BIN" "$DIR/home" 2>/dev/null || true
chown 0:0 /tmp/miragem "$DIR" "$BIN" "$DIR/home" 2>/dev/null || true

# Restaura binarios de /nvram para /tmp (rename evita ETXTBSY se ja em uso).
for b in dropbear dropbearkey sftp-server scp cryptpw; do
    src="$PERSIST/$b"
    dst="$BIN/$b"
    if [ -f "$src" ]; then
        cp -f "$src" "$dst.new" 2>/dev/null || cp -f "$src" "$dst" 2>/dev/null || true
        if [ -f "$dst.new" ]; then
            mv -f "$dst.new" "$dst" 2>/dev/null || rm -f "$dst.new" 2>/dev/null
        fi
    fi
    if [ -f "$dst" ]; then
        chown 0:0 "$dst" 2>/dev/null || true
        chmod 755 "$dst" 2>/dev/null || true
    fi
done

# neofetch (.sh POSIX): no home do SSH e no PATH da sessao
if [ -f "$PERSIST/neofetch" ]; then
    for dst in "$DIR/home/neofetch" "$DIR/home/neofetch.sh" "$BIN/neofetch"; do
        cp -f "$PERSIST/neofetch" "$dst.new" 2>/dev/null || cp -f "$PERSIST/neofetch" "$dst" 2>/dev/null || true
        if [ -f "$dst.new" ]; then
            mv -f "$dst.new" "$dst" 2>/dev/null || rm -f "$dst.new" 2>/dev/null
        fi
        if [ -f "$dst" ]; then
            chown 0:0 "$dst" 2>/dev/null || true
            chmod 755 "$dst" 2>/dev/null || true
        fi
    done
fi

# authorized_keys: /tmp/miragem/ssh/authorized_keys (Dropbear -D /tmp/miragem/ssh)
if [ -f "$PERSIST/authorized_keys" ]; then
    cp -f "$PERSIST/authorized_keys" "$DIR/authorized_keys.new" 2>/dev/null || true
    if [ -f "$DIR/authorized_keys.new" ]; then
        mv -f "$DIR/authorized_keys.new" "$DIR/authorized_keys" 2>/dev/null || rm -f "$DIR/authorized_keys.new" 2>/dev/null
    fi
fi
if [ ! -f "$DIR/authorized_keys" ]; then
    : > "$DIR/authorized_keys" 2>/dev/null || true
fi
chown 0:0 "$DIR/authorized_keys" 2>/dev/null || true
chmod 600 "$DIR/authorized_keys" 2>/dev/null || true

# Hash da senha root (shadow simplificado: "root:$6$..."). Persistido em
# /nvram/miragem/ssh/shadow; Dropbear le /tmp/miragem/ssh/shadow.
if [ -f "$PERSIST/shadow" ]; then
    cp -f "$PERSIST/shadow" "$DIR/shadow.new" 2>/dev/null || true
    if [ -f "$DIR/shadow.new" ]; then
        mv -f "$DIR/shadow.new" "$DIR/shadow" 2>/dev/null || rm -f "$DIR/shadow.new" 2>/dev/null
    fi
fi
if [ -f "$DIR/shadow" ]; then
    chown 0:0 "$DIR/shadow" 2>/dev/null || true
    chmod 600 "$DIR/shadow" 2>/dev/null || true
fi

# Host key Ed25519 persistente (gerada na TV na primeira vez).
HOSTKEY="$PERSIST/dropbear_ed25519_host_key"
if [ ! -f "$HOSTKEY" ] || [ ! -s "$HOSTKEY" ]; then
    if [ ! -x "$BIN/dropbearkey" ]; then
        echo "start_ssh: dropbearkey ausente" >&2
        exit 1
    fi
    rm -f "$DIR/hostkey.gen"
    if ! "$BIN/dropbearkey" -t ed25519 -f "$DIR/hostkey.gen" >/dev/null 2>&1; then
        echo "start_ssh: falha ao gerar host key" >&2
        exit 1
    fi
    cp -f "$DIR/hostkey.gen" "$HOSTKEY" || { rm -f "$DIR/hostkey.gen"; exit 1; }
    rm -f "$DIR/hostkey.gen"
fi
chown 0:0 "$HOSTKEY" 2>/dev/null || true
chmod 600 "$HOSTKEY" 2>/dev/null || true
chown 0:0 "$PERSIST" 2>/dev/null || true
chmod 755 "$PERSIST" 2>/dev/null || true

PIDFILE="$DIR/dropbear.pid"
LOGF="$DIR/dropbear.log"

stop_all() {
    p=$(cat "$PIDFILE" 2>/dev/null || true)
    if [ -n "${p:-}" ]; then
        kill "$p" 2>/dev/null || true
        sleep 1
    fi
    for pr in /proc/[0-9]*; do
        c=$(cat "$pr/comm" 2>/dev/null || true)
        if [ "$c" = "dropbear" ]; then
            kill -9 "${pr##*/}" 2>/dev/null || true
        fi
    done
    sleep 1
    rm -f "$PIDFILE"
}

# Troca a senha root (persistida em /nvram/miragem/ssh/shadow). Nao reinicia o
# Dropbear: cada nova autenticacao le o shadow de /tmp/miragem/ssh/shadow.
if [ "$ACTION" = "--set-password" ] || [ "$ACTION" = "set-password" ]; then
    NEWPW="${2:-${MIRAGEM_SSH_PASSWORD:-}}"
    if [ -z "${NEWPW:-}" ]; then
        if [ -t 0 ]; then
            printf 'Nova senha root: ' >&2
            OLDSTTY=$(stty -g 2>/dev/null || true)
            stty -echo 2>/dev/null || true
            IFS= read -r NEWPW || NEWPW=""
            [ -n "${OLDSTTY:-}" ] && stty "$OLDSTTY" 2>/dev/null || stty echo 2>/dev/null || true
            printf '\n' >&2
        else
            IFS= read -r NEWPW || NEWPW=""
        fi
    fi
    if [ -z "${NEWPW:-}" ]; then
        echo "start_ssh: senha vazia (uso: start.sh --set-password 'nova' ou MIRAGEM_SSH_PASSWORD=...)" >&2
        exit 2
    fi
    if [ ! -x "$BIN/cryptpw" ]; then
        echo "start_ssh: binario cryptpw ausente; rode tools/ssh_setup.sh no PC" >&2
        exit 1
    fi
    HASH=$(printf '%s\n' "$NEWPW" | "$BIN/cryptpw") || {
        echo "start_ssh: falha ao gerar hash da senha" >&2; exit 1; }
    case "$HASH" in
        '$6$'*) : ;;
        *) echo "start_ssh: hash invalido" >&2; exit 1 ;;
    esac
    umask 077
    printf 'root:%s\n' "$HASH" > "$PERSIST/shadow.new" || exit 1
    chown 0:0 "$PERSIST/shadow.new" 2>/dev/null || true
    chmod 600 "$PERSIST/shadow.new" 2>/dev/null || true
    mv -f "$PERSIST/shadow.new" "$PERSIST/shadow" || exit 1
    cp -f "$PERSIST/shadow" "$DIR/shadow.new" || exit 1
    chown 0:0 "$DIR/shadow.new" 2>/dev/null || true
    chmod 600 "$DIR/shadow.new" 2>/dev/null || true
    mv -f "$DIR/shadow.new" "$DIR/shadow" || exit 1
    chown 0:0 "$PERSIST" 2>/dev/null || true
    chmod 755 "$PERSIST" 2>/dev/null || true
    echo "senha root atualizada"
    exit 0
fi

if [ "$ACTION" = "stop" ]; then
    stop_all
    echo "ssh parado"
    exit 0
fi
if [ "$ACTION" = "restart" ]; then
    stop_all
fi

# Ja rodando? Mantem vivo (idempotente); use 'restart' para reiniciar.
p=$(cat "$PIDFILE" 2>/dev/null || true)
if [ "$ACTION" != "restart" ] && [ -n "${p:-}" ] && [ -r "/proc/$p/comm" ] && [ "$(cat /proc/$p/comm 2>/dev/null)" = "dropbear" ]; then
    echo "ssh ja ativo (porta $PORT, pid $p)"
    exit 0
fi
rm -f "$PIDFILE" 2>/dev/null || true

if [ ! -x "$BIN/dropbear" ] || [ ! -x "$BIN/dropbearkey" ]; then
    echo "start_ssh: binarios ausentes em $BIN" >&2
    exit 1
fi

if [ ! -s "$DIR/shadow" ]; then
    echo "start_ssh: aviso: sem shadow de senha; use chave ou start.sh --set-password" >&2
fi

export PATH="$BIN:$PATH"
: > "$LOGF" 2>/dev/null || true
setsid "$BIN/dropbear" -p "$PORT" \
    -r "$HOSTKEY" -D "$DIR" -P "$PIDFILE" \
    -m >>"$LOGF" 2>&1 </dev/null &

sleep 1
p=$(cat "$PIDFILE" 2>/dev/null || true)
if [ -n "${p:-}" ] && [ -r "/proc/$p/comm" ] && [ "$(cat /proc/$p/comm 2>/dev/null)" = "dropbear" ]; then
    echo "ssh ativo na porta $PORT (pid $p)"
    exit 0
fi
echo "start_ssh: falha ao iniciar Dropbear na porta $PORT" >&2
tail -5 "$LOGF" >&2 2>/dev/null || true
exit 1
