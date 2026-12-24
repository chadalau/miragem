#!/bin/sh
# root_persist_boot.sh - hook de boot (uid=501/app) para o H536X (15.0.4.5537
# legacy validado e 15.3.4.2402 runtime-config/experimental validado em reboot)
# e alvos runtime-config v2 (ex.: 3940X2 16.0.4.853 com stamp_mode=classic).
#
# Instalado em /nvram/miragem/rootpersist/boot.sh. E' chamado pelo comando
# injetado em /nvram/SharedObjectNumPages lido por /etc/init.d/S20nvram_sharedobject:
#
#   su app -c "shared_object_alloc ; /bin/sh /nvram/miragem/rootpersist/boot.sh"
#
# Assim o shared_object_alloc continua sendo chamado SEM argumentos (tamanho
# stock do /tmp/ipc/SharedObjects) e o hook roda como uid=501 no boot, sem
# depender de dev=1, app, Ginga ou PC.
#
# Modos:
#   boot.sh            -> (boot) valida tudo e destaca o worker em background
#                         SEM bloquear o rcS (bloquear ~20s estoura o watchdog);
#                         worker aguarda settle, restaura o hook e faz o gx
#   boot.sh --check    -> somente leitura/validacao (nao explora)
#   boot.sh --selftest -> testa staging/exec como uid atual em /tmp (nao explora)
#   boot.sh --worker   -> interno (rodado destacado); faz GhostLock -> root,
#                         monitora install.done, zera attempts e mantem watcher
#
# Seguranca:
# - nao faz flash/MTD/U-Boot/update; nao altera plugins/LinkDB/apps;
# - so roda GhostLock com kernel 4.9.118 e sufixo de build 04E05537A
#   conferidos + manifest MD5 do bundle;
# - verifica MD5 de todos os arquivos do bundle antes de executar;
# - limite de tentativas persistente (default 3) evita bootloop se o kernel
#   reiniciar antes de root/manager subirem; tentativas volta a 0 no sucesso.

PATH=/bin:/sbin:/usr/bin:/usr/sbin
BASE="${MIRAGEM_RP_BASE:-/nvram/miragem/rootpersist}"
APPX="${MIRAGEM_RP_APPX:-/tmp/appx}"
MAX_ATTEMPTS="${MIRAGEM_RP_MAX_ATTEMPTS:-3}"
MARKER="MIRAGEM_ROOT_PERSIST_BOOT_V2"
SETTLE_UPTIME="${MIRAGEM_RP_SETTLE_UPTIME:-45}"

say() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo '?')" "$*"
}

diag() {
    read _up _rest < /proc/uptime 2>/dev/null
    read _bid _rest < /proc/sys/kernel/random/boot_id 2>/dev/null
    printf '[up=%s pid=%s boot=%s] %s\n' "${_up:-?}" "$$" "${_bid:-?}" "$*" >> "$BASE/boot-diag.log" 2>/dev/null || true
}

die() {
    say "ERRO: $*"
    exit 1
}

target_mode() {
    m="${MIRAGEM_RP_MODE:-}"
    if [ -z "$m" ] && [ -f "$BASE/MODE" ]; then
        m=$(cat "$BASE/MODE" 2>/dev/null | tr -d ' \r\n')
    fi
    case "$m" in
        legacy-h536x|validated) printf 'validated' ;;
        runtime-config|experimental) printf 'experimental' ;;
        "") printf 'validated' ;;
        *) printf '%s' "$m" ;;
    esac
}

