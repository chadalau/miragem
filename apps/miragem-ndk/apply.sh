#!/usr/bin/env bash
# apply.sh - teste/uso do Miragem NDK via overlay de sessao + patch GOT
# RAM-only no SdkLauncher (mesmo fluxo provado do doom-ndk). Nao grava em
# /nvram nem no rootfs; tudo em /tmp e reversivel com restore.
#
# Uso:
#   ROKU_HOST=192.168.18.76 bash apply.sh apply [slot=dev]
#   ROKU_HOST=192.168.18.76 bash apply.sh status [slot=dev]
#   ROKU_HOST=192.168.18.76 bash apply.sh restore [slot=dev]
#
# Requer root (2222 uid=0), superroot (mount) e agente 2323 (/tmp/ra6).
# Para instalacao persistente/loja use tools/apps.sh install miragem [slot]
# (ou o gerenciador 8090). Se o slot ja tiver o pacote Miragem, apply so
# aplica o patch de sessao e lanca.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TOOLS="$REPO/tools"
DOOM="$REPO/apps/doom-ndk"
ROKU_APP="$REPO/apps/miragem-roku"
NATIVE_POC="${NATIVE_POC:-/home/teogabriel/roku-2/roku/analysis/native-poc}"
TV="${ROKU_HOST:-192.168.18.76}"
export ROKU_HOST="$TV"
TVC=(python3 "$TOOLS/tvcmd.py")
TVPUT=(python3 "$TOOLS/tvput.py")

ACTION="${1:-status}"
SLOT="${2:-dev}"
[ -n "$SLOT" ] || SLOT="dev"
case "$SLOT" in
    *[!A-Za-z0-9._-]*) echo "ERRO: slot invalido: '$SLOT'" >&2; exit 2 ;;
esac

die() { echo "ERRO: $*" >&2; exit 1; }
info() { echo "== $*"; }
tv() { "${TVC[@]}" "$1" 2>/dev/null | tr -d '\r'; }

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
    port_open 2323 || die "porta 2323 fechada (root ativo em 2222? /tmp/ra6 existe?)"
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
    local out
    out="$(timeout 75 "${TVC[@]}" 'i=0; while [ $i -lt 55 ]; do p=""; for d in /proc/[0-9]*; do [ "$(cat $d/comm 2>/dev/null)" = "miragem_ndk" ] && p=${d#/proc/}; done; if [ -n "$p" ]; then echo "NDK_PID=$p"; grep -m1 "^Uid:" /proc/$p/status 2>/dev/null; echo "NDK_EXE=$(readlink /proc/$p/exe 2>/dev/null)"; exit 0; fi; i=$((i+1)); sleep 1; done; echo NDK_NOT_FOUND; exit 1' 2>/dev/null | tr -d '\r')"
    printf '%s\n' "$out" | grep -E 'NDK_(PID|EXE|NOT_FOUND)|^Uid:' || true
    printf '%s\n' "$out" | grep -q '^NDK_PID='
}

patch_launch() {
    local dir="$1"
    [ -d "$NATIVE_POC/tools" ] || die "NATIVE_POC ausente: $NATIVE_POC/tools"
    upload /tmp/procwrite "$NATIVE_POC/tools/procwrite"
    upload /tmp/ptraceput "$NATIVE_POC/tools/ptraceput"
    upload /tmp/patch_both.sh "$NATIVE_POC/tools/patch_both.sh"
    tv 'chmod 755 /tmp/procwrite /tmp/ptraceput /tmp/patch_both.sh; rm -f /tmp/got_orig_* /tmp/patch_both.log' >/dev/null
    tv 'nohup sh /tmp/patch_both.sh >/tmp/patch_both.log 2>&1 </dev/null & echo PATCH_STARTED' >/dev/null
    info "patch GOT RAM-only ativo (Whitelist::allow->1 e GetValue->GetTitle)"
    sleep 1
    info "lancando slot $SLOT via ECP (o app espera ~8 s antes do ndk.Start)"
    ecp_post "/launch/$SLOT" >/dev/null || echo "aviso: ECP launch retornou erro"
    if wait_native; then
        info "Miragem NDK rodando (pid acima). UI deve aparecer na TV; Back encerra."
    else
        info "processo miragem_ndk nao apareceu em 55 s; veja console 8085 / apply.sh status"
    fi
    echo "--- pronto. Para reverter a sessao: ROKU_HOST=$TV bash $0 restore $SLOT ---"
}

