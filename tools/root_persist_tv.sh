#!/bin/sh
# root_persist_tv.sh - root persistente pos-boot V2 executado NA TV (uid=0).
#
# Chamado pelo app Roku 1.2.10 / Studio 1.1.1 via POST /api/tweaks/run do
# miragemd (script base64) ou manualmente como root. Faz o stage do bundle a
# partir dos arquivos do proprio app (pkg:/bin + pkg:/data) ou do ZIP instalado
# (/nvram/incoming/dev.zip), valida MANIFEST.md5 e os hashes/boot.sh, e
# cria/remove o hook /nvram/SharedObjectNumPages de forma idempotente.
#
# Acoes: status | stage | enable | disable
# - status: somente leitura; devolve JSON com capacidade (mecanismo/hook) e
#   estado real (ENABLED/hook/attempts/MANIFEST).
# - stage: gera/atualiza /nvram/miragem/rootpersist sem ativar o hook.
# - enable: stage + hook + ENABLED + attempts=0; NAO reinicia a TV.
# - disable: remove o hook (somente se for o nosso) / restaura .pre e remove
#   ENABLED; nao apaga o staging.
#
# Nao faz reboot/flash/MTD/U-Boot; nao desmonta /etc/hosts/overlay; nao mexe
# em apps/LinkDB. Variaveis MIRAGEM_RP_* permitem teste isolado em /tmp.
set -u
PATH=/bin:/sbin:/usr/bin:/usr/sbin:/bin/busybox:${PATH:-}
ACTION="${1:-${MIRAGEM_RP_ACTION:-status}}"
BASE="${MIRAGEM_RP_BASE:-/nvram/miragem/rootpersist}"
HOOK="${MIRAGEM_RP_HOOK:-}"
HOOK_CONTENT='; /bin/sh /nvram/miragem/rootpersist/boot.sh'
INITD="${MIRAGEM_RP_INITD:-/etc/init.d}"
S20="${MIRAGEM_RP_S20:-$INITD/S20nvram_sharedobject}"
BUSYBOX="${MIRAGEM_RP_BUSYBOX:-/bin/busybox}"
SU_BIN="${MIRAGEM_RP_SU:-/bin/su}"
STARTAPP="${MIRAGEM_RP_STARTAPP:-/tmp/app_perf/start_app}"
MOUNTS="${MIRAGEM_RP_MOUNTS:-/proc/mounts}"
BUILDINFO="${MIRAGEM_RP_BUILDINFO:-/etc/build-info}"
LOG="${MIRAGEM_RP_LOG:-/tmp/miragem/rootpersist-tv.log}"
EXPECT_GX="99f5bbc5174afe917fd04425ad389003"
EXPECT_AFTER="${MIRAGEM_RP_EXPECT_AFTER:-7d24766bfee848d2edc4abdc440bbd5b}"
EXPECT_SRPATCH="68fb42c4f8d10097e0bae69b3c221862"
EXPECT_SROOT="8fe1ddc5b90b1c0375a2f1976ade05f4"
EXPECT_RA="4b7efae4b2aa8ac555faa2b1f033b0c9"
REQUIRED_FILES=31

mkdir -p /tmp/miragem 2>/dev/null || true
say() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo '?')" "$*" >> "$LOG" 2>/dev/null || true
}
jesc() {
    printf '%s' "$1" | tr '\r\n' '  ' | sed 's/\\/\\\\/g; s/"/\\"/g'
}
md5_file() { md5sum "$1" 2>/dev/null | awk '{print $1}'; }

trim_file() {
    [ -f "$1" ] || { printf ''; return; }
    tr -d '\r\n' < "$1" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' || true
}
json_id() {
    [ -f "$1" ] || { printf ''; return; }
    sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1" 2>/dev/null | head -n 1
}

# --- origem do pacote do app (pkg:/ -> diretorio montado ou ZIP instalado) ---
SRC_KIND="none"
PKG=""
ZIP=""
case "$0" in
    */pkg:/data/root_persist_tv.sh) PKG="${0%/data/root_persist_tv.sh}" ;;
esac
if [ -z "$PKG" ] && [ -n "${MIRAGEM_RP_PKG:-}" ] && [ -d "$MIRAGEM_RP_PKG" ]; then
    PKG="${MIRAGEM_RP_PKG%/}"
