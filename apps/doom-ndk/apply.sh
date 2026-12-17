#!/usr/bin/env bash
# apply.sh - instala/lanca/restaura o Doom NDK no canal dev (overlay de sessao
# reversivel + patch RAM-only dos GOTs do SdkLauncher; nao toca /nvram/rootfs).
#
#   ROKU_HOST=192.168.18.76 bash apply.sh apply dev
#   ROKU_HOST=192.168.18.76 bash apply.sh status
#   ROKU_HOST=192.168.18.76 bash apply.sh restore dev
#
# Requer root (2222), superroot (mount) e agente 2323 (/tmp/ra6).
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TOOLS="$REPO/tools"
NATIVE_POC="${NATIVE_POC:-/home/teogabriel/roku-2/roku/analysis/native-poc}"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
TVCMD=(python3 "$TOOLS/tvcmd.py")
TVPUT=(python3 "$TOOLS/tvput.py")
ACTION="${1:-status}"
MODE="${2:-dev}"

die() { echo "ERRO: $*" >&2; exit 1; }
info() { echo "== $*"; }
tv() { "${TVCMD[@]}" "$1" 2>/dev/null | tr -d '\r'; }

port_open() {
    python3 - "$TV" "$1" <<'PY'
import socket, sys
s = socket.socket(); s.settimeout(0.8)
sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)
PY
}

ecp_post() {
    python3 - "$TV" "$1" <<'PY'
import sys, urllib.request, urllib.error
url = 'http://%s:8060%s' % (sys.argv[1], sys.argv[2])
try:
    r = urllib.request.urlopen(urllib.request.Request(url, method='POST', data=b''), timeout=5)
    print(r.status)
except urllib.error.HTTPError as e:
    print(e.code); sys.exit(1)
except Exception as e:
    print('ERR', e); sys.exit(1)
PY
}

ensure_2323() {
    port_open 2323 && return 0
    info "abrindo agente 2323 (/tmp/ra6 bind 2323)"
    tv "nohup /tmp/ra6 bind 2323 >/dev/null 2>&1 </dev/null & sleep 1; echo started" >/dev/null
    sleep 1
    port_open 2323 || die "porta 2323 fechada (root ativo em 2222?)"
}

upload() {
    "${TVPUT[@]}" "$1" "$2" >/dev/null || die "tvput falhou: $1"
}

slot_dir() {
    local out
    out="$(tv "awk -F'\"' -v id='$1' '\$2==id{print \$4; exit}' /tmp/ipc/plugins/repository.data 2>/dev/null")"
    printf '%s\n' "$out" | grep -o '/tmp/plugin/[A-Za-z0-9._-]*' | head -1
}

wait_native() {
    python3 - "$TV" <<'PY'
import sys, time, urllib.request
tv = sys.argv[1]
for i in range(60):
    try:
        with urllib.request.urlopen('http://%s:45679/status' % tv, timeout=1.0) as r:
            print(r.read().decode('utf8', 'replace').strip())
            sys.exit(0)
    except Exception:
        time.sleep(0.5)
print('(porta 45679/status nao respondeu em 30s)')
sys.exit(1)
PY
}