do_apply() {
    port_open 2222 || die "SEM ROOT: porta 2222 fechada. Reative o root na TV (Ginga/instalador) e rode de novo."
    tv 'id' | grep -q 'uid=0' || die "SEM ROOT: a porta 2222 nao respondeu como uid=0."
    ensure_2323

    local dir
    dir="$(slot_dir "$SLOT")"
    [ -n "$dir" ] || die "slot '$SLOT' nao achado em /tmp/ipc/plugins/repository.data; instale/ative o slot pelo gerenciador/apps.sh primeiro."
    [ -d "$DOOM/libDfb" ] || die "apps/doom-ndk/libDfb ausente"
    [ -f "$DOOM/bin/doom_display_helper" ] || die "apps/doom-ndk/bin/doom_display_helper ausente"
    [ -f "$DOOM/bin/roku_input_helper" ] || die "apps/doom-ndk/bin/roku_input_helper ausente"
    [ -f "$HERE/bin/miragem_ndk" ] || die "apps/miragem-ndk/bin/miragem_ndk ausente; rode bash native/build_native.sh"

    local curmf
    curmf="$(tv "head -1 '$dir/pkg:/manifest'" | grep -E '^title=' | tail -1)"
    if [ "$curmf" = "title=Miragem" ]; then
        info "Miragem ja esta no slot $SLOT ($dir); aplicando patch GOT RAM-only e lancando"
        patch_launch "$dir"
        return 0
    fi

    info "slot $SLOT -> $dir; montando overlay de sessao (sem tocar /nvram)"
    local stage="/tmp/opencode/miragem-ndk-stage-$SLOT"
    local tgz="/tmp/opencode/miragem-ndk-pkg-$SLOT.tgz"
    rm -rf "$stage"; mkdir -p "$stage/bin" "$stage/source" "$stage/components" "$stage/images"
    cp "$HERE/manifest" "$stage/manifest"
    cp "$HERE/source/main.brs" "$stage/source/main.brs"
    cp "$HERE/components/"*.xml "$HERE/components/"*.brs "$stage/components/"
    cp "$ROKU_APP/images/icon_focus_fhd.png" "$ROKU_APP/images/icon_focus_hd.png" \
       "$ROKU_APP/images/icon_focus_sd.png" "$ROKU_APP/images/splash_fhd.png" \
       "$ROKU_APP/images/splash_hd.png" "$stage/images/"
    [ -f "$ROKU_APP/config.json" ] && cp "$ROKU_APP/config.json" "$stage/config.json"
    cp "$HERE/bin/miragem_ndk" "$stage/bin/miragem_ndk"
    cp "$DOOM/bin/doom_display_helper" "$stage/bin/miragem_display_helper"
    cp "$DOOM/bin/roku_input_helper" "$stage/bin/roku_input_helper"
    cp -a "$DOOM/libDfb" "$stage/libDfb"
    chmod 755 "$stage/bin/miragem_ndk" "$stage/bin/miragem_display_helper" "$stage/bin/roku_input_helper"
    tar -C "$stage" -czf "$tgz" .

    local remote="/tmp/miragem-ndk-pkg-$SLOT"
    local backup="/tmp/miragem-ndk-backup-$SLOT"
    info "enviando pacote ($(stat -c%s "$tgz") bytes) para overlay em $remote"
    upload "/tmp/miragem-ndk-pkg-$SLOT.tgz" "$tgz"
    tv "set -e; rm -rf '$remote' '$backup'; mkdir -p '$remote' '$backup'; tar xzf /tmp/miragem-ndk-pkg-$SLOT.tgz -C '$remote'; chown -R 0:0 '$remote'; chmod 755 '$remote'/bin/miragem_ndk '$remote'/bin/miragem_display_helper '$remote'/bin/roku_input_helper; cp -a /var/cache/cachefs/nopersist/mod_cache/${SLOT}.ccc /var/cache/cachefs/nopersist/mod_cache/${SLOT}.mod '$backup/' 2>/dev/null || true; mount --bind '$remote' '$dir/pkg:' && rm -f /var/cache/cachefs/nopersist/mod_cache/${SLOT}.ccc /var/cache/cachefs/nopersist/mod_cache/${SLOT}.mod; echo OVERLAY_OK" >/dev/null || die "falha ao montar overlay em $dir/pkg:"
    sleep 0.3
    curmf="$(tv "head -1 '$dir/pkg:/manifest'" | grep -E '^title=' | tail -1)"
    [ "$curmf" = "title=Miragem" ] || die "overlay nao refletiu em $dir/pkg: (manifest='$curmf')"
    info "overlay montado e cache limpo"
    patch_launch "$dir"
}

