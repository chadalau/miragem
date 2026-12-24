#!/bin/sh
# after_root.sh - executado como root (uid=0, root real) pelo rootagent_clean
# depois do ParseJSON UAF -> GhostLock, sem depender do PC.
#
# 1. staging do gerenciador/SSH a partir de /tmp/appx (copia do pkg do app);
# 2. superroot: srpatch step grsec_lock --no-prim --allow-lock (1 corrida GhostLock; sysctl+primitiva) + sroot_tool;
# 3. sobe miragemd (8090) e Dropbear SSH (22); rootagent ja sobe o bindsh 2222;
# 4. grava /tmp/appx/after.log e /tmp/appx/install.done para o app acompanhar
#    somente se o superroot confirmar findtask=0 E grsec_lock=0 (e flags base 0).
APPX=/tmp/appx
LOG=$APPX/after.log
DONE=$APPX/install.done
BIN=/bin/busybox
SR_OK=0

: > "$LOG" 2>/dev/null || true
chmod 644 "$LOG" 2>/dev/null || true
rm -f "$DONE" 2>/dev/null || true

log() {
    printf '[%s] %s\n' "$(date '+%H:%M:%S' 2>/dev/null || echo '?')" "$*" >> "$LOG" 2>/dev/null || true
}

finish() {
    rc=$?
    if [ "$SR_OK" = "1" ] && [ "$rc" = "0" ]; then
        log "END rc=0"
        printf 'DONE\n' >> "$LOG" 2>/dev/null || true
        chmod 644 "$LOG" 2>/dev/null || true
        : > "$DONE" 2>/dev/null || true
        chmod 644 "$DONE" 2>/dev/null || true
    else
        [ "$rc" = "0" ] && rc=1
        log "END rc=$rc superroot_fail=1"
        printf 'FAIL\n' >> "$LOG" 2>/dev/null || true
        chmod 644 "$LOG" 2>/dev/null || true
        rm -f "$DONE" 2>/dev/null || true
    fi
    exit "$rc"
}
trap finish EXIT

log "START uid=$(id -u 2>/dev/null) pid=$$ kernel=$(uname -r 2>/dev/null)"
log "BUILD $(cat /etc/build-info 2>/dev/null | tr -d '\r\n ') PLID=$(cat /etc/BUILD_PLID 2>/dev/null | tr -d '\r\n ')"
log "TARGET $(grep -E '^(id|build|kernel|os|grsec_block|grsec_lock)=' "$APPX/target.env" 2>/dev/null | tr '\n' ' ')"

# --- diretorios e staging do manager -----------------------------------------
mkdir -p /tmp/miragem/www /tmp/miragem/ssh/bin /tmp/miragem/ssh/home \
         /tmp/miragem/store/packages /tmp/miragem/apps /tmp/miragem/bin \
         /tmp/miragem/zipapp/backup /tmp/miragem/dlna \
         /nvram/miragem /nvram/miragem/ssh /nvram/miragem/store/packages \
         /nvram/miragem/apps/packages /nvram/miragem/apps/backups /nvram/miragem/bin 2>/dev/null

for f in miragemd mqfd ecp fbserve zipapp_apply.sh dlna_apply.sh apps.sh miragem_bootstrap.sh; do
    [ -f "$APPX/$f" ] && cp -f "$APPX/$f" "/tmp/miragem/$f"
done
if [ -f "$APPX/apps.sh" ]; then
    cp -f "$APPX/apps.sh" /nvram/miragem/apps.sh 2>/dev/null || true
    chmod 755 /tmp/miragem/apps.sh /nvram/miragem/apps.sh 2>/dev/null || true
fi
[ -f "$APPX/manager.html" ] && cp -f "$APPX/manager.html" /tmp/miragem/www/index.html
[ -f "$APPX/kernels.json" ] && cp -f "$APPX/kernels.json" /tmp/miragem/kernels.json
[ -f "$APPX/target.env" ] && cp -f "$APPX/target.env" /tmp/miragem/target.env
[ -f "$APPX/store-index.json" ] && { mkdir -p /tmp/miragem/store; cp -f "$APPX/store-index.json" /tmp/miragem/store/index.json; }
if [ -f "$APPX/srpatch" ]; then
    cp -f "$APPX/srpatch" /tmp/srpatch
    cp -f "$APPX/srpatch" /tmp/miragem/srpatch
    mkdir -p /nvram/miragem
    cp -f "$APPX/srpatch" /nvram/miragem/srpatch 2>/dev/null || true
fi
chmod 755 /tmp/miragem/miragemd /tmp/miragem/mqfd /tmp/miragem/ecp \
          /tmp/miragem/fbserve /tmp/miragem/zipapp_apply.sh \
          /tmp/miragem/dlna_apply.sh /tmp/miragem/apps.sh \
          /tmp/miragem/miragem_bootstrap.sh /tmp/srpatch /tmp/miragem/srpatch 2>/dev/null