do_apply() {
    [ "$MODE" = "dev" ] || die "apply requer modo dev"
    port_open 2222 || die "SEM ROOT: porta 2222 fechada. Reative o root na TV (Ginga/instalador) e rode de novo."
    tv 'id' | grep -q 'uid=0' || die "SEM ROOT: a porta 2222 nao respondeu como uid=0."
    ensure_2323
    local dir stage tgz remote
    dir="$(slot_dir dev)"
    [ -n "$dir" ] || die "slot dev nao achado em repository.data"
    local curmf
    curmf="$(tv "head -1 '$dir/pkg:/manifest'" | tr -d '\r' | grep -E '^title=' | tail -1)"
    if [ "$curmf" = "title=Doom" ]; then
        info "Doom ja esta no dev ($dir); aplicando patch GOT RAM-only e lancando"
        upload /tmp/procwrite "$NATIVE_POC/tools/procwrite"
        upload /tmp/ptraceput "$NATIVE_POC/tools/ptraceput"
        upload /tmp/patch_both.sh "$NATIVE_POC/tools/patch_both.sh"
        tv 'chmod 755 /tmp/procwrite /tmp/ptraceput /tmp/patch_both.sh; rm -f /tmp/got_orig_*; nohup sh /tmp/patch_both.sh >/tmp/patch_both.log 2>&1 </dev/null & echo PATCH_STARTED' >/dev/null
        sleep 1
        ecp_post "/launch/dev" >/dev/null || echo "aviso: ECP launch retornou erro"
        echo "--- aguardando engine nativa HTTP 45679 ---"
        wait_native || true
        echo "--- pronto. Use: ROKU_HOST=$TV bash $0 restore dev ---"
        return 0
    fi
    stage="/tmp/opencode/doom-ndk-stage-dev"
    rm -rf "$stage"; mkdir -p "$stage/bin" "$stage/source" "$stage/components"
    cp "$HERE/manifest" "$stage/manifest"
    cp "$HERE/source/main.brs" "$stage/source/main.brs"
    mkdir -p "$stage/components"
    cp "$HERE/components/"*.xml "$HERE/components/"*.brs "$stage/components/"
    mkdir -p "$stage/images"
    cp "$HERE/images/"*.png "$stage/images/"
    cp "$HERE/bin/doom_ndk" "$stage/bin/doom_ndk"
    cp "$HERE/bin/roku_input_helper" "$stage/bin/roku_input_helper"
    cp "$HERE/bin/doom_audio_helper" "$stage/bin/doom_audio_helper"
    cp "$HERE/bin/doom_display_helper" "$stage/bin/doom_display_helper"
    cp -a "$HERE/libDfb" "$stage/libDfb"
    chmod 755 "$stage/bin/doom_ndk" "$stage/bin/roku_input_helper" "$stage/bin/doom_audio_helper" "$stage/bin/doom_display_helper"
    cp "$HERE/assets/doom1.wad" "$stage/doom1.wad"
    tgz="/tmp/opencode/doom-ndk-pkg-dev.tgz"
    tar -C "$stage" -czf "$tgz" .
    remote="/tmp/doom-ndk-pkg-dev"

    info "slot dev -> $dir (overlay $remote, pacote $(stat -c%s "$tgz") bytes)"
    upload /tmp/doom-ndk-pkg-dev.tgz "$tgz"
    tv "rm -rf '$remote'; mkdir -p '$remote'; tar xzf /tmp/doom-ndk-pkg-dev.tgz -C '$remote'; chown -R 0:0 '$remote'; chmod 755 '$remote/bin/doom_ndk' '$remote/bin/roku_input_helper' '$remote/bin/doom_audio_helper' '$remote/bin/doom_display_helper'" >/dev/null
    local mf
    mf="$(tv "head -1 '$remote/manifest'" | tr -d '\r' | grep -E '^title=' | tail -1)"
    [ -n "$mf" ] || die "extract do pacote falhou (manifest ausente)"

    upload /tmp/procwrite "$NATIVE_POC/tools/procwrite"
    upload /tmp/ptraceput "$NATIVE_POC/tools/ptraceput"
    upload /tmp/patch_both.sh "$NATIVE_POC/tools/patch_both.sh"
    tv 'chmod 755 /tmp/procwrite /tmp/ptraceput /tmp/patch_both.sh' >/dev/null

    tv "rm -rf /tmp/doom-ndk-backup-dev; mkdir -p /tmp/doom-ndk-backup-dev; cp -a /var/cache/cachefs/nopersist/mod_cache/dev.ccc /var/cache/cachefs/nopersist/mod_cache/dev.mod /tmp/doom-ndk-backup-dev/ 2>/dev/null; mount --bind '$remote' '$dir/pkg:' && rm -f /var/cache/cachefs/nopersist/mod_cache/dev.ccc /var/cache/cachefs/nopersist/mod_cache/dev.mod; true" >/dev/null
    sleep 0.3
    curmf="$(tv "head -1 '$dir/pkg:/manifest'" | tr -d '\r' | grep -E '^title=' | tail -1)"
    [ "$curmf" = "title=Doom" ] || die "bind mount falhou em $dir/pkg: (manifest='$curmf')"
    info "overlay montado; cache dev limpo"

    tv 'rm -f /tmp/got_orig_* /tmp/patch_both.log; nohup sh /tmp/patch_both.sh >/tmp/patch_both.log 2>&1 </dev/null & echo PATCH_STARTED' >/dev/null
    info "patch GOT RAM-only ativo (Whitelist::allow->1 e GetValue->GetTitle)"
    sleep 1

    info "lancando dev via ECP"
    ecp_post "/launch/dev" >/dev/null || echo "aviso: ECP launch retornou erro"
    echo "--- aguardando engine nativa HTTP 45679 ---"
    wait_native || true
    echo "--- pronto. Use: ROKU_HOST=$TV bash $0 restore dev ---"
}

