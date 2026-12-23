#!/usr/bin/env bash
# root_persist.sh - PoC de persistencia de root no boot para Roku H536X
# (Roku OS 15.0.4.5537 / build G1G.04E05537A / kernel 4.9.118).
#
# NAO faz reboot, flash, escrita em MTD/U-Boot, update de firmware, nem altera
# /nvram/plugins, /nvram/system.conf.db, apps ou dados. O unico arquivo fora
# de /nvram/miragem que o 'enable' cria e' /nvram/SharedObjectNumPages (hook
# lido por /etc/init.d/S20nvram_sharedobject); 'disable' remove/restaura.
#
# Uso (PC, SSH root na 22 ja configurado):
#   ROKU_HOST=192.168.1.100 bash tools/root_persist.sh status
#   ROKU_HOST=192.168.1.100 bash tools/root_persist.sh stage
#   ROKU_HOST=192.168.1.100 bash tools/root_persist.sh check
#   ROKU_HOST=192.168.1.100 bash tools/root_persist.sh enable --confirm-enable
#   ROKU_HOST=192.168.1.100 bash tools/root_persist.sh disable
#   ROKU_HOST=192.168.1.100 bash tools/root_persist.sh purge --confirm-purge
#
# 'enable' NAO reinicia a TV; apenas instala o hook para o proximo boot (que
# exige autorizacao explicita do dono). 'disable' e' reversivel a quente.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
ZIP="${MIRAGEM_APP_ZIP:-$REPO/apps/miragem-roku/dist/miragem-roku.zip}"
BOOT_SRC="$HERE/root_persist_boot.sh"
TV="${ROKU_HOST:-192.168.1.100}"
SSH_PORT="${ROKU_SSH_PORT:-22}"
BASE="/nvram/miragem/rootpersist"
HOOK="/nvram/SharedObjectNumPages"
HOOK_CONTENT='; /bin/sh /nvram/miragem/rootpersist/boot.sh'
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=no
          -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -p "$SSH_PORT")

# md5 dos binarios validados no H536X (dev.zip/miragem-roku.zip 1.2.8 b4d4e68f...)
EXPECT_GX="99f5bbc5174afe917fd04425ad389003"
EXPECT_AFTER="79d403d47aeae8f0960001ad24a38448"
EXPECT_SRPATCH="68fb42c4f8d10097e0bae69b3c221862"
EXPECT_SROOT="8fe1ddc5b90b1c0375a2f1976ade05f4"
EXPECT_RA="4b7efae4b2aa8ac555faa2b1f033b0c9"

die() { echo "root_persist: $*" >&2; exit 1; }
info() { echo "[root_persist] $*"; }

rssh() {
    command -v ssh >/dev/null || die "ssh ausente no PC"
    ssh "${SSH_OPTS[@]}" "root@$TV" "$@"
}

md5_file() { md5sum "$1" | awk '{print $1}'; }

build_bundle() {
    # $1 = diretorio de saida; gera appx/, boot.sh, MANIFEST.md5, SOURCE.txt
    local out="$1"
    [ -f "$ZIP" ] || die "zip do app ausente: $ZIP"
    [ -f "$BOOT_SRC" ] || die "boot script ausente: $BOOT_SRC"
    rm -rf "$out"
    mkdir -p "$out/appx"
    local entries e b tmp
    # extrai bin/* de primeiro nivel do zip, exceto ssh_shadow (hash de senha)
    while IFS= read -r e; do
        [ -n "$e" ] || continue
        case "$e" in
            bin/legacy_h536x/*) continue ;;
            bin/ssh_shadow) continue ;;
            bin/*/*) continue ;;
            bin/*) : ;;
            *) continue ;;
        esac
        b="${e##*/}"
        tmp="$out/appx/.extract.$$"
        unzip -p "$ZIP" "$e" > "$tmp" || die "falha extraindo $e"
        mv -f "$tmp" "$out/appx/$b"
    done < <(unzip -Z1 "$ZIP" 'bin/*')
    # overrides legacy H536X (mesma ordem do app: legacy por cima do bin/*)
    # after_root.sh vira after_root_orig.sh; um wrapper restaura o hook no fim.
    for e in after_root.sh gx_bind_soft srpatch sroot_tool; do
        tmp="$out/appx/.extract.$$"
        unzip -p "$ZIP" "bin/legacy_h536x/$e" > "$tmp" || die "falha extraindo legacy $e"
        if [ "$e" = "after_root.sh" ]; then
            mv -f "$tmp" "$out/appx/after_root_orig.sh"
        else
            mv -f "$tmp" "$out/appx/$e"
        fi
    done
    cp -f "$HERE/root_persist_restore_hook.sh" "$out/restore_hook.sh"
    cp -f "$HERE/root_persist_restore_hook.sh" "$out/appx/restore_hook.sh"
    cat > "$out/appx/after_root.sh" <<'WRAP_EOF'