fi
if [ -z "$PKG" ] || [ ! -d "$PKG/bin" ] || [ ! -d "$PKG/data" ]; then
    PKG=""
    d=$(ls -dt /tmp/plugin/*/tmp:/miragem_bridge.txt 2>/dev/null | head -n 1)
    if [ -n "$d" ]; then
        d=${d%/miragem_bridge.txt}
        cand="${d%/tmp:}/pkg:"
        if [ -d "$cand/bin" ] && [ -d "$cand/data" ]; then PKG="$cand"; fi
    fi
fi
if [ -z "$PKG" ]; then
    for z in "${MIRAGEM_RP_PKG_ZIP:-}" /nvram/incoming/dev.zip /nvram/plugins/dev.zip; do
        [ -n "$z" ] || continue
        if [ -f "$z" ] && unzip -l "$z" 2>/dev/null | grep -q ' data/root_persist_tv.sh'; then
            ZIP="$z"; break
        fi
    done
fi
if [ -n "$PKG" ]; then SRC_KIND="pkg"; elif [ -n "$ZIP" ]; then SRC_KIND="zip"; fi

src_list_bin() {
    # lista caminhos bin/* de primeiro nivel (exceto legacy_h536x e ssh_shadow)
    if [ "$SRC_KIND" = "pkg" ]; then
        for f in "$PKG"/bin/*; do
            [ -f "$f" ] || continue
            b=${f##*/}
            [ "$b" = "ssh_shadow" ] && continue
            [ "$b" = "legacy_h536x" ] && continue
            printf 'bin/%s\n' "$b"
        done
    elif [ "$SRC_KIND" = "zip" ]; then
        unzip -l "$ZIP" 2>/dev/null | awk '$4 ~ /^bin\// {print $4}' | while IFS= read -r e; do
            rest=${e#bin/}
            [ -n "$rest" ] || continue
            case "$rest" in
                */*) continue ;;
                ssh_shadow) continue ;;
                legacy_h536x) continue ;;
            esac
            printf '%s\n' "$e"
        done
    fi
}

src_cat() { # relpath -> stdout
    if [ "$SRC_KIND" = "pkg" ]; then
        cat "$PKG/$1" 2>/dev/null
    elif [ "$SRC_KIND" = "zip" ]; then
        unzip -p "$ZIP" "$1" 2>/dev/null
    else
        return 1
    fi
}

src_has() {
    if [ "$SRC_KIND" = "pkg" ]; then [ -f "$PKG/$1" ]
    elif [ "$SRC_KIND" = "zip" ]; then unzip -l "$ZIP" 2>/dev/null | grep -q " $1"
    else return 1; fi
}

# --- capacidade / alvo (read-only, deteccao por mecanismo) ------------------
KERNEL="${MIRAGEM_RP_KERNEL:-$(uname -r 2>/dev/null || echo '?')}"
BUILD_INFO=$(tr -d '\r\n' < "$BUILDINFO" 2>/dev/null || true)
INIT_FOUND="none"; INIT_SCRIPT="$S20"
if [ -f "$S20" ] && grep -q 'SharedObjectNumPages' "$S20" 2>/dev/null && grep -q 'shared_object_alloc' "$S20" 2>/dev/null; then
    INIT_FOUND="$S20"
else
    for f in "$INITD"/*; do
        [ -f "$f" ] || continue
        if grep -q 'SharedObjectNumPages' "$f" 2>/dev/null && grep -q 'shared_object_alloc' "$f" 2>/dev/null; then
            INIT_FOUND="$f"; INIT_SCRIPT="$f"; break
        fi
    done
fi
DETECTED_HOOK="/nvram/SharedObjectNumPages"
if [ "$INIT_FOUND" != "none" ]; then
    hp=$(sed -n 's/.*["'"'"']\([^"'"'"']*SharedObjectNumPages[^"'"'"']*\)["'"'"'].*/\1/p' "$INIT_FOUND" 2>/dev/null | head -n 1)
    case "$hp" in /nvram/*|/tmp/*|/var/*) DETECTED_HOOK="$hp" ;; esac
fi
[ -n "$HOOK" ] || HOOK="$DETECTED_HOOK"
S20_EXISTS=0; S20_HOOK=0; S20_ALLOC=0
[ "$INIT_FOUND" != "none" ] && S20_EXISTS=1
if [ "$INIT_FOUND" != "none" ]; then
    grep -q 'SharedObjectNumPages' "$INIT_FOUND" 2>/dev/null && S20_HOOK=1
    grep -q 'shared_object_alloc' "$INIT_FOUND" 2>/dev/null && S20_ALLOC=1
fi
NVRAM_MOUNT=0; NVRAM_YAFFS=0; NVRAM_RW=0
if [ -f "$MOUNTS" ]; then
    line=$(grep -E ' /nvram ' "$MOUNTS" 2>/dev/null | head -n 1)
    if [ -n "$line" ]; then
        NVRAM_MOUNT=1
        case "$line" in *yaffs*) NVRAM_YAFFS=1 ;; esac
        case "$line" in *" rw,"*|*" rw "*) NVRAM_RW=1 ;; esac
    fi
fi
BUSYBOX_OK=0; BUSYBOX_SETSID=0
if [ -x "$BUSYBOX" ]; then
    BUSYBOX_OK=1
    if "$BUSYBOX" --list 2>/dev/null | grep -qx setsid; then BUSYBOX_SETSID=1; fi
fi
SU_OK=0
if [ -x "$SU_BIN" ] || [ -x /usr/bin/su ] || [ -x /bin/su ]; then SU_OK=1; fi
STARTAPP_OK=0
[ -f "$STARTAPP" ] && STARTAPP_OK=1
MECH=0
if [ "$S20_EXISTS" = 1 ] && [ "$S20_HOOK" = 1 ] && [ "$S20_ALLOC" = 1 ] && \
   [ "$NVRAM_MOUNT" = 1 ] && [ "$NVRAM_YAFFS" = 1 ] && [ "$NVRAM_RW" = 1 ] && \
   [ "$BUSYBOX_OK" = 1 ] && [ "$BUSYBOX_SETSID" = 1 ] && [ "$SU_OK" = 1 ]; then
    MECH=1
fi
TARGET_VALIDATED=0
if [ "$KERNEL" = "4.9.118" ] && printf '%s' "$BUILD_INFO" | grep -q '04E05537A'; then
    TARGET_VALIDATED=1
fi
ROOT_NOW=0
if [ "$(id -u 2>/dev/null)" = "0" ] || [ "${MIRAGEM_RP_TEST_ROOT:-0}" = "1" ]; then ROOT_NOW=1; fi

validate_target_env_file() {
    f="$1"
    [ -f "$f" ] || return 1
    grep -qi 'TODO' "$f" && return 1
    awk -v kr="$KERNEL" -v bi="$BUILD_INFO" '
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
        for (i in req) { k = req[i]; if (val[k] == "" || !hx(val[k])) exit 1 }
        if (val["kernel"] != kr) exit 1
        if (val["supported"] != "1") exit 1
        if (val["format"] != "1") exit 1
        if (tolower(val["arch"]) !~ /arm/) exit 1
        suf = val["build_suffix"]; bld = val["build"]
        if (suf == "" && bld != "") { n = split(bld, a, "."); suf = a[n] }
        if (suf != "" && index(bi, suf) == 0 && (bld == "" || index(bi, bld) == 0)) exit 1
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
        if (val["apply"] == "") exit 1
        if (nflags < 1) exit 1
        po = hexval(val["page_offset"]); ts = hexval(val["task_size"]); th = hexval(val["thread_size"])
        if (po < 1073741824) exit 1
        if (!(ts > 0 && ts <= po)) exit 1
        if (!(th >= 4096 && th <= 65536)) exit 1
        t = th; while (t > 1) { if (t % 2 != 0) exit 1; t = int(t / 2) }
        for (i in addr) { v = hexval(val[addr[i]]); if (!(v >= po && v < 4293918720)) exit 1 }
        for (i in small) { v = hexval(val[small[i]]); if (!(v > 0 && v < 8192)) exit 1 }
        block = hexval(val["grsec_block"]); lock = hexval(val["grsec_lock"])
        if (!(block >= po && block < 4293918720)) exit 1
        if (!(lock >= po && lock < 4293918720)) exit 1
        for (k in flags) { v = hexval(flags[k]); if (v < 0 || v >= 1048576) exit 1 }
        fl = flags["flag.grsec_lock"]
        if (fl == "") exit 1
        if (((block + hexval(fl)) % 4294967296) != lock) exit 1
        exit 0
    }' "$f"
}

TARGET_ENV_TMP=""
TARGET_ENV_RT=""
target_env_file() {
    TARGET_ENV_TMP=""; TARGET_ENV_RT=""
    # alvo runtime gerado/casado pelo app na sessao (ex.: build nova) tem prioridade
    for p in /tmp/miragem/target.env /tmp/appx/target.env; do
        if [ -f "$p" ] && validate_target_env_file "$p"; then
            TARGET_ENV_TMP="$p"; TARGET_ENV_RT="$p"; return 0
        fi
    done
    if src_has bin/target.env; then
        TARGET_ENV_TMP="/tmp/miragem/rp-target-$$.env"
        src_cat bin/target.env > "$TARGET_ENV_TMP" 2>/dev/null || { rm -f "$TARGET_ENV_TMP"; TARGET_ENV_TMP=""; return 1; }
        return 0
    fi
    if [ -f "$BASE/appx/target.env" ]; then
        TARGET_ENV_TMP="$BASE/appx/target.env"
        return 0
    fi
    return 1
}
PAYLOAD_RUNTIME=0
TARGET_ID=""
TARGET_JSON_OK=0
TARGET_JSON_RT=""
if target_env_file; then
    if validate_target_env_file "$TARGET_ENV_TMP"; then
        PAYLOAD_RUNTIME=1
        TARGET_ID=$(sed -n 's/^id=//p' "$TARGET_ENV_TMP" 2>/dev/null | head -n 1 | tr -d ' \r\n')
    fi
fi
[ -n "$TARGET_ENV_TMP" ] && case "$TARGET_ENV_TMP" in /tmp/miragem/rp-target-$$.env) rm -f "$TARGET_ENV_TMP" ;; esac
TARGET_ENV_TMP=""
for p in /tmp/miragem/target.json /tmp/appx/target.json "$BASE/appx/target.json"; do
    if [ -f "$p" ] && [ -s "$p" ] && ! grep -qi 'TODO' "$p"; then
        jid=$(json_id "$p")
        if [ -z "$TARGET_ID" ] || [ -z "$jid" ] || [ "$jid" = "$TARGET_ID" ]; then
            TARGET_JSON_OK=1
            case "$p" in /tmp/miragem/target.json|/tmp/appx/target.json) TARGET_JSON_RT="$p" ;; esac
            break
        fi
    fi
done
if [ "$TARGET_JSON_OK" = "0" ] && [ -n "$TARGET_ID" ] && src_has "data/targets/$TARGET_ID.json"; then
    src_cat "data/targets/$TARGET_ID.json" > /tmp/miragem/rp-target-$$.json 2>/dev/null || true
    if [ -s /tmp/miragem/rp-target-$$.json ] && ! grep -qi 'TODO' /tmp/miragem/rp-target-$$.json && \
       [ "$(json_id /tmp/miragem/rp-target-$$.json)" = "$TARGET_ID" ]; then
        TARGET_JSON_OK=1
    fi
    rm -f /tmp/miragem/rp-target-$$.json
fi
if [ "$TARGET_JSON_OK" = "0" ] && src_has bin/target.json; then
    src_cat bin/target.json > /tmp/miragem/rp-target-$$.json 2>/dev/null || true
    if [ -s /tmp/miragem/rp-target-$$.json ] && ! grep -qi 'TODO' /tmp/miragem/rp-target-$$.json && \
       { [ -z "$TARGET_ID" ] || [ "$(json_id /tmp/miragem/rp-target-$$.json)" = "$TARGET_ID" ]; }; then
        TARGET_JSON_OK=1
    fi
    rm -f /tmp/miragem/rp-target-$$.json
fi
if [ "$MECH" != 1 ]; then
    PAYLOAD=0; TARGET_SOURCE="none"
    CAP_STATE="unsupported"
    CAP_REASON="mecanismo init/SharedObjectNumPages/shared_object_alloc ausente nesta TV/build"
elif [ "$TARGET_VALIDATED" = 1 ]; then
    PAYLOAD=1
    TARGET_SOURCE="validated-h536x-legacy"
    CAP_STATE="validated"
    CAP_REASON=""
    TARGET_ID="h536x-15.0.4.5537"
elif [ "$PAYLOAD_RUNTIME" = 1 ] && [ "$TARGET_JSON_OK" = 1 ]; then
    PAYLOAD=1
    TARGET_SOURCE="runtime-target.env"
    CAP_STATE="experimental"
    CAP_REASON="kernel/build nao validado; target.env/target.json derivados presentes (tentativa experimental)"
else
    PAYLOAD=0; TARGET_SOURCE="none"
    CAP_STATE="needs_port"
    CAP_REASON="mecanismo de hook presente, mas sem payload/offsets derivados validos para este kernel/build (derive o port no Studio/autoport)"
fi

# --- estado real da persistencia --------------------------------------------
HOOK_STATE="disabled"
ENABLED_FILE=0
if [ -f "$HOOK" ]; then
    cur=$(trim_file "$HOOK")
    if [ "$cur" = "$HOOK_CONTENT" ]; then HOOK_STATE="enabled"; else HOOK_STATE="foreign"; fi
fi
[ -f "$BASE/ENABLED" ] && ENABLED_FILE=1
ATTEMPTS=0
[ -f "$BASE/attempts" ] && ATTEMPTS=$(tr -dc '0-9' < "$BASE/attempts" 2>/dev/null)
[ -n "$ATTEMPTS" ] || ATTEMPTS=0
STAGED=0; MANIFEST_OK=0; FILES=0
if [ -d "$BASE/appx" ]; then
    STAGED=1
    FILES=$(ls "$BASE/appx" 2>/dev/null | wc -l | tr -d ' ')
    if [ -f "$BASE/MANIFEST.md5" ] && ( cd "$BASE" && md5sum -c MANIFEST.md5 >/dev/null 2>&1 ); then MANIFEST_OK=1; fi
fi
if [ "$HOOK_STATE" = "foreign" ]; then
    PSTATE="foreign"
elif [ "$HOOK_STATE" = "enabled" ] && [ "$ENABLED_FILE" = 1 ]; then
    PSTATE="enabled"
elif [ "$HOOK_STATE" = "enabled" ] || [ "$ENABLED_FILE" = 1 ]; then
    PSTATE="partial"
elif [ "$STAGED" = 1 ]; then
    PSTATE="disabled"
else
    PSTATE="not_installed"
fi
[ "$CAP_STATE" = "unsupported" ] && PSTATE="not_installed"
PRIV_INSTALLED=0; [ -f /nvram/miragem/apps/privacy.meta ] && PRIV_INSTALLED=1
PRIV_ENABLED=""; [ -f /nvram/miragem/privacy/enabled ] && PRIV_ENABLED=$(trim_file /nvram/miragem/privacy/enabled)
CAN_ENABLE=0
if [ "$ROOT_NOW" = 1 ] && { [ "$CAP_STATE" = "validated" ] || [ "$CAP_STATE" = "experimental" ]; }; then CAN_ENABLE=1; fi
REASON="$CAP_REASON"
if [ "$CAN_ENABLE" = 0 ] && [ "$ROOT_NOW" = 0 ] && [ -z "$REASON" ]; then REASON="requer root ativo agora"; fi

emit_status() {
    extra="${1:-}"
    [ -n "$extra" ] || extra=""
    printf '{"ok":true,"action":"%s","capability":{"mechanism_present":%s,"target_validated":%s,"payload_available":%s,"payload_source":"%s","state":"%s","target_id":"%s","kernel":"%s","build_info":"%s","init_script":"%s","hook_path":"%s","reason":"%s","s20":%s,"s20_hook":%s,"s20_alloc":%s,"nvram_rw":%s,"nvram_yaffs":%s,"busybox":%s,"busybox_setsid":%s,"su_app":%s,"start_app":%s},"mechanism_present":%s,"target_validated":%s,"payload_available":%s,"state":"%s","target_id":"%s","kernel":"%s","build_info":"%s","init_script":"%s","hook_path":"%s","reason":"%s","root":%s,"can_enable":%s,"hook":"%s","enabled_file":%s,"attempts":%s,"staged":%s,"manifest_ok":%s,"files":%s,"persist_state":"%s","target_source":"%s","privacy":{"installed":%s,"enabled":"%s"}%s}\n' \
        "$(jesc "$ACTION")" \
        "$MECH" "$TARGET_VALIDATED" "$PAYLOAD" "$(jesc "$TARGET_SOURCE")" "$(jesc "$CAP_STATE")" "$(jesc "$TARGET_ID")" \
        "$(jesc "$KERNEL")" "$(jesc "$BUILD_INFO")" "$(jesc "$INIT_FOUND")" "$(jesc "$HOOK")" "$(jesc "$CAP_REASON")" \
        "$S20_EXISTS" "$S20_HOOK" "$S20_ALLOC" "$NVRAM_RW" "$NVRAM_YAFFS" "$BUSYBOX_OK" "$BUSYBOX_SETSID" "$SU_OK" "$STARTAPP_OK" \
        "$MECH" "$TARGET_VALIDATED" "$PAYLOAD" "$(jesc "$CAP_STATE")" "$(jesc "$TARGET_ID")" "$(jesc "$KERNEL")" "$(jesc "$BUILD_INFO")" "$(jesc "$INIT_FOUND")" "$(jesc "$HOOK")" "$(jesc "$REASON")" \
        "$ROOT_NOW" "$CAN_ENABLE" "$HOOK_STATE" "$ENABLED_FILE" "$ATTEMPTS" "$STAGED" "$MANIFEST_OK" "$FILES" "$PSTATE" "$(jesc "$TARGET_SOURCE")" \
        "$PRIV_INSTALLED" "$(jesc "$PRIV_ENABLED")" "$extra"
}

emit_error() {
    _msg="$1"; _code="${2:-error}"; _needs="${3:-0}"
    printf '{"ok":false,"action":"%s","error":"%s","error_code":"%s","needs_confirm":%s,"state":"%s","persist_state":"%s","capability":{"mechanism_present":%s,"target_validated":%s,"payload_available":%s,"state":"%s","target_id":"%s","kernel":"%s","build_info":"%s","init_script":"%s","hook_path":"%s","reason":"%s"}}\n' \
        "$(jesc "$ACTION")" "$(jesc "$_msg")" "$(jesc "$_code")" "$_needs" "$(jesc "$CAP_STATE")" "$(jesc "$PSTATE")" \
        "$MECH" "$TARGET_VALIDATED" "$PAYLOAD" "$(jesc "$CAP_STATE")" "$(jesc "$TARGET_ID")" "$(jesc "$KERNEL")" "$(jesc "$BUILD_INFO")" "$(jesc "$INIT_FOUND")" "$(jesc "$HOOK")" "$(jesc "$REASON")"
}

# --- bundle V2 (30 arquivos; after_root.sh original direto, igual ao app) ----

build_stage() {
    mode="$1"
    STAGE="/tmp/miragem-rp-stage.$$"
    rm -rf "$STAGE" 2>/dev/null || true
    mkdir -p "$STAGE/appx" || return 1
    if [ "$SRC_KIND" = "none" ]; then say "origem do app ausente (pkg:/ ou dev.zip)"; rm -rf "$STAGE"; return 1; fi
    src_list_bin > "$STAGE/.binlist" || { rm -rf "$STAGE"; return 1; }
    while IFS= read -r e; do
        [ -n "$e" ] || continue
        b=${e##*/}
        src_cat "$e" > "$STAGE/appx/$b" || { say "falha extraindo $e"; rm -rf "$STAGE"; return 1; }
    done < "$STAGE/.binlist"
    rm -f "$STAGE/.binlist"
    if [ "$mode" = "validated" ]; then
        for e in after_root.sh gx_bind_soft srpatch sroot_tool; do
            src_cat "bin/legacy_h536x/$e" > "$STAGE/appx/.x" || { say "falha extraindo legacy $e"; rm -rf "$STAGE"; return 1; }
            if [ "$e" = "after_root.sh" ]; then mv -f "$STAGE/appx/.x" "$STAGE/appx/after_root_orig.sh"; else mv -f "$STAGE/appx/.x" "$STAGE/appx/$e"; fi
        done
        # 15.0.4 legacy SEMPRE usa o target.env v1 do 15.0.4 (nunca o default/latest do ZIP)
        if src_has "data/targets/h536x-15.0.4.5537.env"; then
            src_cat "data/targets/h536x-15.0.4.5537.env" > "$STAGE/appx/target.env" || { say "falha extraindo target.env legacy 15.0.4"; rm -rf "$STAGE"; return 1; }
        fi
        if src_has "data/targets/h536x-15.0.4.5537.json"; then
            src_cat "data/targets/h536x-15.0.4.5537.json" > "$STAGE/appx/target.json" || { say "falha extraindo target.json legacy 15.0.4"; rm -rf "$STAGE"; return 1; }
        fi
    elif [ "$mode" = "experimental" ]; then
        if [ -f "$STAGE/appx/after_root.sh" ]; then mv -f "$STAGE/appx/after_root.sh" "$STAGE/appx/after_root_orig.sh"; fi
        if [ -n "$TARGET_ENV_RT" ] && [ -f "$TARGET_ENV_RT" ]; then
            cp -f "$TARGET_ENV_RT" "$STAGE/appx/target.env" || { say "falha copiando target.env runtime"; rm -rf "$STAGE"; return 1; }
        elif src_has bin/target.env; then
            src_cat bin/target.env > "$STAGE/appx/target.env" || true
        fi
        tid_env=$(sed -n 's/^id=//p' "$STAGE/appx/target.env" 2>/dev/null | head -n 1 | tr -d ' \r\n')
        if [ -n "$TARGET_JSON_RT" ] && [ -f "$TARGET_JSON_RT" ]; then
            cp -f "$TARGET_JSON_RT" "$STAGE/appx/target.json" || { say "falha copiando target.json runtime"; rm -rf "$STAGE"; return 1; }
        elif [ -n "$tid_env" ] && src_has "data/targets/$tid_env.json"; then
            src_cat "data/targets/$tid_env.json" > "$STAGE/appx/target.json" || { say "falha extraindo target.json do alvo"; rm -rf "$STAGE"; return 1; }
        fi
    else
        say "modo invalido: $mode"; rm -rf "$STAGE"; return 1
    fi
    src_cat data/root_persist_restore_hook.sh > "$STAGE/restore_hook.sh" || { say "restore_hook ausente em data/"; rm -rf "$STAGE"; return 1; }
    cp -f "$STAGE/restore_hook.sh" "$STAGE/appx/restore_hook.sh"
    cp -f "$STAGE/appx/after_root_orig.sh" "$STAGE/appx/after_root.sh"
    src_cat data/root_persist_boot.sh > "$STAGE/boot.sh" || { say "boot.sh ausente em data/"; rm -rf "$STAGE"; return 1; }
    printf '%s\n' "$mode" > "$STAGE/MODE"
    chmod 755 "$STAGE/boot.sh" "$STAGE/restore_hook.sh"
    chmod 755 "$STAGE/appx"/* 2>/dev/null || true
    # hashes criticos / conteudo
    for req in gx_bind_soft rootagent_clean after_root.sh after_root_orig.sh restore_hook.sh target.env target.json kernels.json targets.json srpatch sroot_tool miragemd apps.sh miragem-privacy ssh_dropbear ssh_start.sh; do
        [ -f "$STAGE/appx/$req" ] || { say "bundle sem $req"; rm -rf "$STAGE"; return 1; }
    done
    if [ "$mode" = "validated" ]; then
        for pair in "gx_bind_soft:$EXPECT_GX" "after_root_orig.sh:$EXPECT_AFTER" "srpatch:$EXPECT_SRPATCH" "sroot_tool:$EXPECT_SROOT" "rootagent_clean:$EXPECT_RA"; do
            b=${pair%%:*}; exp=${pair#*:}; got=$(md5_file "$STAGE/appx/$b")
            if [ "$got" != "$exp" ]; then say "hash de $b nao confere (got=$got exp=$exp)"; rm -rf "$STAGE"; return 1; fi
        done
        validate_target_env_file "$STAGE/appx/target.env" || { say "target.env legacy 15.0.4 invalido/divergente"; rm -rf "$STAGE"; return 1; }
        grep -qx 'id=h536x-15.0.4.5537' "$STAGE/appx/target.env" || { say "target.env validated sem id 15.0.4"; rm -rf "$STAGE"; return 1; }
        grep -qx 'ghostlock_version=1' "$STAGE/appx/target.env" || { say "target.env validated sem ghostlock_version=1"; rm -rf "$STAGE"; return 1; }
        ! grep -qE '^(ghost_buf|init_task|init_fs|init_nsproxy|panic_on_oops)=' "$STAGE/appx/target.env" || { say "target.env validated com campos v2"; rm -rf "$STAGE"; return 1; }
        [ "$(json_id "$STAGE/appx/target.json")" = "h536x-15.0.4.5537" ] || { say "target.json validated nao e do 15.0.4"; rm -rf "$STAGE"; return 1; }
    else
        # experimental: target.env/target.json derivados estritamente validados
        for b in gx_bind_soft srpatch sroot_tool rootagent_clean miragem-privacy; do
            [ -s "$STAGE/appx/$b" ] || { say "binario runtime vazio: $b"; rm -rf "$STAGE"; return 1; }
        done
        validate_target_env_file "$STAGE/appx/target.env" || { say "target.env experimental invalido/divergente"; rm -rf "$STAGE"; return 1; }
        grep -qx 'ghostlock_version=2' "$STAGE/appx/target.env" || { say "target.env experimental sem ghostlock_version=2"; rm -rf "$STAGE"; return 1; }
        tid_env=$(sed -n 's/^id=//p' "$STAGE/appx/target.env" 2>/dev/null | head -n 1 | tr -d ' \r\n')
        [ "$(json_id "$STAGE/appx/target.json")" = "$tid_env" ] || { say "target.json experimental nao casa com target.env ($tid_env)"; rm -rf "$STAGE"; return 1; }
        grep -qi 'TODO' "$STAGE/appx/target.json" && { say "target.json contem TODO"; rm -rf "$STAGE"; return 1; }
        grep -qi 'TODO' "$STAGE/appx/kernels.json" 2>/dev/null && { say "kernels.json contem TODO"; rm -rf "$STAGE"; return 1; }
    fi
    sh -n "$STAGE/appx/after_root.sh" || { say "after_root.sh invalido"; rm -rf "$STAGE"; return 1; }
    sh -n "$STAGE/boot.sh" || { say "boot.sh invalido"; rm -rf "$STAGE"; return 1; }
    sh -n "$STAGE/restore_hook.sh" || { say "restore_hook.sh invalido"; rm -rf "$STAGE"; return 1; }
    n=$(ls "$STAGE/appx" 2>/dev/null | wc -l | tr -d ' ')
    [ "$n" = "$REQUIRED_FILES" ] || { say "bundle com $n arquivos (esperado $REQUIRED_FILES)"; rm -rf "$STAGE"; return 1; }
    ( cd "$STAGE" && md5sum appx/* > MANIFEST.md5 ) || { rm -rf "$STAGE"; return 1; }
    ( cd "$STAGE" && md5sum -c MANIFEST.md5 >/dev/null 2>&1 ) || { say "MANIFEST.md5 nao confere"; rm -rf "$STAGE"; return 1; }
    zsrc="pkg"
    zmd5="$(md5_file "$ZIP" 2>/dev/null || true)"
    [ -n "$zmd5" ] || zmd5="pkg-dir"
    {
        echo "created=$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo '?')"
        echo "source_zip=miragem-roku.zip"
        echo "source_zip_md5=$zmd5"
        echo "gx_bind_soft_md5=$(md5_file "$STAGE/appx/gx_bind_soft")"
        echo "after_root_md5=$(md5_file "$STAGE/appx/after_root_orig.sh")"
        echo "mode=$mode"
    } > "$STAGE/SOURCE.txt"
    say "stage local ok mode=$mode arquivos=$n manifest_ok source=$SRC_KIND"
    return 0
}

install_stage() {
    [ -d "$STAGE/appx" ] || return 1
    mkdir -p "$BASE" || return 1
    chown app:app "$BASE" 2>/dev/null || chown 501:501 "$BASE" 2>/dev/null || true
    chmod 755 "$BASE" 2>/dev/null || true
    rm -rf "$BASE/appx" 2>/dev/null || true
    cp -a "$STAGE/appx" "$BASE/appx" || return 1
    cp -f "$STAGE/boot.sh" "$BASE/boot.sh" || return 1
    cp -f "$STAGE/restore_hook.sh" "$BASE/restore_hook.sh" || return 1
    cp -f "$STAGE/MANIFEST.md5" "$BASE/MANIFEST.md5" || return 1
    cp -f "$STAGE/SOURCE.txt" "$BASE/SOURCE.txt" || return 1
    cp -f "$STAGE/MODE" "$BASE/MODE" || return 1
    chown -R 0:0 "$BASE/appx" "$BASE/boot.sh" "$BASE/restore_hook.sh" "$BASE/MANIFEST.md5" "$BASE/SOURCE.txt" "$BASE/MODE" 2>/dev/null || true
    chmod 755 "$BASE" "$BASE/boot.sh" "$BASE/restore_hook.sh" "$BASE/appx" 2>/dev/null || true
    find "$BASE/appx" -type f -exec chmod 755 {} \; 2>/dev/null || true
    chmod 644 "$BASE/MANIFEST.md5" "$BASE/SOURCE.txt" "$BASE/MODE" 2>/dev/null || true
    ( cd "$BASE" && md5sum -c MANIFEST.md5 >/dev/null 2>&1 ) || { say "manifest pos-copia falhou"; return 1; }
    chown app:app "$BASE" 2>/dev/null || chown 501:501 "$BASE" 2>/dev/null || true
    [ -f "$BASE/attempts" ] && { chown app:app "$BASE/attempts" 2>/dev/null || chown 501:501 "$BASE/attempts" 2>/dev/null || true; }
    [ -f "$BASE/ENABLED" ] && { chown app:app "$BASE/ENABLED" 2>/dev/null || chown 501:501 "$BASE/ENABLED" 2>/dev/null || true; }
    say "stage instalado em $BASE (hook nao alterado)"
    return 0
}

do_stage() {
    mode="validated"
    [ "$CAP_STATE" = "experimental" ] && mode="experimental"
    if [ "$CAP_STATE" = "unsupported" ] || [ "$CAP_STATE" = "needs_port" ]; then emit_error "$REASON" "$CAP_STATE"; return 0; fi
    if build_stage "$mode" && install_stage; then
        rm -rf "$STAGE" 2>/dev/null || true
        STAGE=""
        # recomputa status real (sem tocar hook)
        STAGED=1; FILES=$(ls "$BASE/appx" 2>/dev/null | wc -l | tr -d ' ')
        MANIFEST_OK=0; ( cd "$BASE" && md5sum -c MANIFEST.md5 >/dev/null 2>&1 ) && MANIFEST_OK=1
        if [ "$PSTATE" = "not_installed" ]; then PSTATE="disabled"; fi
        return 0
    fi
    rm -rf "$STAGE" 2>/dev/null || true
    return 1
}

do_enable() {
    if [ "$ROOT_NOW" != 1 ]; then emit_error "requer root ativo (uid=0)" "need_root"; return 0; fi
    if [ "$CAP_STATE" = "unsupported" ] || [ "$CAP_STATE" = "needs_port" ]; then emit_error "$REASON" "$CAP_STATE"; return 0; fi
    if [ "$CAP_STATE" = "experimental" ] && [ "${MIRAGEM_RP_ALLOW_EXPERIMENTAL:-0}" != "1" ]; then
        emit_error "$REASON; confirme risco experimental para ativar" "experimental_confirm" 1; return 0
    fi
    was_enabled=0
    was_hook=0
    [ "$ENABLED_FILE" = 1 ] && was_enabled=1
    [ "$HOOK_STATE" = "enabled" ] && was_hook=1
    if do_stage; then
        # backup .pre somente se nao existir e o hook atual nao for o nosso
        cur=""
        [ -f "$HOOK" ] && cur=$(trim_file "$HOOK")
        if [ ! -f "$BASE/SharedObjectNumPages.pre" ] && [ -f "$HOOK" ] && [ "$cur" != "$HOOK_CONTENT" ]; then
            cp -a "$HOOK" "$BASE/SharedObjectNumPages.pre" 2>/dev/null || true
        fi
        had_pre=0
        [ -f "$BASE/SharedObjectNumPages.pre" ] && had_pre=1
        if [ "$ENABLED_FILE" != 1 ] || ! grep -q '^HAD_PRE=' "$BASE/ENABLED" 2>/dev/null; then
            printf 'HAD_PRE=%s\n' "$had_pre" > "$BASE/ENABLED" 2>/dev/null || true
        fi
        chown app:app "$BASE/ENABLED" 2>/dev/null || chown 501:501 "$BASE/ENABLED" 2>/dev/null || true
        chmod 644 "$BASE/ENABLED" 2>/dev/null || true
        if [ "$cur" != "$HOOK_CONTENT" ]; then
            printf '%s\n' "$HOOK_CONTENT" > "$HOOK.new" 2>/dev/null || { emit_error "falha ao gravar hook" "hook_write"; return 0; }
            chmod 644 "$HOOK.new" 2>/dev/null || true
            mv -f "$HOOK.new" "$HOOK" 2>/dev/null || { rm -f "$HOOK.new"; emit_error "falha ao instalar hook" "hook_move"; return 0; }
        fi
        if [ "$was_enabled" != 1 ] || [ "$was_hook" != 1 ]; then
            printf '0\n' > "$BASE/attempts" 2>/dev/null || true
        fi
        chown app:app "$BASE/attempts" 2>/dev/null || chown 501:501 "$BASE/attempts" 2>/dev/null || true
        chmod 644 "$BASE/attempts" 2>/dev/null || true
        sync 2>/dev/null || true
        # recomputa estado
        HOOK_STATE=disabled; [ -f "$HOOK" ] && { cur=$(trim_file "$HOOK"); if [ "$cur" = "$HOOK_CONTENT" ]; then HOOK_STATE="enabled"; else HOOK_STATE="foreign"; fi; }
        ENABLED_FILE=0; [ -f "$BASE/ENABLED" ] && ENABLED_FILE=1
        ATTEMPTS=$(trim_file "$BASE/attempts"); [ -n "$ATTEMPTS" ] || ATTEMPTS=0
        if [ "$HOOK_STATE" = "enabled" ] && [ "$ENABLED_FILE" = 1 ]; then PSTATE="enabled"; else PSTATE="partial"; fi
        already="false"; if [ "$was_enabled" = 1 ] && [ "$was_hook" = 1 ]; then already="true"; fi
        say "enable ok already=$already mode=$mode"
        emit_status ",\"already\":$already,\"mode\":\"$mode\",\"reboot_required\":false"
    else
        emit_error "falha ao gerar/instalar bundle V2 (veja $LOG)" "stage_failed"
    fi
    return 0
}

do_disable() {
    if [ "$ROOT_NOW" != 1 ]; then emit_error "requer root ativo (uid=0)" "need_root"; return 0; fi
    if [ "$HOOK_STATE" = "foreign" ]; then emit_error "hook externo; nao removido" "foreign_hook"; return 0; fi
    was_enabled=0
    if [ "$HOOK_STATE" = "enabled" ] || [ "$ENABLED_FILE" = 1 ]; then was_enabled=1; fi
    if [ -f "$HOOK" ]; then
        cur=$(trim_file "$HOOK")
        if [ "$cur" = "$HOOK_CONTENT" ]; then rm -f "$HOOK" 2>/dev/null || true; fi
    fi
    if [ -f "$BASE/SharedObjectNumPages.pre" ]; then
        mv -f "$BASE/SharedObjectNumPages.pre" "$HOOK" 2>/dev/null || true
        chown app:app "$HOOK" 2>/dev/null || chown 501:501 "$HOOK" 2>/dev/null || true
    fi
    rm -f "$BASE/ENABLED" 2>/dev/null || true
    if [ -d "$BASE" ]; then
        printf '0\n' > "$BASE/attempts" 2>/dev/null || true
        chown app:app "$BASE/attempts" 2>/dev/null || chown 501:501 "$BASE/attempts" 2>/dev/null || true
        chmod 644 "$BASE/attempts" 2>/dev/null || true
    fi
    sync 2>/dev/null || true
    HOOK_STATE=disabled; if [ -f "$HOOK" ]; then cur=$(trim_file "$HOOK"); if [ "$cur" = "$HOOK_CONTENT" ]; then HOOK_STATE="enabled"; else HOOK_STATE="foreign"; fi; fi
    ENABLED_FILE=0; ATTEMPTS=0
    if [ "$HOOK_STATE" = "foreign" ]; then PSTATE="foreign"; elif [ "$STAGED" = 1 ]; then PSTATE="disabled"; else PSTATE="not_installed"; fi
    already="false"; [ "$was_enabled" = 0 ] && already="true"
    say "disable ok already=$already hook=$HOOK_STATE"
    emit_status ",\"already\":$already,\"reboot_required\":false"
    return 0
}

if [ "$ACTION" = "check" ]; then
    # modo diagnostico leve (sem JSON): imprime estado e nao altera nada
    emit_status "" | sed 's/^/STATUS_JSON /'
    exit 0
fi
if [ "$ACTION" = "status" ]; then
    emit_status ""
    exit 0
fi
if [ "$ACTION" = "stage" ]; then
    do_stage && emit_status ",\"action_done\":\"stage\"" || { rm -rf "${STAGE:-}" 2>/dev/null; emit_error "falha no stage (veja $LOG)" "stage_failed"; }
    exit 0
fi
if [ "$ACTION" = "enable" ]; then
    do_enable
    exit 0
fi
if [ "$ACTION" = "disable" ]; then
    do_disable
    exit 0
fi
emit_error "uso: root_persist_tv.sh status|stage|enable|disable" "usage"
exit 2