do_restore() {
    [ "$MODE" = "dev" ] || die "restore requer modo dev"
    local dir
    dir="$(slot_dir dev)"
    info "parando app (Home) e aguardando processo nativo sair"
    ecp_post "/keypress/Home" >/dev/null 2>&1 || true
    sleep 2

    info "removendo patch GOT dos SdkLauncher vivos (voltando 0x00041698)"
    tv 'for p in /proc/[0-9]*; do c=$(tr "\0" " " < $p/cmdline 2>/dev/null); case "$c" in "sh /tmp/patch_both.sh "*) kill ${p##*/} 2>/dev/null;; esac; done; sleep 0.5; if [ -x /tmp/ptraceput ]; then for p in /proc/[0-9]*; do comm=$(cat $p/comm 2>/dev/null); [ "$comm" = "SdkLauncher" ] || continue; pid=${p##*/}; /tmp/ptraceput $pid 0x1f3820 0x00041698 >/dev/null 2>&1; /tmp/ptraceput $pid 0x1f3bac 0x00041698 >/dev/null 2>&1; done; fi; echo GOT_RESTORED' >/dev/null

    if [ -n "$dir" ] && tv "mount | grep -q 'tmpfs on $dir/pkg:' && echo YES" | grep -q YES; then
        info "desmontando overlay de $dir/pkg: e restaurando cache"
        tv "umount '$dir/pkg:' 2>/dev/null; cp -a /tmp/doom-ndk-backup-dev/dev.ccc /tmp/doom-ndk-backup-dev/dev.mod /var/cache/cachefs/nopersist/mod_cache/ 2>/dev/null; rm -rf '/tmp/doom-ndk-pkg-dev' /tmp/doom-ndk-pkg-dev.tgz /tmp/doom-ndk-backup-dev /tmp/patch_both.sh /tmp/got_orig_* /tmp/procwrite /tmp/ptraceput /tmp/patch_both.log" >/dev/null
        info "manifest apos restore: $(tv "head -1 '$dir/pkg:/manifest'" | tr -d '\r' | grep -E '^title=' | tail -1)"
    elif [ -n "$dir" ]; then
        info "sem overlay de sessao (dev base); mantendo pacote dev"
    fi

    if port_open 45679; then
        info "aviso: porta 45679 ainda aberta; tentando encerrar doom_ndk remanescente"
        tv 'for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = "doom_ndk" ] && kill ${p##*/} 2>/dev/null; done; true' >/dev/null
        sleep 1
    fi
    if [ -n "${RESTORE_INPUT-tvinput.hdmi1}" ] && [ "${RESTORE_INPUT-tvinput.hdmi1}" != "" ]; then
        ecp_post "/launch/${RESTORE_INPUT-tvinput.hdmi1}" >/dev/null 2>&1 || true
    fi
    echo "restore dev concluido"
    tv 'md5sum /nvram/incoming/dev.zip' 2>/dev/null | tail -1
}

do_status() {
    info "root/superroot"
    tv 'id; echo -n "findtask="; cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null; echo -n " lock="; cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null; md5sum /nvram/incoming/dev.zip'
    info "dev slot"
    local d; d="$(slot_dir dev)"
    echo "slot_dir=$d"
    [ -n "$d" ] && tv "head -1 '$d/pkg:/manifest' 2>/dev/null; mount | grep '$d/pkg:' || true"
    info "mod_cache"
    tv 'ls -la /var/cache/cachefs/nopersist/mod_cache/dev.* 2>/dev/null'
    info "processos nativos"
    tv 'for p in /proc/[0-9]*; do c=$(cat $p/comm 2>/dev/null); [ "$c" = "doom_ndk" ] && echo "pid=${p##*/} exe=$(readlink $p/exe 2>/dev/null) uid=$(awk "/^Uid:/{print \$2}" $p/status 2>/dev/null)"; done; true'
    info "active-app"
    python3 - "$TV" <<'PY'
import sys, urllib.request
try:
    print(urllib.request.urlopen('http://%s:8060/query/active-app' % sys.argv[1], timeout=3).read().decode()[:260])
except Exception as e:
    print('ERR', e)
PY
    info "porta 45679 /status"
    if port_open 45679; then
        python3 - "$TV" <<'PY'
import sys, urllib.request
try:
    print(urllib.request.urlopen('http://%s:45679/status' % sys.argv[1], timeout=2).read().decode().strip())
except Exception as e:
    print('ERR', e)
PY
    else
        echo "45679 fechada"
    fi
}

case "$ACTION" in
    apply) do_apply ;;
    restore) do_restore ;;
    status) do_status ;;
    *) echo "uso: $0 apply|restore|status [dev]"; exit 2 ;;
esac