# Deteccao dinamica do mecanismo (sem hardcode de modelo): procura init script
# que leia /nvram/SharedObjectNumPages e chame shared_object_alloc. Devolve
# "<init_script>|<hook_path>". Fallback: S20nvram_sharedobject + caminho padrao.
detect_mechanism() {
    init=""
    if [ -f /etc/init.d/S20nvram_sharedobject ] && grep -q 'SharedObjectNumPages' /etc/init.d/S20nvram_sharedobject 2>/dev/null; then
        init="/etc/init.d/S20nvram_sharedobject"
    else
        for f in /etc/init.d/*; do
            [ -f "$f" ] || continue
            if grep -q 'SharedObjectNumPages' "$f" 2>/dev/null && grep -q 'shared_object_alloc' "$f" 2>/dev/null; then
                init="$f"; break
            fi
        done
    fi
    hook="/nvram/SharedObjectNumPages"
    if [ -n "$init" ]; then
        hp=$(sed -n 's/.*["'"'"']\([^"'"'"']*SharedObjectNumPages[^"'"'"']*\)["'"'"'].*/\1/p' "$init" 2>/dev/null | head -n 1)
        case "$hp" in /nvram/*|/tmp/*|/var/*) hook="$hp" ;; esac
    fi
    printf '%s|%s' "${init:-none}" "$hook"
}

# Valida target.env derivado completo (sem TODO, offsets hex32, faixas,
# superroot/flags coerentes) e coerente com kernel/build atuais.
target_env_ok() {
    f="$1"; kr="$2"; bi="$3"
    [ -f "$f" ] || { say "target.env ausente: $f"; return 1; }
    grep -qi 'TODO' "$f" && { say "target.env contem TODO; abortado"; return 1; }
    awk -v kr="$kr" -v bi="$bi" '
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
        if (k ~ /^flag\./) { if (!hx(v)) { bad = 1 } else { nflags++; flags[k] = v } }
        else val[k] = v
    }
    END {
        if (bad) exit 1
        for (i in req) { k = req[i]; if (val[k] == "" || !hx(val[k])) { print "campo ausente/invalido: " k; exit 1 } }
        if (val["kernel"] != kr) { print "kernel divergente"; exit 1 }
        if (val["supported"] != "1") { print "supported!=1"; exit 1 }
        if (tolower(val["arch"]) !~ /arm/) { print "arch invalido"; exit 1 }
        if (val["format"] != "1") { print "format!=1"; exit 1 }
        suf = val["build_suffix"]; bld = val["build"]
        if (suf == "" && bld != "") { n = split(bld, a, "."); suf = a[n] }
        if (suf != "" && index(bi, suf) == 0 && (bld == "" || index(bi, bld) == 0)) { print "build divergente"; exit 1 }
        po = hexval(val["page_offset"])
        is_old = (val["kernel"] == "4.9.118" && tolower(val["build"]) ~ /04e05537a/)
        if (val["id"] == "") { print "id ausente"; exit 1 }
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
        if (val["apply"] == "") { print "apply vazio"; exit 1 }
        if (nflags < 1) { print "sem flags"; exit 1 }
        po = hexval(val["page_offset"]); ts = hexval(val["task_size"]); th = hexval(val["thread_size"])
        if (po < 1073741824) { print "page_offset invalido"; exit 1 }
        if (!(ts > 0 && ts <= po)) { print "task_size invalido"; exit 1 }
        if (!(th >= 4096 && th <= 65536)) { print "thread_size invalido"; exit 1 }
        t = th; while (t > 1) { if (t % 2 != 0) { print "thread_size nao potencia de 2"; exit 1 } t = int(t / 2) }
        for (i in addr) { v = hexval(val[addr[i]]); if (!(v >= po && v < 4293918720)) { print "endereco fora da faixa: " addr[i]; exit 1 } }
        for (i in small) { v = hexval(val[small[i]]); if (!(v > 0 && v < 8192)) { print "offset fora da faixa: " small[i]; exit 1 } }
        block = hexval(val["grsec_block"]); lock = hexval(val["grsec_lock"])
        if (!(block >= po && block < 4293918720)) { print "grsec_block fora da faixa"; exit 1 }
        if (!(lock >= po && lock < 4293918720)) { print "grsec_lock fora da faixa"; exit 1 }
        for (k in flags) { v = hexval(flags[k]); if (v < 0 || v >= 1048576) { print "flag fora da faixa"; exit 1 } }
        fl = flags["flag.grsec_lock"]
        if (fl == "") { print "flag.grsec_lock ausente"; exit 1 }
        if (((block + hexval(fl)) % 4294967296) != lock) { print "grsec_lock != grsec_block + flag.grsec_lock"; exit 1 }
        exit 0
    }' "$f"
}

target_ok() {
    kr=$(uname -r 2>/dev/null)
    bi=$(cat /etc/build-info 2>/dev/null)
    tm=$(target_mode)
    case "$tm" in
        validated)
            # alvo validado: H536X 15.0.4.5537 / kernel 4.9.118 / legacy 1.2.0
            [ "$kr" = "4.9.118" ] || { say "kernel inesperado: ${kr:-?}"; return 1; }
            echo "$bi" | grep -q "04E05537A" || { say "build-info sem 04E05537A"; return 1; }
            tid=$(sed -n 's/^id=//p' "$BASE/appx/target.env" 2>/dev/null | head -n 1)
            [ "$tid" = "h536x-15.0.4.5537" ] || { say "target.env id inesperado no modo validated: ${tid:-ausente}"; return 1; }
            target_env_ok "$BASE/appx/target.env" "$kr" "$bi" || { say "target.env validated invalido/divergente"; return 1; }
            grep -qx 'ghostlock_version=1' "$BASE/appx/target.env" || { say "target.env validated sem ghostlock_version=1"; return 1; }
            ! grep -qE '^(ghost_buf|init_task|init_fs|init_nsproxy|panic_on_oops)=' "$BASE/appx/target.env" || { say "target.env validated com campos v2"; return 1; }
            return 0
            ;;
        experimental)
            target_env_ok "$BASE/appx/target.env" "$kr" "$bi" || { say "target.env experimental invalido/divergente"; return 1; }
            grep -qx 'ghostlock_version=2' "$BASE/appx/target.env" || { say "target.env experimental sem ghostlock_version=2"; return 1; }
            [ -f "$BASE/appx/target.json" ] || { say "target.json ausente"; return 1; }
            if grep -qi 'TODO' "$BASE/appx/target.json" 2>/dev/null; then say "target.json contem TODO"; return 1; fi
            return 0
            ;;
        *)
            say "modo desconhecido: $tm"
            return 1
            ;;
    esac
}

verify_manifest() {
    [ -f "$BASE/MANIFEST.md5" ] || { say "MANIFEST.md5 ausente"; return 1; }
    [ -d "$BASE/appx" ] || { say "appx ausente"; return 1; }
    saved_pwd=$(pwd 2>/dev/null || echo /)
    cd "$BASE" || return 1
    bad=0
    while read -r sum f; do
        [ -n "$sum" ] || continue
        case "$f" in
            \*|'') continue ;;
        esac
        if [ ! -f "$f" ]; then
            say "manifest: faltando $f"
            bad=1
            continue
        fi
        got=$(/usr/bin/md5sum "$f" 2>/dev/null)
        got=${got%% *}
        if [ "$got" != "$sum" ]; then
            say "manifest: md5 divergente $f (got=$got exp=$sum)"
            bad=1
        fi
    done < "$BASE/MANIFEST.md5"
    cd "$saved_pwd" 2>/dev/null || cd /
    [ "$bad" = 0 ] || return 1
    for req in appx/gx_bind_soft appx/rootagent_clean appx/after_root.sh \
               appx/after_root_orig.sh appx/restore_hook.sh appx/target.env \
               appx/target.json appx/kernels.json appx/targets.json \
               appx/srpatch appx/sroot_tool appx/miragemd appx/apps.sh \
               appx/miragem-privacy appx/ssh_dropbear appx/ssh_start.sh \
               boot.sh restore_hook.sh; do
        [ -f "$BASE/$req" ] || { say "obrigatorio ausente: $req"; return 1; }
    done
    return 0
}

uptime_s() {
    set -- $(cat /proc/uptime 2>/dev/null)
    printf '%s' "${1:-0}"
}

preserve_logs() {
    for pair in "gx.log:last-boot-gx.log" "rootagent.log:last-boot-rootagent.log" "after.log:last-boot-after.log"; do
        src=${pair%%:*}; dst=${pair#*:}
        if [ -f "$APPX/$src" ]; then
            cp -f "$APPX/$src" "$BASE/$dst" 2>/dev/null || true
        fi
    done
}

wait_for_settle() {
    # Boot normal (rcS NAO e' bloqueado) precisa terminar e o Application
    # iniciar antes do GhostLock. O worker fica em background (setsid) e
    # espera uptime minimo + /tmp/app_perf/start_app.
    i=0
    last=""
    while [ "$i" -lt 120 ]; do
        up=$(uptime_s); up=${up%%.*}
        load1=$(awk '{print $1}' /proc/loadavg 2>/dev/null)
        if [ "$up" -ge "$SETTLE_UPTIME" ] 2>/dev/null && [ -f /tmp/app_perf/start_app ]; then
            say "settle=uptime_min uptime=$up min=$SETTLE_UPTIME start_app=yes load1=$load1"
            diag "worker: settle=uptime_min uptime=$up min=$SETTLE_UPTIME load1=$load1"
            return 0
        fi
        key="$up/$load1"
        if [ $((i % 5)) -eq 0 ] && [ "$key" != "$last" ]; then
            last=$key
            say "worker: aguardando settle uptime=$up min=$SETTLE_UPTIME load1=$load1 start_app=$([ -f /tmp/app_perf/start_app ] && echo yes || echo no) i=$i"
        fi
        sleep 1
        i=$((i + 1))
    done
    say "settle=timeout120 uptime=$(uptime_s) load1=$load1"
    diag "worker: settle=timeout120 uptime=$(uptime_s) load1=$load1"
    return 0
}

already_active() {
    # uid=501 nao le /proc/sys/kernel/grsecurity/* (0600 root); usa sinais
    # legiveis: install.done/after.log do after_root e pidof (se visivel).
    [ "$(id -u 2>/dev/null)" = "0" ] && return 0
    lk=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null || true)
    [ "$lk" = "0" ] && return 0
    if [ -f "$APPX/install.done" ] && [ -f "$APPX/after.log" ] && \
       grep -q 'STATUS uid=0 ' "$APPX/after.log" 2>/dev/null && \
       grep -q 'findtask=0 lock=0 superroot=ok' "$APPX/after.log" 2>/dev/null; then
        return 0
    fi
    if [ -n "$(/bin/busybox pidof miragemd 2>/dev/null)" ]; then
        return 0
    fi
    return 1
}

read_attempts() {
    n=$(cat "$BASE/attempts" 2>/dev/null | tr -dc '0-9')
    [ -n "$n" ] || n=0
    printf '%s' "$n"
}

write_attempts() {
    printf '%s\n' "$1" > "$BASE/attempts.new" 2>/dev/null || return 1
    mv -f "$BASE/attempts.new" "$BASE/attempts" 2>/dev/null || return 1
    sync 2>/dev/null || true
    return 0
}

do_check() {
    say "check: $MARKER"
    say "uid=$(id -u 2>/dev/null) app=$(id -un 2>/dev/null || echo '?')"
    say "uname=$(uname -a 2>/dev/null)"
    say "build=$(cat /etc/build-info 2>/dev/null | tr -d '\r\n') plid=$(cat /etc/BUILD_PLID 2>/dev/null | tr -d '\r\n')"
    say "grsec_lock=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null || echo unreadable) findtask=$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null || echo unreadable) tpe=$(cat /proc/sys/kernel/grsecurity/tpe 2>/dev/null || echo unreadable)"
    say "cmdline_dev1=$(grep -c 'dev=1' /proc/cmdline 2>/dev/null || true)"
    mech=$(detect_mechanism)
    mi=${mech%%|*}; mh=${mech#*|}
    [ -n "$mi" ] && [ "$mi" != "none" ] && mp=1 || mp=0
    say "mechanism_present=$mp init=$mi hook_path=$mh"
    tid=$(sed -n 's/^id=//p' "$BASE/appx/target.env" 2>/dev/null | head -n 1)
    say "target_id=${tid:-?} mode=$(target_mode) kernel=$(uname -r 2>/dev/null || echo '?')"
    if target_ok; then
        say "target=OK"
    else
        say "target=MISMATCH"
        return 1
    fi
    if verify_manifest; then
        say "manifest=OK files=$(ls "$BASE/appx" 2>/dev/null | wc -l | tr -d ' ')"
    else
        say "manifest=FAIL"
        return 1
    fi
    if already_active; then
        say "state=ALREADY_ACTIVE (boot hook faria no-op)"
    else
        say "state=COLD_BOOT_CANDIDATE (lock!=0 e sem miragemd/install.done)"
    fi
    say "attempts=$(read_attempts)/$MAX_ATTEMPTS"
    return 0
}

do_selftest() {
    d="/tmp/miragem-rp-selftest.$$"
    say "selftest: $d"
    rm -rf "$d" 2>/dev/null || true
    mkdir -p "$d" || die "selftest mkdir falhou"
    chmod 700 "$d" || die "selftest chmod falhou"
    cp /bin/busybox "$d/busybox" || die "selftest cp busybox falhou"
    chmod 755 "$d/busybox" || die "selftest chmod busybox falhou"
    out=$("$d/busybox" id 2>&1) || { rm -rf "$d"; die "selftest exec busybox falhou: $out"; }
    say "selftest exec: $out"
    case "$out" in
        *"uid=$(id -u)"*) : ;;
        *) rm -rf "$d"; die "selftest uid inesperado";;
    esac
    cp "$BASE/appx/gx_bind_soft" "$d/gx_bind_soft" || { rm -rf "$d"; die "selftest cp bundle falhou"; }
    chmod 755 "$d/gx_bind_soft" || { rm -rf "$d"; die "selftest chmod bundle falhou"; }
    [ -x "$d/gx_bind_soft" ] || { rm -rf "$d"; die "selftest bundle nao executavel"; }
    [ "$(ls -ld "$d" | awk '{print $1}')" = "drwx------" ] || say "selftest aviso: modo do dir mudou"
    rm -rf "$d" || true
    say "selftest=OK (exec uid=$(id -u) em dir proprio; gx_bind_soft NAO executado)"
    return 0
}

do_worker() {
    diag "worker: start uid=$(id -u 2>/dev/null) cg=$(tr '\n' ';' < /proc/self/cgroup 2>/dev/null)"
    # Log persistente pequeno (sobrevive a reboot para diagnostico).
    if : > "$BASE/last-boot.log" 2>/dev/null; then
        exec >> "$BASE/last-boot.log" 2>&1
    fi
    set -- $(cat /proc/$$/stat 2>/dev/null)
    pgrp=${5:-?}; sid=${6:-?}
    say "worker: $MARKER start uid=$(id -u 2>/dev/null) pid=$$ ppid=$PPID pgrp=$pgrp sid=$sid uptime=$(uptime_s)"
    say "worker: oom_score_adj=$(cat /proc/self/oom_score_adj 2>/dev/null || echo '?')"
    target_ok || die "target mismatch; GhostLock abortado"
    verify_manifest || die "manifest invalido; GhostLock abortado"

    if ! mkdir /tmp/miragem-rootpersist-worker.lock 2>/dev/null; then
        say "worker: ja existe worker nesta sessao (/tmp/miragem-rootpersist-worker.lock); saindo"
        exit 0
    fi
    if already_active; then
        say "worker: root/superroot ja ativo; nada a fazer"
        exit 0
    fi
    lk=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null || true)
    if [ -n "$lk" ] && [ "$lk" != "1" ]; then
        say "worker: grsec_lock='$lk' (esperado 1 em boot limpo); abortando por seguranca"
        exit 0
    fi

    n=$(read_attempts)
    if [ "$n" -ge "$MAX_ATTEMPTS" ]; then
        say "worker: limite de tentativas atingido ($n/$MAX_ATTEMPTS); abortando (remova /nvram/SharedObjectNumPages ou rode disable)"
        exit 0
    fi
    new=$((n + 1))
    write_attempts "$new" || die "nao consegui gravar attempts; abortando"
    say "worker: tentativa $new/$MAX_ATTEMPTS"

    # Boot normal: espera o sistema/Application assentar antes do GhostLock,
    # mas SEM bloquear o rcS (bloquear ~20s estoura o watchdog do boot).
    wait_for_settle

    # Reconfere o bundle e so entao monta /tmp/appx (depois do boot assentar).
    verify_manifest || die "manifest invalido pos-settle; GhostLock abortado"
    umask 022
    rm -rf "$APPX" 2>/dev/null || true
    mkdir -p "$APPX" || die "mkdir $APPX falhou"
    chmod 700 "$APPX" || die "chmod $APPX falhou"
    for f in "$BASE/appx"/*; do
        [ -f "$f" ] || continue
        b=${f##*/}
        cp -f "$f" "$APPX/$b" || die "cp $b falhou"
        chmod 755 "$APPX/$b" || die "chmod $b falhou"
    done
    for req in gx_bind_soft rootagent_clean after_root.sh after_root_orig.sh \
               restore_hook.sh srpatch sroot_tool; do
        [ -x "$APPX/$req" ] || die "$req nao ficou executavel em $APPX"
    done
    say "worker: bundle copiado para $APPX uptime=$(uptime_s) (owner uid=$(id -u))"

    # Mesmo padrao validado pelo app Miragem 1.2.x (validated legacy ou
    # experimental runtime-config): subshell fecha fds 0..127, mas preserva
    # stderr direto em $BASE para diagnostico persistente (sem herdar fds do
    # app/rcS), e usa setsid.
    say "worker: target_mode=$(target_mode) target_id=$(sed -n 's/^id=//p' "$BASE/appx/target.env" 2>/dev/null | head -n 1)"
    # Recria o hook antes do GhostLock: se a TV der panic/reboot na corrida, o
    # proximo boot tenta de novo (limitado por attempts). O Application ja
    # apagou o hook no startup; S20 nao o le de novo nesta sessao.
    if [ -x "$BASE/restore_hook.sh" ]; then
        /bin/sh "$BASE/restore_hook.sh" >> "$BASE/last-boot.log" 2>&1 || true
    fi
    diag "worker: launched gx uptime=$(uptime_s) appx=$APPX load=$(cat /proc/loadavg 2>/dev/null)"
    # Mesmo padrao exato do app Miragem 1.2.x: fecha TODOS os fds 0..127
    # (sem redirecionar 0/1/2) e usa setsid; gx_bind_soft esc.
    ( cd /; i=0; while [ "$i" -lt 128 ]; do eval "exec $i>&-"; i=$((i+1)); done; exec /bin/busybox setsid "$APPX/gx_bind_soft" esc )
    grc=$?
    say "worker: gx_bind_soft retornou rc=$grc uptime=$(uptime_s)"
    diag "worker: gx returned rc=$grc uptime=$(uptime_s)"
    # GhostLock leva ~18-22 s e a corrida e' sensivel a CPU/scheduler: fica
    # quieto (sem logs/copias) durante a janela critica para nao perturbar.
    sleep 25
    preserve_logs

    waited=25
    beats=0
    while [ "$waited" -lt 600 ]; do
        if [ -f "$APPX/after.log" ] && grep -q 'SUPERROOT FAIL' "$APPX/after.log" 2>/dev/null; then
            preserve_logs
            say "worker: FALHA superroot (after.log SUPERROOT FAIL); NAO declara root+superroot ativos; attempts=$new/$MAX_ATTEMPTS uptime=$(uptime_s)"
            diag "worker: SUPERROOT FAIL attempts=$new uptime=$(uptime_s)"
            exit 0
        fi
        if [ -f "$APPX/install.done" ]; then
            if grep -q 'STATUS uid=0 ' "$APPX/after.log" 2>/dev/null && \
               grep -q 'findtask=0 lock=0 superroot=ok' "$APPX/after.log" 2>/dev/null; then
                preserve_logs
                if [ -x "$BASE/restore_hook.sh" ]; then
                    /bin/sh "$BASE/restore_hook.sh" >> "$BASE/last-boot.log" 2>&1 || true
                fi
                write_attempts 0 || true
                say "worker: SUCCESS root+superroot+manager ativos (install.done+findtask=0+lock=0+superroot=ok); attempts=0 uptime=$(uptime_s)"
                diag "worker: SUCCESS install_done=yes findtask=0 lock=0 superroot=ok attempts=0 uptime=$(uptime_s)"
                # Watcher uid=501 (pode escrever o hook): mantem o hook recriado
                # enquanto ENABLED existir, sem wrapper root no caminho do boot.
                wi=0
                while [ -f "$BASE/ENABLED" ]; do
                    /bin/sh "$BASE/restore_hook.sh" >/dev/null 2>&1 || true
                    wi=0
                    while [ "$wi" -lt 15 ] && [ -f "$BASE/ENABLED" ]; do
                        sleep 1
                        wi=$((wi + 1))
                    done
                done
                exit 0
            fi
        fi
        if [ $((beats % 5)) -eq 0 ]; then
            preserve_logs
            say "worker: heartbeat uptime=$(uptime_s) waited=${waited}s install_done=$([ -f "$APPX/install.done" ] && echo yes || echo no) gx_log=$([ -f "$APPX/gx.log" ] && echo yes || echo no) after_log=$([ -f "$APPX/after.log" ] && echo yes || echo no)"
            diag "worker: beat waited=${waited}s install_done=$([ -f "$APPX/install.done" ] && echo yes || echo no) after_log=$([ -f "$APPX/after.log" ] && echo yes || echo no)"
        fi
        beats=$((beats + 1))
        sleep 2
        waited=$((waited + 2))
    done
    preserve_logs
    if [ -x "$BASE/restore_hook.sh" ]; then
        /bin/sh "$BASE/restore_hook.sh" >> "$BASE/last-boot.log" 2>&1 || true
    fi
    say "worker: timeout 600s aguardando install.done+STATUS uid=0; attempts ficou em $new/$MAX_ATTEMPTS uptime=$(uptime_s)"
    exit 0
}