#!/bin/sh
# Wrapper gerado por tools/root_persist.sh: roda after_root_orig.sh e recria
# /nvram/SharedObjectNumPages depois que o Application ja iniciou (o
# VirtualMemorySettings::Init do Application apaga o arquivo no startup).
BASE=/nvram/miragem/rootpersist
if [ -f "$BASE/ENABLED" ] && [ -x "$BASE/restore_hook.sh" ]; then
    /bin/busybox setsid /bin/sh -c '
        i=0
        while [ ! -f /tmp/app_perf/start_app ] && [ "$i" -lt 90 ]; do sleep 1; i=$((i+1)); done
        sleep 20
        /bin/sh /nvram/miragem/rootpersist/restore_hook.sh >/dev/null 2>&1 || true
    ' </dev/null >/dev/null 2>&1 &
fi
if [ -f /tmp/appx/after_root_orig.sh ]; then
    /bin/sh /tmp/appx/after_root_orig.sh "$@"
else
    /bin/sh /nvram/miragem/rootpersist/appx/after_root_orig.sh "$@"
fi
rc=$?
if [ -f "$BASE/ENABLED" ] && [ -x "$BASE/restore_hook.sh" ]; then
    /bin/sh "$BASE/restore_hook.sh" || true
fi
exit $rc
WRAP_EOF
    cp -f "$BOOT_SRC" "$out/boot.sh"
    chmod 755 "$out/boot.sh" "$out/restore_hook.sh"
    chmod 755 "$out/appx"/*
    # valida hashes criticos do alvo (after_root original + wrapper novo)
    local pair exp got
    for pair in "gx_bind_soft:$EXPECT_GX" "after_root_orig.sh:$EXPECT_AFTER" \
                "srpatch:$EXPECT_SRPATCH" "sroot_tool:$EXPECT_SROOT" \
                "rootagent_clean:$EXPECT_RA"; do
        b="${pair%%:*}"; exp="${pair#*:}"
        got="$(md5_file "$out/appx/$b")"
        [ "$got" = "$exp" ] || die "hash de $b nao confere com H536X validado (got=$got exp=$exp)"
    done
    sh -n "$out/appx/after_root.sh" || die "wrapper after_root.sh com sintaxe invalida"
    sh -n "$out/boot.sh" || die "boot.sh com sintaxe invalida"
    ( cd "$out" && md5sum appx/* > MANIFEST.md5 )
    {
        echo "created=$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
        echo "source_zip=$(basename "$ZIP")"
        echo "source_zip_md5=$(md5_file "$ZIP")"
        echo "gx_bind_soft_md5=$EXPECT_GX"
        echo "after_root_md5=$EXPECT_AFTER"
    } > "$out/SOURCE.txt"
    info "bundle local ok: $(wc -l < "$out/MANIFEST.md5") arquivos; source zip md5 $(md5_file "$ZIP")"
}

push_bundle() {
    local out="$1"
    info "enviando bundle para $TV:$BASE (sem tocar no hook)"
    tar -C "$out" -cf - . | rssh "set -e
        rm -rf /tmp/miragem-rp.stage
        mkdir -p /tmp/miragem-rp.stage
        tar -xf - -C /tmp/miragem-rp.stage
        mkdir -p '$BASE'
        chmod 755 '$BASE'
        chown app:app '$BASE' 2>/dev/null || chown 501:501 '$BASE'
        rm -rf '$BASE/appx'
        cp -a /tmp/miragem-rp.stage/appx '$BASE/appx'
        cp -f /tmp/miragem-rp.stage/boot.sh '$BASE/boot.sh'
        cp -f /tmp/miragem-rp.stage/restore_hook.sh '$BASE/restore_hook.sh'
        cp -f /tmp/miragem-rp.stage/MANIFEST.md5 '$BASE/MANIFEST.md5'
        cp -f /tmp/miragem-rp.stage/SOURCE.txt '$BASE/SOURCE.txt'
        rm -rf /tmp/miragem-rp.stage
        chown -R 0:0 '$BASE/appx' '$BASE/boot.sh' '$BASE/restore_hook.sh' '$BASE/MANIFEST.md5' '$BASE/SOURCE.txt' 2>/dev/null || true
        chmod 755 '$BASE' '$BASE/boot.sh' '$BASE/restore_hook.sh' '$BASE/appx'
        find '$BASE/appx' -type f -exec chmod 755 {} \;
        chmod 644 '$BASE/MANIFEST.md5' '$BASE/SOURCE.txt'
        cd '$BASE' && md5sum -c MANIFEST.md5 >/dev/null
        echo STAGED_OK" || die "falha no stage remoto"
    # garante que o worker (uid app) consiga criar attempts/last-boot.log
    rssh "chown app:app '$BASE' 2>/dev/null || chown 501:501 '$BASE'; chmod 755 '$BASE'; ls -ld '$BASE' '$BASE/appx' '$BASE/boot.sh'" || true
}

cmd_status() {
    info "local zip: $ZIP"
    [ -f "$ZIP" ] && info "  md5=$(md5_file "$ZIP")" || info "  (ausente)"
    info "boot script: $BOOT_SRC"
    info "TV: $TV ssh:$SSH_PORT"
    rssh "set -e
        echo \"uid=\$(id -u) kernel=\$(uname -r) build=\$(cat /etc/build-info 2>/dev/null)\"
        echo \"cmdline_dev1=\$(grep -c 'dev=1' /proc/cmdline 2>/dev/null || true)\"
        echo \"grsec_lock=\$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null) findtask=\$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null)\"
        echo \"miragemd=\$(pidof miragemd 2>/dev/null || echo none)\"
        if [ -f '$HOOK' ]; then echo \"HOOK=enabled content=\$(cat '$HOOK' | tr '\n' ' ')\"; else echo 'HOOK=disabled'; fi
        if [ -d '$BASE/appx' ]; then
            echo \"STAGE=present files=\$(ls '$BASE/appx' | wc -l) attempts=\$(cat '$BASE/attempts' 2>/dev/null || echo 0)\"
            (cd '$BASE' && md5sum -c MANIFEST.md5 >/dev/null && echo 'MANIFEST=OK') || echo 'MANIFEST=FAIL'
        else
            echo 'STAGE=absent'
        fi
        echo \"last-boot-log=\$([ -f '$BASE/last-boot.log' ] && echo present || echo absent)\"
        echo \"apps-registry=\$([ -f /nvram/miragem/apps/registry.json ] && echo present || echo absent)\"
        echo \"devzip=\$([ -f /nvram/incoming/dev.zip ] && md5sum /nvram/incoming/dev.zip | awk '{print \$1}' || echo absent)\"
    " || die "falha SSH/root na TV $TV:$SSH_PORT"
}

cmd_check() {
    info "checagem local (sintaxe + simulacao da string de injecao)"
    bash -n "$HERE/root_persist.sh" || die "bash -n root_persist.sh falhou"
    sh -n "$BOOT_SRC" || die "sh -n root_persist_boot.sh falhou"
    local tmp shm_cmd
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' RETURN
    build_bundle "$tmp/bundle" >/dev/null
    # a linha do S20nvram_sharedobject vira: su app -c "shared_object_alloc $SHM_PAGES"
    # aqui testamos so a sintaxe (NAO executamos shared_object_alloc).
    sh -n -c "true $HOOK_CONTENT" || die "sintaxe da injecao invalida"
    info "  injecao simulada: su app -c \"shared_object_alloc $HOOK_CONTENT\" -> sintaxe OK"
    info "  (shared_object_alloc fica sem argumentos; comportamento stock preservado)"
    info "checagem remota read-only + selftest uid=app"
    rssh "set -e
        [ -f '$BASE/boot.sh' ] && grep -q 'MIRAGEM_ROOT_PERSIST_BOOT_V2' '$BASE/boot.sh' && [ -f '$BASE/restore_hook.sh' ] || { echo 'staging ausente/antigo; rode stage'; exit 3; }
        /bin/sh -n '$BASE/boot.sh'
        /bin/sh -n '$BASE/restore_hook.sh'
        /bin/sh -n '$BASE/appx/after_root.sh'
        cd '$BASE' && md5sum -c MANIFEST.md5 >/dev/null
        echo 'REMOTE_MANIFEST=OK'
        su app -c '/bin/sh $BASE/boot.sh --check'
        su app -c '/bin/sh $BASE/boot.sh --selftest'
        SHM_PAGES='$HOOK_CONTENT --check'
        su app -c \"true \$SHM_PAGES\" >/tmp/miragem-rp-inject.out 2>&1 || { cat /tmp/miragem-rp-inject.out; exit 4; }
        grep -q 'MIRAGEM_ROOT_PERSIST_BOOT_V2' /tmp/miragem-rp-inject.out || { cat /tmp/miragem-rp-inject.out; exit 4; }
        rm -f /tmp/miragem-rp-inject.out
        echo 'INJECTION_PARSE_OK (executou boot.sh --check via su app sem shared_object_alloc)'
        if [ -f '$HOOK' ]; then echo \"HOOK=ENABLED (nao alterado por check)\"; else echo 'HOOK=disabled'; fi
    " || die "check remoto falhou"
}

cmd_stage() {
    local tmp
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' RETURN
    build_bundle "$tmp/bundle"
    push_bundle "$tmp/bundle"
    info "stage concluido em $BASE (hook NAO foi ativado)"
}

cmd_enable() {
    local confirm="${1:-}"
    [ "$confirm" = "--confirm-enable" ] || die "enable altera $HOOK (boot). Use: root_persist.sh enable --confirm-enable"
    rssh "[ -f '$BASE/boot.sh' ] && grep -q 'MIRAGEM_ROOT_PERSIST_BOOT_V2' '$BASE/boot.sh' && [ -f '$BASE/restore_hook.sh' ]" || die "rode 'stage' antes (staging antigo/V1 nao serve)"
    rssh "set -e
        cd '$BASE' && md5sum -c MANIFEST.md5 >/dev/null
        /bin/sh -n '$BASE/boot.sh'
        su app -c '/bin/sh $BASE/boot.sh --check' >/dev/null
        if [ -f '$HOOK' ]; then
            cp -a '$HOOK' '$BASE/SharedObjectNumPages.pre'
            echo 'HAD_PRE=1' > '$BASE/ENABLED'
            echo \"backup: $BASE/SharedObjectNumPages.pre\"
        else
            rm -f '$BASE/SharedObjectNumPages.pre'
            echo 'HAD_PRE=0' > '$BASE/ENABLED'
        fi
        printf '%s\n' '$HOOK_CONTENT' > '$HOOK.new'
        chmod 644 '$HOOK.new'
        mv -f '$HOOK.new' '$HOOK'
        sync
        printf '0\n' > '$BASE/attempts'
        chown app:app '$BASE/attempts' 2>/dev/null || chown 501:501 '$BASE/attempts'
        chmod 644 '$BASE/attempts'
        echo \"HOOK=ENABLED content=\$(cat '$HOOK')\"
        echo 'NAO reiniciei a TV; o hook atua no proximo boot (precisa de OK do dono).'
    " || die "falha ao enable"
    info "rollback a quente: ROKU_HOST=$TV bash tools/root_persist.sh disable"
}

cmd_disable() {
    rssh "set -e
        if [ -f '$HOOK' ]; then
            cur=\$(cat '$HOOK' 2>/dev/null | tr -d '\r\n')
            if [ \"\$cur\" = '$HOOK_CONTENT' ]; then
                rm -f '$HOOK'
            else
                echo \"HOOK tem conteudo diferente do nosso; removendo mesmo assim? use --force\" >&2
                exit 5
            fi
        fi
        if [ -f '$BASE/SharedObjectNumPages.pre' ]; then
            mv -f '$BASE/SharedObjectNumPages.pre' '$HOOK'
            echo 'backup restaurado em $HOOK'
        fi
        rm -f '$BASE/ENABLED'
        if [ -d '$BASE' ]; then
            printf '0\n' > '$BASE/attempts' 2>/dev/null || true
            chown app:app '$BASE/attempts' 2>/dev/null || true
        fi
        sync
        if [ -f '$HOOK' ]; then echo \"HOOK=present (restaurado)\"; else echo 'HOOK=disabled'; fi
        echo 'boot hook removido/desativado (sem reboot)'
    " || die "falha ao disable"
}

cmd_force_disable() {
    rssh "set -e
        rm -f '$HOOK' '$BASE/SharedObjectNumPages.pre' '$BASE/ENABLED'
        sync
        echo 'HOOK=forced-disabled'
    "
}

cmd_purge() {
    [ "${1:-}" = "--confirm-purge" ] || die "purge apaga $BASE. Use: root_persist.sh purge --confirm-purge"
    rssh "set -e
        if [ -f '$HOOK' ]; then echo 'hook ainda ativo; rode disable antes' >&2; exit 6; fi
        rm -rf '$BASE'
        echo 'PURGED $BASE'
    "
}

# compat: disable --force
if [ "${1:-}" = "disable" ] && [ "${2:-}" = "--force" ]; then
    cmd_force_disable; exit 0
fi

case "${1:-}" in
    status) cmd_status ;;
    stage) cmd_stage ;;
    check|dry-run) cmd_check ;;
    enable) cmd_enable "${2:-}" ;;
    disable) cmd_disable ;;
    purge) cmd_purge "${2:-}" ;;
    -h|--help|help)
        sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//' ;;
    *) die "uso: status|stage|check|enable --confirm-enable|disable|purge --confirm-purge" ;;
esac