chmod 644 /tmp/miragem/www/index.html /tmp/miragem/kernels.json \
          /tmp/miragem/target.env /tmp/miragem/store/index.json 2>/dev/null
chmod 755 /nvram/miragem/srpatch 2>/dev/null || true

# SSH: binarios/script em /nvram/miragem/ssh (persistem entre sessoes)
for b in dropbear dropbearkey sftp-server scp cryptpw; do
    if [ -f "$APPX/ssh_$b" ]; then
        cp -f "$APPX/ssh_$b" "/nvram/miragem/ssh/$b" 2>/dev/null || true
        chmod 755 "/nvram/miragem/ssh/$b" 2>/dev/null || true
        chown 0:0 "/nvram/miragem/ssh/$b" 2>/dev/null || true
    fi
done
[ -f "$APPX/ssh_start.sh" ] && {
    cp -f "$APPX/ssh_start.sh" /nvram/miragem/ssh/start.sh 2>/dev/null || true
    chmod 755 /nvram/miragem/ssh/start.sh 2>/dev/null || true
    chown 0:0 /nvram/miragem/ssh/start.sh 2>/dev/null || true
}
[ -f "$APPX/ssh_neofetch.sh" ] && {
    cp -f "$APPX/ssh_neofetch.sh" /nvram/miragem/ssh/neofetch 2>/dev/null || true
    chmod 755 /nvram/miragem/ssh/neofetch 2>/dev/null || true
}
# senha root default 'miragem' somente se ainda nao houver shadow persistido
if [ ! -s /nvram/miragem/ssh/shadow ] && [ -f "$APPX/ssh_shadow" ]; then
    cp -f "$APPX/ssh_shadow" /nvram/miragem/ssh/shadow 2>/dev/null || true
fi
chown 0:0 /nvram/miragem/ssh/shadow 2>/dev/null || true
chmod 600 /nvram/miragem/ssh/shadow 2>/dev/null || true
if [ -f /nvram/miragem/ssh/authorized_keys ]; then
    chown 0:0 /nvram/miragem/ssh/authorized_keys 2>/dev/null || true
    chmod 600 /nvram/miragem/ssh/authorized_keys 2>/dev/null || true
fi
chown 0:0 /nvram/miragem /nvram/miragem/ssh 2>/dev/null || true
chmod 755 /nvram/miragem /nvram/miragem/ssh 2>/dev/null || true
log "STAGE manager=ok ssh=ok"

# --- superroot (root + grsec off por boot) -----------------------------------
lockv=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)
log "SUPERROOT before lock=${lockv:-?}"
if [ -x "$APPX/srpatch" ]; then
    i=0
    while [ "$i" -lt 2 ]; do
        lockv=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)
        [ "$lockv" = "0" ] && break
        log "SRPATCH step grsec_lock try=$((i+1))"
        "$APPX/srpatch" step grsec_lock --no-prim --allow-lock >> "$LOG" 2>&1
        i=$((i + 1))
    done
else
    log "SRPATCH ausente"
fi
lockv=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)
log "SUPERROOT lock=${lockv:-?}"
if [ -x "$APPX/sroot_tool" ]; then
    log "SROOT_TOOL start"
    "$APPX/sroot_tool" >> "$LOG" 2>&1
    log "SROOT_TOOL rc=$?"
else
    log "SROOT_TOOL ausente"
fi
ft=$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null)
lk=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)
cm=$(cat /proc/sys/kernel/grsecurity/chroot_deny_mount 2>/dev/null)
cc=$(cat /proc/sys/kernel/grsecurity/chroot_caps 2>/dev/null)
cs=$(cat /proc/sys/kernel/grsecurity/chroot_deny_sysctl 2>/dev/null)
log "SUPERROOT status findtask=${ft:-?} lock=${lk:-?} deny_mount=${cm:-?} caps=${cc:-?} deny_sysctl=${cs:-?}"
if [ "$ft" = "0" ] && [ "$lk" = "0" ] && [ "$cm" = "0" ] && [ "$cc" = "0" ] && [ "$cs" = "0" ]; then
    SR_OK=1
    log "SUPERROOT ok"
else
    SR_OK=0
    log "SUPERROOT FAIL findtask=${ft:-?} lock=${lk:-?} deny_mount=${cm:-?} caps=${cc:-?} deny_sysctl=${cs:-?}"
fi

# --- gerenciador 8090 --------------------------------------------------------
if ! $BIN pidof miragemd >/dev/null 2>&1; then
    log "MANAGER start"
    ( cd /tmp/miragem && exec $BIN setsid /tmp/miragem/miragemd -a 0.0.0.0 -p 8090 -d /tmp/miragem/www >>/tmp/miragem/miragemd.log 2>&1 </dev/null ) &
    sleep 1
fi
mpid=$($BIN pidof miragemd 2>/dev/null)
log "MANAGER pid=${mpid:-none}"