case "${1:-}" in
    --check) do_check; exit $? ;;
    --selftest) do_check >/dev/null 2>&1 || exit 1; do_selftest; exit $? ;;
    --worker) do_worker; exit $? ;;
    --help|-h)
        sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
        exit 0 ;;
    "")
        diag "main: start uid=$(id -u 2>/dev/null) pid=$$ ppid=$PPID uptime=$(uptime_s) parent=$(cat /proc/$PPID/comm 2>/dev/null) pcg=$(tr '\n' ';' < /proc/self/cgroup 2>/dev/null)"
        target_ok || die "target mismatch"
        verify_manifest || die "manifest invalido"
        if already_active; then
            say "root/superroot ja ativo; boot hook no-op"
            diag "main: already_active no-op"
            exit 0
        fi
        umask 022
        set -- $(cat /proc/uptime 2>/dev/null)
        printf '[uptime=%s] default launch uid=%s pid=%s ppid=%s\n' "${1:-?}" "$(id -u 2>/dev/null)" "$$" "$PPID" >> "$BASE/last-boot-launch.log" 2>/dev/null || true
        /bin/busybox setsid /bin/sh "$BASE/boot.sh" --worker </dev/null >/tmp/miragem-rootpersist-boot.log 2>&1 &
        say "boot hook: worker destacado em background (rcS NAO bloqueia; log em $BASE/last-boot.log)"
        diag "main: worker launched; returning immediately (rcS free)"
        exit 0 ;;
    *)
        echo "uso: boot.sh [--check|--selftest|--worker]" >&2
        exit 2 ;;
esac