do_restore() {
    info "parando app (Home) e aguardando processo nativo sair"
    ecp_post "/keypress/Home" >/dev/null 2>&1 || true
    sleep 2

    info "removendo patch GOT dos SdkLauncher vivos (voltando 0x00041698)"
    tv 'for p in /proc/[0-9]*; do c=$(tr "\0" " " < $p/cmdline 2>/dev/null); case "$c" in "sh /tmp/patch_both.sh "*) kill ${p##*/} 2>/dev/null;; esac; done; sleep 0.5; if [ -x /tmp/ptraceput ]; then for p in /proc/[0-9]*; do comm=$(cat $p/comm 2>/dev/null); [ "$comm" = "SdkLauncher" ] || continue; pid=${p##*/}; /tmp/ptraceput $pid 0x1f3820 0x00041698 >/dev/null 2>&1; /tmp/ptraceput $pid 0x1f3bac 0x00041698 >/dev/null 2>&1; done; fi; echo GOT_RESTORED' >/dev/null

    local dir remote backup
    dir="$(slot_dir "$SLOT")"
    remote="/tmp/miragem-ndk-pkg-$SLOT"
    backup="/tmp/miragem-ndk-backup-$SLOT"
    if [ -n "$dir" ] && tv "test -d '$backup' && echo YES" | grep -q YES; then
        info "desmontando overlay de sessao em $dir/pkg: e restaurando cache"
        tv "umount '$dir/pkg:' 2>/dev/null; cp -a '$backup/'${SLOT}.ccc '$backup/'${SLOT}.mod /var/cache/cachefs/nopersist/mod_cache/ 2>/dev/null || true; rm -rf '$remote' /tmp/miragem-ndk-pkg-$SLOT.tgz '$backup' /tmp/patch_both.sh /tmp/got_orig_* /tmp/procwrite /tmp/ptraceput /tmp/patch_both.log" >/dev/null
        info "manifest apos restore: $(tv "head -1 '$dir/pkg:/manifest'" | grep -E '^title=' | tail -1)"
    elif [ -n "$dir" ]; then
        info "sem overlay de sessao deste apply em $SLOT; mantendo pacote base (remocao persistente via apps.sh/gerenciador)"
    fi

    if tv 'for d in /proc/[0-9]*; do [ "$(cat $d/comm 2>/dev/null)" = "miragem_ndk" ] && echo YES; done' | grep -q YES; then
        info "encerrando miragem_ndk remanescente"
        tv 'for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = "miragem_ndk" ] && kill ${p##*/} 2>/dev/null; done; true' >/dev/null
        sleep 1
    fi
    if [ -n "${RESTORE_INPUT-tvinput.hdmi1}" ] && [ "${RESTORE_INPUT-tvinput.hdmi1}" != "" ]; then
        ecp_post "/launch/${RESTORE_INPUT-tvinput.hdmi1}" >/dev/null 2>&1 || true
    fi
    echo "restore $SLOT concluido"
}

do_status() {
    info "root/superroot"
    tv 'id; echo -n "findtask="; cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null; echo -n " lock="; cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null'
    info "slot $SLOT"
    local d; d="$(slot_dir "$SLOT")"
    echo "slot_dir=$d"
    [ -n "$d" ] && tv "head -1 '$d/pkg:/manifest' 2>/dev/null | grep -E '^(id|title|ndk_app_path)='; mount | grep '$d/pkg:' || true"
    info "processo nativo"
    tv 'for p in /proc/[0-9]*; do c=$(cat $p/comm 2>/dev/null); [ "$c" = "miragem_ndk" ] && echo "pid=${p##*/} exe=$(readlink $p/exe 2>/dev/null) $(grep -m1 "^Uid:" $p/status 2>/dev/null)"; done; true'
    info "active-app / query apps"
    python3 - "$TV" <<'PY'
import re, sys, urllib.request
for path in ('/query/active-app', '/query/apps'):
    try:
        data = urllib.request.urlopen('http://%s:8060%s' % (sys.argv[1], path), timeout=3).read().decode('utf-8', 'replace')
        if path == '/query/apps':
            m = re.search(r'<app id="[^"]+"[^>]*>[^<]*(Miragem|Playlet)[^<]*</app>', data)
            print('apps:', m.group(0) if m else '(sem Miragem/Playlet)')
        else:
            print('active-app:', ' '.join(data.split())[:240])
    except Exception as e:
        print(path, 'ERR', e)
PY
}

case "$ACTION" in
    apply) do_apply ;;
    restore) do_restore ;;
    status) do_status ;;
    *) echo "uso: $0 apply|restore|status [slot=dev]"; exit 2 ;;
esac