# --- SSH 22 ------------------------------------------------------------------
if [ -f /nvram/miragem/ssh/start.sh ]; then
    sh /nvram/miragem/ssh/start.sh >> "$LOG" 2>&1
    log "SSH start rc=$?"
else
    log "SSH start.sh ausente"
fi
spid=$($BIN pidof dropbear 2>/dev/null)
log "SSH pid=${spid:-none}"

# --- reaplica apps do registro (retag/overlay em sessao) ----------------------
if [ -x /tmp/miragem/apps.sh ]; then
    log "APPS reapply start"
    # Em builds/OS novos o helper pluglist pode nao casar com o Application e
    # entrar em varredura longa; limita a janela para nao atrasar o DONE/hook.
    ( cd /tmp/miragem && exec /bin/busybox setsid sh /tmp/miragem/apps.sh reapply ) > /tmp/miragem/apps-reapply.out 2>&1 &
    _rp=$!
    ( sleep 20; kill -9 -$_rp 2>/dev/null || true ) >/dev/null 2>&1 &
    _rwd=$!
    wait $_rp
    arc=$?
    kill $_rwd 2>/dev/null || true
    [ "$arc" = "0" ] || /bin/busybox killall -9 pluglist 2>/dev/null || true
    log "APPS reapply rc=$arc $(tail -c 220 /tmp/miragem/apps-reapply.out 2>/dev/null | tr '\n' ' ')"
fi

# --- Miragem Privacy automatico no boot (se instalado e habilitado) -----------
# Reaplica somente 'apply' (firewall/hosts/DNS/LinkDB idempotente); NUNCA chama
# restore, nao desmonta /etc/hosts/overlay e nao falha o DONE do after_root.
privacy_auto_apply() {
    _meta=/nvram/miragem/apps/privacy.meta
    _pref=/nvram/miragem/privacy/enabled
    _pzip=/nvram/miragem/apps/packages/privacy.zip
    _pscript=/nvram/miragem/privacy/privacy.sh
    _ptmp=""
    _plog=/tmp/miragem/privacy-boot.log
    if [ ! -f "$_meta" ]; then
        log "PRIVACY auto skip (nao instalado)"
        return 0
    fi
    _men=$(sed -n 's/^enabled=//p' "$_meta" 2>/dev/null | tr -d ' \r\n')
    if [ "$_men" = "0" ]; then
        log "PRIVACY auto skip (meta enabled=0)"
        return 0
    fi
    if [ -f "$_pref" ]; then
        _pv=$(tr -d ' \r\n' < "$_pref" 2>/dev/null || true)
        if [ "$_pv" = "0" ]; then
            log "PRIVACY auto skip (enabled=0)"
            return 0
        fi
    fi
    if [ ! -s "$_pscript" ] || ! grep -q 'apply' "$_pscript" 2>/dev/null; then
        if [ -f "$_pzip" ]; then
            _ptmp="/tmp/miragem/privacy-boot-$$.sh"
            if unzip -p "$_pzip" data/privacy.sh > "$_ptmp" 2>/dev/null && grep -q 'apply' "$_ptmp" 2>/dev/null; then
                _pscript="$_ptmp"
            else
                rm -f "$_ptmp" 2>/dev/null || true
                _ptmp=""
                _pscript=""
            fi
        else
            _pscript=""
        fi
    fi
    if [ -z "$_pscript" ] || [ ! -s "$_pscript" ]; then
        log "PRIVACY auto skip (privacy.sh ausente e privacy.zip sem data/privacy.sh)"
        return 0
    fi
    mkdir -p /tmp/miragem/privacy 2>/dev/null || true
    log "PRIVACY auto apply start script=$_pscript"
    _pout="$(/bin/sh "$_pscript" apply 2>&1)"
    _prc=$?
    {
        printf '[%s] privacy-boot apply rc=%s\n' "$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo '?')" "$_prc"
        printf '%s\n' "$_pout"
    } >> "$_plog" 2>/dev/null || true
    log "PRIVACY auto apply rc=$_prc $(printf '%s' "$_pout" | tail -c 220 | tr '\n' ' ')"
    [ -n "$_ptmp" ] && rm -f "$_ptmp" 2>/dev/null || true
    return 0
}
privacy_auto_apply || true

# move tambem eventuais helpers srpatch para memory:/ (herdaram memory:/ do rootagent,
# mas garante caso o binario tenha mudado de cgroup)
for p in /proc/[0-9]*; do
    pid=${p#/proc/}
    comm=$($BIN cat "$p/comm" 2>/dev/null)
    case "$comm" in
        gx_bind_soft|srpatch|ra6)
            printf '%s\n' "$pid" > /dev/cgroup/memory/tasks 2>/dev/null || true
            ;;
    esac
done
if [ "$SR_OK" = "1" ]; then srword=ok; else srword=FAIL; fi
log "STATUS uid=$(id -u 2>/dev/null) findtask=${ft:-?} lock=${lk:-?} superroot=$srword manager=${mpid:-none} ssh=${spid:-none}"
exit 0
