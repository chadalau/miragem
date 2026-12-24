#!/usr/bin/env bash
# root_persist.sh - persistencia de root no boot (V2, H536X validado + alvos
# derivados experimentais). H536X 15.0.4.5537 / 4.9.118 / 04E05537A usa o
# caminho legacy 1.2.0 (MODE=validated); H536X 15.3.4.2402 / DDG.34E02402A foi
# validada em reboot real no caminho runtime-config v2 (MODE=experimental).
# Outros alvos usam target.env derivado (runtime-config) com validacao estrita
# e modo experimental (exigem confirmacao explicita de risco).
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

# md5 dos binarios validados no H536X (app 1.2.9; after_root_orig inclui Privacy auto)
EXPECT_GX="99f5bbc5174afe917fd04425ad389003"
EXPECT_AFTER="7d24766bfee848d2edc4abdc440bbd5b"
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

# Valida target.env derivado (mesmas regras do payload.js/boot): sem TODO,
# offsets hex32, faixas, arch ARM, supported=1, flags/apply coerentes.
# $2/$3 opcionais: kernel/build-info reais da TV para exigir match exato.
validate_target_env() {
    local f="$1" ek="${2:-}" eb="${3:-}"
    [ -f "$f" ] || return 1
    if grep -qi 'TODO' "$f"; then return 1; fi
    awk -v ek="$ek" -v eb="$eb" '
    function hx(s){ return s ~ /^0x[0-9a-fA-F]{1,8}$/ }
    function hexval(s,   i,c,n,t){ t=tolower(s); sub(/^0x/,"",t); n=0; for(i=1;i<=length(t);i++){ c=index("0123456789abcdef", substr(t,i,1))-1; if(c<0) return -1; n=n*16+c } return n }
    BEGIN {
        split("_stext init_cred tcp_wmem_data __per_cpu_offset runqueues rq_curr rq_idle task_fs task_nsproxy task_real_cred task_cred fs_root mnt_namespace_root rb_erase current_chrooted page_offset task_size thread_size grsec_block grsec_lock", req, " ")
        split("_stext init_cred tcp_wmem_data __per_cpu_offset runqueues rb_erase current_chrooted", addr, " ")
        split("rq_curr rq_idle task_fs task_nsproxy task_real_cred task_cred fs_root mnt_namespace_root", small, " ")
        bad = 0; nflags = 0
    }
    {
        line = $0; sub(/\r$/, "", line); sub(/#.*/, "", line)
        if (line == "") next
        i = index(line, "="); if (i < 2) next
        k = substr(line, 1, i - 1); v = substr(line, i + 1)
        if (k ~ /^flag\./) { if (!hx(v)) { print "flag invalida: " k "=" v > "/dev/stderr"; bad = 1 } else { nflags++; flags[k] = v } }
        else val[k] = v
    }
    END {
        if (bad) exit 1
        for (i in req) { k = req[i]; if (val[k] == "" || !hx(val[k])) { print "campo ausente/invalido: " k > "/dev/stderr"; exit 1 } }
        if (val["supported"] != "1") { print "supported!=1" > "/dev/stderr"; exit 1 }
        if (val["format"] != "1") { print "format!=1" > "/dev/stderr"; exit 1 }
        if (tolower(val["arch"]) !~ /arm/) { print "arch invalido" > "/dev/stderr"; exit 1 }
        if (val["apply"] == "") { print "apply vazio" > "/dev/stderr"; exit 1 }
        if (nflags < 1) { print "sem flags" > "/dev/stderr"; exit 1 }
        po = hexval(val["page_offset"]); ts = hexval(val["task_size"]); th = hexval(val["thread_size"])
        if (po < 1073741824) { print "page_offset invalido" > "/dev/stderr"; exit 1 }
        if (!(ts > 0 && ts <= po)) { print "task_size invalido" > "/dev/stderr"; exit 1 }
        if (!(th >= 4096 && th <= 65536)) { print "thread_size invalido" > "/dev/stderr"; exit 1 }
        t = th; while (t > 1) { if (t % 2 != 0) { print "thread_size nao potencia de 2" > "/dev/stderr"; exit 1 } t = int(t / 2) }
        for (i in addr) { v = hexval(val[addr[i]]); if (!(v >= po && v < 4293918720)) { print "endereco fora da faixa: " addr[i] > "/dev/stderr"; exit 1 } }
        for (i in small) { v = hexval(val[small[i]]); if (!(v > 0 && v < 8192)) { print "offset fora da faixa: " small[i] > "/dev/stderr"; exit 1 } }
        block = hexval(val["grsec_block"]); lock = hexval(val["grsec_lock"])
        if (!(block >= po && block < 4293918720)) { print "grsec_block fora da faixa" > "/dev/stderr"; exit 1 }
        if (!(lock >= po && lock < 4293918720)) { print "grsec_lock fora da faixa" > "/dev/stderr"; exit 1 }
        for (k in flags) { v = hexval(flags[k]); if (v < 0 || v >= 1048576) { print "flag fora da faixa" > "/dev/stderr"; exit 1 } }
        fl = flags["flag.grsec_lock"]
        if (fl == "") { print "flag.grsec_lock ausente" > "/dev/stderr"; exit 1 }
        if (((block + hexval(fl)) % 4294967296) != lock) { print "grsec_lock != grsec_block + flag.grsec_lock" > "/dev/stderr"; exit 1 }
        suf = val["build_suffix"]; bld = val["build"]
        if (suf == "" && bld != "") { n = split(bld, a, "."); suf = a[n] }
        po = hexval(val["page_offset"])
        is_old = (val["kernel"] == "4.9.118" && tolower(val["build"]) ~ /04e05537a/)
        if (val["id"] == "") { print "id ausente"; exit 1 }
        mids = tolower(val["model_ids"]); mnums = tolower(val["model_numbers"]); mnames = tolower(val["model_names"])
        if (mids == "" || mids ~ /(^|,)(\?|unknown|generic|todo)(,|$)/) { print "model_ids ausente/invalido (modelo obrigatorio)" > "/dev/stderr"; exit 1 }
        if (mids ~ /(^|,)h000x(,|$)/) { print "model_ids nao pode usar H000X generico" > "/dev/stderr"; exit 1 }
        if (tolower(val["id"]) ~ /^h536x/) {
            if ((mids mnums mnames) ~ /(^|,)(g000x|e450ac58r)(,|$)/) { print "modelo incompativel com alvo H536X (G000X/E450AC58R)" > "/dev/stderr"; exit 1 }
            if (!(mids ~ /(^|,)h536x(,|$)/) || !(mids ~ /(^|,)ptv24g5yr2cp(,|$)/)) { print "model_ids H536X exige h536x+ptv24g5yr2cp" > "/dev/stderr"; exit 1 }
            if (!(mnums ~ /(^|,)h536x(,|$)/) || !(mnames ~ /(^|,)ptv24g5yr2cp(,|$)/)) { print "H536X exige model_numbers=H536X + model_names=PTV24G5YR2CP (H000X sozinho nao valida)" > "/dev/stderr"; exit 1 }
        }
        split("ghost_buf init_task init_fs init_nsproxy panic_on_oops", req2, " ")
        gv = val["ghostlock_version"]
        sm = tolower(val["stamp_mode"])
        if (sm != "" && sm != "classic" && sm != "v2") { print "stamp_mode invalido (use classic ou v2)"; exit 1 }
        if (is_old) {
            if (val["id"] != "h536x-15.0.4.5537") { print "id legacy inesperado: " val["id"]; exit 1 }
            if (gv != "" && gv != "1") { print "legacy 15.0.4 exige ghostlock_version=1"; exit 1 }
            if (sm == "v2") { print "stamp_mode=v2 proibido no legacy 15.0.4"; exit 1 }
            for (i=1; i<=5; i++) if (val[req2[i]] != "") { print "campo v2 proibido no legacy 15.0.4: " req2[i]; exit 1 }
        } else {
            if (gv != "2") { print "alvo nao-legacy exige ghostlock_version=2"; exit 1 }
            split("ghost_buf init_task init_fs init_nsproxy panic_on_oops", req2, " ")
            for (i in req2) {
                k2 = req2[i]
                if (val[k2] == "" || !hx(val[k2])) { print "campo v2 ausente/invalido: " k2; exit 1 }
            }
            split("ghost_buf init_task init_fs init_nsproxy panic_on_oops", addr2, " ")
            for (i in addr2) { v = hexval(val[addr2[i]]); if (!(v >= po && v < 4293918720)) { print "endereco v2 fora da faixa: " addr2[i]; exit 1 } }
            if ((hexval(val["ghost_buf"]) % 4) != 0) { print "ghost_buf desalinhado"; exit 1 }
        }
        if (ek != "" && val["kernel"] != ek) { print "kernel divergente: " val["kernel"] " != " ek > "/dev/stderr"; exit 1 }
        if (eb != "" && suf != "" && index(eb, suf) == 0 && (bld == "" || index(eb, bld) == 0)) { print "build divergente: " suf " vs " eb > "/dev/stderr"; exit 1 }
        exit 0
    }' "$f"
}

build_bundle() {
    # $1 = diretorio de saida; gera appx/, boot.sh, MANIFEST.md5, SOURCE.txt
    local out="$1"
    [ -f "$ZIP" ] || die "zip do app ausente: $ZIP"
    [ -f "$BOOT_SRC" ] || die "boot script ausente: $BOOT_SRC"
    rm -rf "$out"
    mkdir -p "$out/appx"
    local entries e b tmp tid mode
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
    local tvk="${MIRAGEM_TV_KERNEL:-}" tvb="${MIRAGEM_TV_BUILDINFO:-}"
    local picked_env="" picked_json="" cand_tmp
    # 1) target.env runtime da TV (gerado pelo app) so' vale se casar com kernel/build reais
    if [ -n "${MIRAGEM_TARGET_ENV_OVERRIDE:-}" ] && [ -f "$MIRAGEM_TARGET_ENV_OVERRIDE" ] && \
       validate_target_env "$MIRAGEM_TARGET_ENV_OVERRIDE" "$tvk" "$tvb" >/dev/null 2>&1; then
        cp -f "$MIRAGEM_TARGET_ENV_OVERRIDE" "$out/appx/target.env" || die "falha copiando target.env override"
        picked_env="$MIRAGEM_TARGET_ENV_OVERRIDE"
    fi
    # 2) senao escolhe o target.env embutido em data/targets/*.env que casa com kernel/build da TV
    if [ -z "$picked_env" ] && { [ -n "$tvk" ] || [ -n "$tvb" ]; }; then
        while IFS= read -r e; do
            [ -n "$e" ] || continue
            cand_tmp="$out/.target-env-cand.$$"
            unzip -p "$ZIP" "$e" > "$cand_tmp" 2>/dev/null || continue
            if validate_target_env "$cand_tmp" "$tvk" "$tvb" >/dev/null 2>&1; then
                mv -f "$cand_tmp" "$out/appx/target.env" || die "falha copiando target.env do ZIP"
                picked_env="$e"
                break
            fi
            rm -f "$cand_tmp"
        done < <(unzip -Z1 "$ZIP" 'data/targets/*.env' 2>/dev/null)
    fi
    [ -f "$out/appx/target.env" ] || die "ZIP sem bin/target.env (bundle portatil exige alvo runtime)"
    validate_target_env "$out/appx/target.env" "$tvk" "$tvb" || die "target.env invalido/incompleto/divergente ($out/appx/target.env)"
    tid="$(sed -n 's/^id=//p' "$out/appx/target.env" | head -n 1 | tr -d ' \r\n')"
    # alvo JSON coerente com o env escolhido (runtime, data/targets ou bin/target.json)
    if [ -n "${MIRAGEM_TARGET_JSON_OVERRIDE:-}" ] && [ -f "$MIRAGEM_TARGET_JSON_OVERRIDE" ] && \
       ! grep -qi 'TODO' "$MIRAGEM_TARGET_JSON_OVERRIDE" && \
       grep -Eq "\"id\"[[:space:]]*:[[:space:]]*\"$tid\"" "$MIRAGEM_TARGET_JSON_OVERRIDE"; then
        cp -f "$MIRAGEM_TARGET_JSON_OVERRIDE" "$out/appx/target.json" || die "falha copiando target.json override"
        picked_json="$MIRAGEM_TARGET_JSON_OVERRIDE"
    fi
    if [ -z "$picked_json" ] && unzip -Z1 "$ZIP" "data/targets/$tid.json" 2>/dev/null | grep -qx "data/targets/$tid.json"; then
        cand_tmp="$out/.target-json-cand.$$"
        unzip -p "$ZIP" "data/targets/$tid.json" > "$cand_tmp" || die "falha extraindo target.json do alvo $tid"
        if [ -s "$cand_tmp" ] && ! grep -qi 'TODO' "$cand_tmp"; then
            mv -f "$cand_tmp" "$out/appx/target.json" || die "falha copiando target.json do alvo $tid"
            picked_json="data/targets/$tid.json"
        else
            rm -f "$cand_tmp"
        fi
    fi
    [ -s "$out/appx/target.json" ] || die "target.json ausente/invalido para $tid"
    grep -qi 'TODO' "$out/appx/target.json" && die "target.json contem TODO"
    if [ "$tid" = "h536x-15.0.4.5537" ]; then mode="validated"; else mode="experimental"; fi
    if [ "$mode" = "validated" ]; then
        grep -qx 'ghostlock_version=1' "$out/appx/target.env" || die "target.env legacy sem ghostlock_version=1"
        ! grep -qE '^(ghost_buf|init_task|init_fs|init_nsproxy|panic_on_oops)=' "$out/appx/target.env" || die "target.env legacy com campos v2"
    else
        grep -qx 'ghostlock_version=2' "$out/appx/target.env" || die "target.env experimental sem ghostlock_version=2"
    fi
    if [ "$mode" = "validated" ]; then
        # overrides legacy H536X (mesma ordem do app: legacy por cima do bin/*)
        # after_root.sh vira after_root_orig.sh e e copiado de volta para after_root.sh.
        for e in after_root.sh gx_bind_soft srpatch sroot_tool; do
            tmp="$out/appx/.extract.$$"
            unzip -p "$ZIP" "bin/legacy_h536x/$e" > "$tmp" || die "falha extraindo legacy $e"
            if [ "$e" = "after_root.sh" ]; then
                mv -f "$tmp" "$out/appx/after_root_orig.sh"
            else
                mv -f "$tmp" "$out/appx/$e"
            fi
        done
    else
        # experimental/derivado: usa binarios genericos runtime-config do app
        [ -f "$out/appx/after_root.sh" ] || die "ZIP sem bin/after_root.sh"
        mv -f "$out/appx/after_root.sh" "$out/appx/after_root_orig.sh"
        for req in target.json kernels.json targets.json gx_bind_soft rootagent_clean srpatch sroot_tool miragemd apps.sh miragem-privacy; do
            [ -s "$out/appx/$req" ] || die "bundle experimental sem $req"
        done
        grep -qi 'TODO' "$out/appx/target.json" && die "target.json contem TODO"
        grep -qi 'TODO' "$out/appx/kernels.json" && die "kernels.json contem TODO"
    fi
    cp -f "$HERE/root_persist_restore_hook.sh" "$out/restore_hook.sh"
    cp -f "$HERE/root_persist_restore_hook.sh" "$out/appx/restore_hook.sh"
    # Usa o after_root.sh legacy/runtime original DIRETO (mesmo caminho do app):
    # rootagent_clean executa /tmp/appx/after_root.sh sem wrapper extra; o
    # worker uid=501 monitora install.done, zera attempts e restaura o hook.
    cp -f "$out/appx/after_root_orig.sh" "$out/appx/after_root.sh"
    cp -f "$BOOT_SRC" "$out/boot.sh"
    printf '%s\n' "$mode" > "$out/MODE"
    chmod 755 "$out/boot.sh" "$out/restore_hook.sh"
    chmod 644 "$out/MODE"
    chmod 755 "$out/appx"/*
    # valida hashes criticos somente no alvo H536X validado (legacy 1.2.0)
    local pair exp got
    if [ "$mode" = "validated" ]; then
        for pair in "gx_bind_soft:$EXPECT_GX" "after_root_orig.sh:$EXPECT_AFTER" \
                    "srpatch:$EXPECT_SRPATCH" "sroot_tool:$EXPECT_SROOT" \
                    "rootagent_clean:$EXPECT_RA"; do
            b="${pair%%:*}"; exp="${pair#*:}"
            got="$(md5_file "$out/appx/$b")"
            [ "$got" = "$exp" ] || die "hash de $b nao confere com H536X validado (got=$got exp=$exp)"
        done
    fi
    sh -n "$out/appx/after_root.sh" || die "after_root.sh com sintaxe invalida"
    sh -n "$out/boot.sh" || die "boot.sh com sintaxe invalida"
    ( cd "$out" && md5sum appx/* > MANIFEST.md5 )
    {
        echo "created=$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
        echo "source_zip=$(basename "$ZIP")"
        echo "source_zip_md5=$(md5_file "$ZIP")"
        echo "target_id=$tid"
        echo "gx_bind_soft_md5=$(md5_file "$out/appx/gx_bind_soft")"
        echo "after_root_md5=$(md5_file "$out/appx/after_root_orig.sh")"
        echo "mode=$mode"
    } > "$out/SOURCE.txt"
    info "bundle local ok: $(wc -l < "$out/MANIFEST.md5") arquivos; target=$tid mode=$mode; source zip md5 $(md5_file "$ZIP")"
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
        cp -f /tmp/miragem-rp.stage/MODE '$BASE/MODE' 2>/dev/null || printf 'validated\n' > '$BASE/MODE'
        rm -rf /tmp/miragem-rp.stage
        chown -R 0:0 '$BASE/appx' '$BASE/boot.sh' '$BASE/restore_hook.sh' '$BASE/MANIFEST.md5' '$BASE/SOURCE.txt' '$BASE/MODE' 2>/dev/null || true
        chmod 755 '$BASE' '$BASE/boot.sh' '$BASE/restore_hook.sh' '$BASE/appx'
        find '$BASE/appx' -type f -exec chmod 755 {} \;
        chmod 644 '$BASE/MANIFEST.md5' '$BASE/SOURCE.txt' '$BASE/MODE'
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
            echo \"STAGE=present files=\$(ls '$BASE/appx' | wc -l) attempts=\$(cat '$BASE/attempts' 2>/dev/null || echo 0) mode=\$(cat '$BASE/MODE' 2>/dev/null || echo '?') target_id=\$(sed -n 's/^id=//p' '$BASE/appx/target.env' 2>/dev/null | head -n 1)\"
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
    local tmp tv_kr tv_bi
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' RETURN
    tv_kr="$(rssh 'uname -r' 2>/dev/null | tr -d '\r\n')" || die "falha ao consultar kernel da TV (SSH/root)"
    tv_bi="$(rssh 'cat /etc/build-info 2>/dev/null' 2>/dev/null | tr -d '\r\n')" || tv_bi=""
    if [ -z "${MIRAGEM_TARGET_ENV_OVERRIDE:-}" ]; then
        if rssh "cat /tmp/appx/target.env 2>/dev/null" > "$tmp/tv-target.env" 2>/dev/null && [ -s "$tmp/tv-target.env" ] && ! grep -qi 'TODO' "$tmp/tv-target.env"; then
            MIRAGEM_TARGET_ENV_OVERRIDE="$tmp/tv-target.env"
            export MIRAGEM_TARGET_ENV_OVERRIDE
        fi
    fi
    if [ -z "${MIRAGEM_TARGET_JSON_OVERRIDE:-}" ]; then
        if rssh "cat /tmp/appx/target.json 2>/dev/null" > "$tmp/tv-target.json" 2>/dev/null && [ -s "$tmp/tv-target.json" ] && ! grep -qi 'TODO' "$tmp/tv-target.json"; then
            MIRAGEM_TARGET_JSON_OVERRIDE="$tmp/tv-target.json"
            export MIRAGEM_TARGET_JSON_OVERRIDE
        fi
    fi
    MIRAGEM_TV_KERNEL="$tv_kr" MIRAGEM_TV_BUILDINFO="$tv_bi" build_bundle "$tmp/bundle"
    push_bundle "$tmp/bundle"
    info "stage concluido em $BASE (hook NAO foi ativado; kernel=$tv_kr build=$tv_bi)"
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
