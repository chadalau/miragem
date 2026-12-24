#!/bin/sh
# apps.sh - gerenciador de apps custom (Loja/Apps) do Miragem.
#
# Roda NA TV (pelo miragemd: /tmp/miragem/apps.sh) ou no PC contra a TV:
#
#   ROKU_HOST=<ip> bash tools/apps.sh list-slots
#   ROKU_HOST=<ip> bash tools/apps.sh status
#   ROKU_HOST=<ip> bash tools/apps.sh install <id> [slot]
#   ROKU_HOST=<ip> bash tools/apps.sh remove <id>
#
# Saida: JSON no stdout (status/list-slots/install/remove); logs em
# /tmp/miragem/apps.log (TV). Requer root (uid=0) via SSH 22 ou legado 2222 e superroot
# (mount) para instalar apps; list-slots/status sao somente leitura.
#
# Modo TV (POSIX /bin/sh, sem python): os helpers ARM ficam em
# /nvram/miragem/bin (ou /tmp/miragem/bin) e sao copiados para /tmp/ no uso.
# Estado persistente:
#   /nvram/miragem/apps/registry.json
#   /nvram/miragem/apps/<id>.meta
#   /nvram/miragem/apps/packages/<id>.zip
#   /nvram/miragem/apps/backups/<id>/...
# Sessao (RAM, some no reboot e mantem o boot sem Miragem limpo):
#   /tmp/miragem/apps/plugin_view -> bind em /nvram/plugins (symlinks + zips)
#   /tmp/miragem/apps/system.conf.db -> bind em /nvram/system.conf.db
#   retag de PluginAttributes/repository em memoria via patchtool.
set -u
PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"

if [ -x /bin/linkdbedit ] && [ -d /tmp/ipc ]; then
    MIRAGEM_APPS_TV=1
fi

if [ "${MIRAGEM_APPS_TV:-0}" = "1" ]; then

    APPS_ROOT="${MIRAGEM_APPS_ROOT:-/nvram/miragem/apps}"
    PKG_DIR="$APPS_ROOT/packages"
    BK_DIR="$APPS_ROOT/backups"
    REG_JSON="$APPS_ROOT/registry.json"
    SESS="${MIRAGEM_APPS_SESS:-/tmp/miragem/apps}"
    LOG="/tmp/miragem/apps.log"
    PLUG_REAL="$SESS/real_plugins"
    PLUG_VIEW="$SESS/plugin_view"
    DB_REAL="/nvram/system.conf.db"
    DB_SESS="$SESS/system.conf.db"
    DB_BASE="$SESS/system.conf.db.base"
    DB_BASE_PERSIST="$APPS_ROOT/backups/linkdb.baseline"
    DB_MODE_FILE="$SESS/db_mode"
    REPO_OBJ="0x41d1ada0"
    PATCHTOOL="/tmp/patchtool"
    PLUGLIST="/tmp/pluglist"
    PROCWRITE="/tmp/procwrite"
    PTRACEPUT="/tmp/ptraceput"
    GOT_LOOP="$SESS/got_patch_loop.sh"
    GOT_NEED="$SESS/got_need"
    SEP="$(printf '\037')"
    LOG_READY=0

    log() {
        mkdir -p /tmp/miragem 2>/dev/null
        printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo '?')" "$*" >>"$LOG" 2>/dev/null || true
    }

    json_esc() {
        sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/[[:cntrl:]]/ /g' | tr -d '\n'
    }

    tv_die() {
        _m="$(printf '%s' "$1" | json_esc)"
        log "ERRO: $1"
        printf '{"ok":false,"error":"%s","msg":"%s"}\n' "$_m" "$_m"
        exit 1
    }

    need_root() {
        [ "$(id -u 2>/dev/null)" = "0" ] || tv_die "root necessario (uid=0) na TV"
    }

    srval() {
        cat "/proc/sys/kernel/grsecurity/$1" 2>/dev/null | tr -d '\r\n '
    }

    need_superroot() {
        _ft="$(srval chroot_findtask)"
        _mt="$(srval chroot_deny_mount)"
        if [ "$_ft" != "0" ] || [ "$_mt" != "0" ]; then
            tv_die "superroot inativo (chroot_findtask=${_ft:-?} chroot_deny_mount=${_mt:-?}); rode tools/miragem_bootstrap.sh"
        fi
    }

    valid_id() {
        case "$1" in ''|.|..|*[!A-Za-z0-9._-]*) return 1;; esac
        [ "${#1}" -le 63 ] || return 1
        return 0
    }

    valid_slot() {
        case "$1" in ''|.|..|*[!A-Za-z0-9._-]*) return 1;; esac
        [ "${#1}" -le 63 ] || return 1
        return 0
    }

    valid_runtime_id() {
        case "$1" in ''|.|..|*[!A-Za-z0-9._-]*) return 1;; esac
        [ "${#1}" -le 15 ] || return 1
        return 0
    }

    ensure_dirs() {
        mkdir -p /tmp/miragem "$SESS" "$APPS_ROOT" "$PKG_DIR" "$BK_DIR" 2>/dev/null || \
            tv_die "nao consegui criar diretorios de apps na TV"
    }

    mounted_at() {
        awk -v m="$1" '$5==m{found=1} END{exit !found}' /proc/self/mountinfo 2>/dev/null
    }

    unjam_mount() { # $1=mountpoint: umount normal, fallback lazy (Roku pode segurar /nvram/plugins)
        _mp="$1"
        mounted_at "$_mp" || return 0
        umount "$_mp" 2>/dev/null && return 0
        sleep 1
        mounted_at "$_mp" || return 0
        umount -l "$_mp" 2>/dev/null || true
        sleep 1
        mounted_at "$_mp" && return 1
        return 0
    }

    app_pid() {
        for p in /proc/[0-9]*; do
            [ -d "$p" ] || continue
            if [ "$(cat "$p/comm" 2>/dev/null)" = "Application" ]; then
                printf '%s\n' "${p#/proc/}"
            fi
        done | sort -n | tail -1
    }

    copy_tool() {
        _n="$1"
        if [ -x "/tmp/$_n" ]; then return 0; fi
        for _d in /nvram/miragem/bin /tmp/miragem/bin; do
            if [ -f "$_d/$_n" ]; then
                cp -f "$_d/$_n" "/tmp/$_n" 2>/dev/null || continue
                chmod 755 "/tmp/$_n" 2>/dev/null || true
                if [ -x "/tmp/$_n" ]; then return 0; fi
            fi
        done
        return 1
    }

    ensure_tools() {
        _miss=""
        for _n in patchtool pluglist; do
            copy_tool "$_n" || _miss="$_miss $_n"
        done
        [ -z "$_miss" ] || tv_die "helpers ausentes (rode install_manager.sh):$_miss"
    }

    ensure_tools_optional() {
        for _n in patchtool pluglist procwrite ptraceput; do
            copy_tool "$_n" >/dev/null 2>&1 || true
        done
    }

    live_plugins() {
        _pid="$(app_pid)"
        [ -n "$_pid" ] || return 1
        "$PLUGLIST" "$_pid" 2>/dev/null | sed -n "s/.*attr=\([0-9a-fA-F]*\) id='\([^']*\)'.*/\1 \2/p"
    }

    live_attr_of() { # $1=id
        live_plugins | awk -v id="$1" '$2==id{print $1}' | tail -1
    }

    live_has_id() {
        _a="$(live_attr_of "$1")"
        [ -n "$_a" ]
    }

    attr_file_of() { # $1=id
        for _f in /tmp/ipc/plugins/*.attr; do
            [ -r "$_f" ] || continue
            _got="$(awk -v k='"_id":"' '
                { i=index($0,k); if(i){ s=substr($0,i+length(k)); j=index(s,"\""); if(j){ print substr(s,1,j-1); exit } } }
            ' "$_f" 2>/dev/null)"
            if [ "$_got" = "$1" ]; then printf '%s' "$_f"; return 0; fi
        done
        return 1
    }

    attr_file_field() { # $1=file $2=key (without m. prefix? exact key)
        [ -r "$1" ] || { printf ''; return 0; }
        awk -v k="\"$2\":\"" '
            { i=index($0,k); if(!i) exit; s=substr($0,i+length(k)); j=index(s,"\""); if(!j) exit; printf "%s", substr(s,1,j-1) }
        ' "$1" 2>/dev/null
    }

    plugin_field() { # $1=id $2=field
        _f="$(attr_file_of "$1" 2>/dev/null || true)"
        [ -n "$_f" ] || { printf ''; return 0; }
        attr_file_field "$_f" "$2"
    }

    plugin_ids_sorted() {
        # usa a lista viva do PluginManager (attr files em /tmp/ipc podem ficar defasados apos retag/restore)
        live_plugins 2>/dev/null | awk '{print $2}' | LC_ALL=C sort -u
    }

    str_lt() { # a < b lexicografico
        [ "$1" != "$2" ] || return 1
        _first="$(printf '%s\n%s\n' "$1" "$2" | LC_ALL=C sort | head -1)"
        [ "$_first" = "$1" ]
    }

    id_order_ok() { # $1=source $2=candidate
        _src="$1"; _cand="$2"
        str_lt "$_src" "$_cand" || return 1
        # comparacao lexicografica (awk compara numerico quando os dois lados parecem numero,
        # ex. '55545' > '5534'; forcar string com concatenacao)
        _next="$(plugin_ids_sorted | awk -v s="$_src" '($0 "") > (s "") {print; exit}')"
        if [ -n "$_next" ]; then
            str_lt "$_cand" "$_next" || return 1
        fi
        return 0
    }

    csv_has() { # $1=list $2=token
        case ",$1," in *",$2,"*) return 0;; esac
        return 1
    }

    list_add() { # $1=list $2=new $3=ref $4=after|before|append
        _list="$1"; _new="$2"; _ref="$3"; _place="$4"
        if csv_has "$_list" "$_new"; then printf '%s' "$_list"; return 0; fi
        _out=""; _added=0
        _oldifs="$IFS"; IFS=,
        for _it in $_list; do
            [ -n "$_it" ] || continue
            if [ "$_place" = "after" ] && [ "$_it" = "$_ref" ] && [ "$_added" = "0" ]; then
                _out="${_out:+$_out,}$_it,$_new"; _added=1
            elif [ "$_place" = "before" ] && [ "$_it" = "$_ref" ] && [ "$_added" = "0" ]; then
                _out="${_out:+$_out,}$_new,$_it"; _added=1
            else
                _out="${_out:+$_out,}$_it"
            fi
        done
        IFS="$_oldifs"
        [ "$_added" = "1" ] || _out="${_out:+$_out,}$_new"
        printf '%s' "$_out"
    }

    list_remove() { # $1=list $2=token
        _out=""
        _oldifs="$IFS"; IFS=,
        for _it in $1; do
            [ -n "$_it" ] || continue
            [ "$_it" = "$2" ] && continue
            _out="${_out:+$_out,}$_it"
        done
        IFS="$_oldifs"
        printf '%s' "$_out"
    }

    linkdb_get() {
        /bin/linkdbedit "$DB_REAL" -g "$1" 2>/dev/null | tr -d '\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'
    }

    linkdb_set_raw() {
        /bin/linkdbedit "$DB_REAL" -s "$1" "$2" >/dev/null 2>&1 || return 1
        _v="$(linkdb_get "$1")"
        [ "$_v" = "$2" ]
    }

    linkdb_set() {
        if linkdb_set_raw "$1" "$2"; then return 0; fi
        _mode="$(cat "$DB_MODE_FILE" 2>/dev/null || echo overlay)"
        if [ "$_mode" = "overlay" ] && mounted_at "$DB_REAL"; then
            log "aviso: linkdbedit falhou no overlay; alternando para modo direto com backup"
            umount "$DB_REAL" 2>/dev/null || true
            [ -f "$DB_BASE_PERSIST" ] || { mkdir -p "$(dirname "$DB_BASE_PERSIST")" 2>/dev/null; cp -p "$DB_REAL" "$DB_BASE_PERSIST" 2>/dev/null || true; }
            printf 'direct\n' > "$DB_MODE_FILE"
            linkdb_set_raw "$1" "$2" && return 0
        fi
        # ultima tentativa: direto
        /bin/linkdbedit "$DB_REAL" -s "$1" "$2" >/dev/null 2>&1 || return 1
        [ "$(linkdb_get "$1")" = "$2" ]
    }

    privacy_remove_linkdb() { # $1=app id: restaura LinkDB real+overlay do Miragem Privacy sem tocar hosts/overlay
        _prid="$1"
        [ "$_prid" = "privacy" ] || return 0
        # Se o Privacy ELF integrado esta habilitado no autostart (config
        # root:root 0644 + allowlist + binario root:root 0755), o LinkDB e o
        # backup pertencem ao servico novo: remover o app antigo nao restaura.
        _pcfg=/nvram/miragem/autostart.conf
        _pbin=/nvram/miragem/bin/miragem-privacy
        if [ -f "$_pcfg" ] && [ ! -L "$_pcfg" ] && \
           [ "$(stat -c '%u:%g:%a' "$_pcfg" 2>/dev/null)" = "0:0:644" ] && \
           grep -qx 'miragemprivacy:/nvram/miragem/bin/miragem-privacy' "$_pcfg" 2>/dev/null && \
           [ -f "$_pbin" ] && [ ! -L "$_pbin" ] && \
           [ "$(stat -c '%u:%g:%a' "$_pbin" 2>/dev/null)" = "0:0:755" ]; then
            log "remove $_prid: Privacy ELF habilitado; LinkDB/backup preservados (restore ignorado)"
            return 0
        fi
        [ -f /nvram/miragem/privacy/backup/linkdb.tsv ] || return 0
        _prsh=/nvram/miragem/privacy/privacy.sh
        _prtmp=""
        if [ ! -f "$_prsh" ] || ! grep -q "linkdb-restore" "$_prsh" 2>/dev/null; then
            _prpk="$PKG_DIR/$_prid.zip"
            if [ -f "$_prpk" ]; then
                _prtmp="/tmp/miragem/privacy-remove-$$.sh"
                if unzip -p "$_prpk" data/privacy.sh > "$_prtmp" 2>/dev/null && grep -q "linkdb-restore" "$_prtmp" 2>/dev/null; then
                    _prsh="$_prtmp"
                else
                    rm -f "$_prtmp" 2>/dev/null || true
                    _prtmp=""
                fi
            fi
        fi
        if [ -z "$_prsh" ] || [ ! -f "$_prsh" ]; then
            log "aviso: remove $_prid: privacy.sh com linkdb-restore ausente; LinkDB real nao restaurado pelo hook"
            return 0
        fi
        if sh "$_prsh" linkdb-restore >/dev/null 2>&1; then
            log "remove $_prid: LinkDB real+overlay restaurado (linkdb-restore)"
        else
            log "aviso: remove $_prid: linkdb-restore falhou; LinkDB pode permanecer aplicado no NVRAM real"
        fi
        [ -n "$_prtmp" ] && rm -f "$_prtmp" 2>/dev/null || true
        return 0
    }

    ensure_db_overlay() {
        mkdir -p "$SESS" 2>/dev/null || return 1
        if mounted_at "$DB_REAL"; then
            if [ -f "$DB_SESS" ]; then
                mirror_overlays_to_sdk
                return 0
            fi
            unjam_mount "$DB_REAL" >/dev/null 2>&1 || true
        fi
        _mode="$(cat "$DB_MODE_FILE" 2>/dev/null || echo '')"
        if [ "$_mode" = "direct" ]; then return 0; fi
        if cp -p "$DB_REAL" "$DB_SESS" 2>/dev/null; then
            if mount --bind "$DB_SESS" "$DB_REAL" 2>/dev/null && mounted_at "$DB_REAL"; then
                cp -p "$DB_SESS" "$DB_BASE" 2>/dev/null || true
                printf 'overlay\n' > "$DB_MODE_FILE"
                mirror_overlays_to_sdk
                return 0
            fi
        fi
        # fallback: escrita direta (com backup persistente)
        log "aviso: bind do LinkDB falhou; usando modo direto com backup em $DB_BASE_PERSIST"
        [ -f "$DB_BASE_PERSIST" ] || { mkdir -p "$(dirname "$DB_BASE_PERSIST")" 2>/dev/null; cp -p "$DB_REAL" "$DB_BASE_PERSIST" 2>/dev/null || true; }
        printf 'direct\n' > "$DB_MODE_FILE"
        return 0
    }

    ndk_watch_start() {
        mkdir -p "$SESS" /tmp/miragem 2>/dev/null || true
        if [ -f "$SESS/ndk_watch.pid" ] && [ -f "$SESS/ndk_overlay_watch.sh" ]; then
            _wp="$(cat "$SESS/ndk_watch.pid" 2>/dev/null || true)"
            if [ -n "$_wp" ] && kill -0 "$_wp" 2>/dev/null; then return 0; fi
        fi
        cat > "$SESS/ndk_overlay_watch.sh" <<'NDKWATCH'
#!/bin/sh
# Sessao: FUSE pkg: e noexec e o diretorio do plugin nasce 777 (grsec nega
# exec). Extrai o pacote NDK para uma arvore 755 em tmpfs, monta bind sobre
# pkg: e mantem o diretorio do plugin 775 durante o boot/lancamento.
APPS_ROOT=/nvram/miragem/apps
PKG_DIR=$APPS_ROOT/packages
EXEC_ROOT=/tmp/miragem/ndk_exec
LOG=/tmp/miragem/apps/ndk_overlay_watch.log
mkdir -p "$EXEC_ROOT" 2>/dev/null
chmod 755 /tmp/miragem "$EXEC_ROOT" 2>/dev/null || true
wlog() { printf '[%s] %s\n' "$(date '+%H:%M:%S' 2>/dev/null)" "$*" >> "$LOG" 2>/dev/null; }
fix_mode() {
    [ -d "$1" ] || return 0
    _m=$(ls -ld "$1" 2>/dev/null | awk '{print $1}')
    case "$_m" in ????????w*) chmod 775 "$1" 2>/dev/null || true;; esac
}
bind_overlay() {
    _src="$1"; _mp="$2"
    [ -d "$_mp" ] || return 0
    if mount --bind "$_src" "$_mp" 2>/dev/null; then
        wlog "bind $_mp -> $_src"
        return 0
    fi
    _r=$(awk -v m="$_mp" '$5==m {r=$4} END{print r}' /proc/self/mountinfo 2>/dev/null)
    case "$_r" in
        *deleted*)
            umount "$_mp" 2>/dev/null || umount -l "$_mp" 2>/dev/null || true
            if mount --bind "$_src" "$_mp" 2>/dev/null; then
                wlog "rebind $_mp -> $_src"
                return 0
            fi
            ;;
    esac
    wlog "aviso: bind falhou $_mp"
    return 0
}
while :; do
    any_ndk=0
    for mf in "$APPS_ROOT"/*.meta; do
        [ -f "$mf" ] || continue
        kind=$(sed -n 's/^kind=//p' "$mf" 2>/dev/null | sed -n '1p')
        [ "$kind" = "ndk" ] || continue
        any_ndk=1
        id=$(sed -n 's/^id=//p' "$mf" 2>/dev/null | sed -n '1p')
        rt=$(sed -n 's/^runtime_id=//p' "$mf" 2>/dev/null | sed -n '1p')
        [ -n "$id" ] && [ -n "$rt" ] || continue
        zip="$PKG_DIR/$id.zip"
        tgt="$EXEC_ROOT/$id"
        if [ ! -f "$tgt/.miragem_exec" ]; then
            [ -f "$zip" ] || continue
            rm -rf "$tgt" 2>/dev/null
            mkdir -p "$tgt" 2>/dev/null || continue
            if unzip -q -o "$zip" -d "$tgt" >/dev/null 2>&1; then
                find "$tgt" -type d -exec chmod 755 {} \; 2>/dev/null
                [ -d "$tgt/bin" ] && chmod 755 "$tgt"/bin/* 2>/dev/null
                : > "$tgt/.miragem_exec"
                chmod 644 "$tgt/.miragem_exec" 2>/dev/null || true
                wlog "extraido $id -> $tgt"
            else
                rm -rf "$tgt" 2>/dev/null
                wlog "aviso: unzip falhou $zip"
                continue
            fi
        fi
        ip=""
        for af in /tmp/ipc/plugins/*.attr; do
            [ -f "$af" ] || continue
            if grep -q "\"_id\":\"$rt\"" "$af" 2>/dev/null; then
                ip=$(sed -n 's/.*"_install_path":"\([^"]*\)".*/\1/p' "$af" 2>/dev/null)
                [ -n "$ip" ] && break
            fi
        done
        [ -n "$ip" ] && [ -d "$ip" ] || continue
        base=${ip##*/}
        fix_mode "$ip"
        if [ -d "$ip/pkg:" ] && [ ! -f "$ip/pkg:/.miragem_exec" ]; then
            bind_overlay "$tgt" "$ip/pkg:"
        fi
        for nd in /tmp/plugin/*/tmp/plugin/"$base" /tmp/plugin/*/tmp/plugin/*/tmp/plugin/"$base"; do
            [ -d "$nd" ] || continue
            fix_mode "$nd"
            if [ -d "$nd/pkg:" ] && [ ! -f "$nd/pkg:/.miragem_exec" ]; then
                bind_overlay "$tgt" "$nd/pkg:"
            fi
        done
    done
    [ "$any_ndk" = "1" ] || exit 0
    sleep 1
done
NDKWATCH
        chmod 755 "$SESS/ndk_overlay_watch.sh" 2>/dev/null || true
        _un=0
        while [ "$_un" -lt 12 ]; do
            _mp="$(awk '$4 ~ /\/miragem\/ndk_exec\/.*deleted/ {print $5; exit}' /proc/self/mountinfo 2>/dev/null || true)"
            [ -n "$_mp" ] || break
            umount "$_mp" 2>/dev/null || umount -l "$_mp" 2>/dev/null || break
            _un=$((_un + 1))
        done
        _running=""
        for _p in /proc/[0-9]*; do
            [ -d "$_p" ] || continue
            _cmd="$(tr '\0' ' ' < "$_p/cmdline" 2>/dev/null || true)"
            case "$_cmd" in *"$SESS/ndk_overlay_watch.sh"*) _running="1"; break;; esac
        done
        if [ -z "$_running" ]; then
            nohup sh "$SESS/ndk_overlay_watch.sh" >"$SESS/ndk_overlay_watch.stderr" 2>&1 </dev/null &
            printf '%s\n' "$!" > "$SESS/ndk_watch.pid" 2>/dev/null || true
            log "ndk: watcher de overlay exec iniciado"
        fi
        return 0
    }

    ndk_watch_stop() {
        _pf="$SESS/ndk_watch.pid"
        if [ -f "$_pf" ]; then
            _wp="$(cat "$_pf" 2>/dev/null || true)"
            [ -n "$_wp" ] && kill "$_wp" 2>/dev/null || true
            rm -f "$_pf" 2>/dev/null || true
        fi
        for _p in /proc/[0-9]*; do
            [ -d "$_p" ] || continue
            _cmd="$(tr '\0' ' ' < "$_p/cmdline" 2>/dev/null || true)"
            case "$_cmd" in *"ndk_overlay_watch.sh"*) kill "${_p#/proc/}" 2>/dev/null || true;; esac
        done
        _un=0
        while [ "$_un" -lt 12 ]; do
            _mp="$(awk '$4 ~ /\/miragem\/ndk_exec\// {print $5; exit}' /proc/self/mountinfo 2>/dev/null || true)"
            [ -n "$_mp" ] || break
            umount "$_mp" 2>/dev/null || umount -l "$_mp" 2>/dev/null || break
            _un=$((_un + 1))
        done
        rm -f "$SESS/ndk_watch.need" 2>/dev/null || true
        rm -rf /tmp/miragem/ndk_exec 2>/dev/null || true
    }

    sdk_chroot_roots() {
        # SdkLauncher (Home/UI) roda em chroot (/tmp/plugin/<dir>) com um bind
        # proprio de /nvram; mounts em /nvram/plugins e /nvram/system.conf.db nao
        # aparecem la. Espelhamos os overlays tambem dentro desse chroot.
        for _sk_c in $(grep -l '^SdkLauncher$' /proc/[0-9]*/comm 2>/dev/null); do
            [ -r "$_sk_c" ] || continue
            _sk_p="${_sk_c%/comm}"
            _sk_r="$(readlink "$_sk_p/root" 2>/dev/null || true)"
            case "$_sk_r" in /tmp/plugin/*) [ -d "$_sk_r/nvram" ] && printf '%s\n' "$_sk_r";; esac
        done | sort -u
    }

    bind_into_sdk_chroot() { # $1=src $2=plugins|system.conf.db
        _mi_src="$1"; _mi_sub="$2"
        for _mi_r in $(sdk_chroot_roots); do
            _mi_mp="$_mi_r/nvram/$_mi_sub"
            [ -e "$_mi_mp" ] || continue
            if awk -v m="$_mi_mp" '$5==m{found=1} END{exit !found}' /proc/self/mountinfo 2>/dev/null; then
                continue
            fi
            mount --bind "$_mi_src" "$_mi_mp" 2>/dev/null || log "aviso: nao consegui espelhar $_mi_sub em $_mi_mp"
        done
        return 0
    }

    mirror_overlays_to_sdk() {
        if [ -d "$PLUG_VIEW" ] && [ -f "$PLUG_VIEW/.miragem_view" ] && mounted_at /nvram/plugins; then
            bind_into_sdk_chroot "$PLUG_VIEW" "plugins"
        fi
        if [ -f "$DB_SESS" ] && mounted_at "$DB_REAL"; then
            bind_into_sdk_chroot "$DB_SESS" "system.conf.db"
        fi
        return 0
    }

    ensure_plugin_overlay() {
        mkdir -p "$SESS" 2>/dev/null || return 1
        # nosso overlay valido: view marcada e real_plugins montado
        if mounted_at /nvram/plugins && [ -f /nvram/plugins/.miragem_view ] && mounted_at "$PLUG_REAL" && [ -d "$PLUG_VIEW" ]; then
            chmod 777 "$PLUG_VIEW" /nvram/plugins 2>/dev/null || true
            mirror_overlays_to_sdk
            return 0
        fi
        # limpa overlay antigo/parcial (inclusive leftover que deixou /nvram/plugins vazio/tmpfs)
        unjam_mount /nvram/plugins >/dev/null 2>&1 || true
        unjam_mount "$PLUG_REAL" >/dev/null 2>&1 || true
        rm -rf "$PLUG_VIEW" "$PLUG_REAL" 2>/dev/null || true
        mkdir -p "$PLUG_VIEW" "$PLUG_REAL" 2>/dev/null || return 1
        chmod 777 "$PLUG_VIEW" 2>/dev/null || true
        mount --bind /nvram/plugins "$PLUG_REAL" 2>/dev/null || return 1
        # floresta de symlinks: nao copia pacotes originais; escrita vai p/ view
        for _e in "$PLUG_REAL"/* "$PLUG_REAL"/.[!.]* "$PLUG_REAL"/..?*; do
            [ -e "$_e" ] || [ -L "$_e" ] || continue
            _b="${_e##*/}"
            if [ ! -e "$PLUG_VIEW/$_b" ] && [ ! -L "$PLUG_VIEW/$_b" ]; then
                ln -s "$_e" "$PLUG_VIEW/$_b" 2>/dev/null || true
            fi
        done
        : > "$PLUG_VIEW/.miragem_view" 2>/dev/null || true
        mount --bind "$PLUG_VIEW" /nvram/plugins 2>/dev/null || return 1
        mounted_at /nvram/plugins || return 1
        [ -f /nvram/plugins/.miragem_view ] || return 1
        mirror_overlays_to_sdk
        return 0
    }

    overlay_mode_db() {
        cat "$DB_MODE_FILE" 2>/dev/null || echo "none"
    }

    cleanup_overlays_if_unused() {
        _left=0
        for _m in "$APPS_ROOT"/*.meta; do
            [ -f "$_m" ] && _left=1
        done
        if [ "$_left" = "1" ]; then return 0; fi
        _dm="$(overlay_mode_db)"
        if mounted_at "$DB_REAL"; then
            unjam_mount "$DB_REAL" >/dev/null 2>&1 || true
            if mounted_at "$DB_REAL"; then log "aviso: nao consegui desmontar $DB_REAL"; fi
        elif [ "$_dm" = "direct" ] && [ -f "$DB_BASE_PERSIST" ]; then
            cp -p "$DB_BASE_PERSIST" "$DB_REAL" 2>/dev/null || true
        fi
        if mounted_at /nvram/plugins; then unjam_mount /nvram/plugins >/dev/null 2>&1 || true; fi
        if mounted_at "$PLUG_REAL"; then unjam_mount "$PLUG_REAL" >/dev/null 2>&1 || true; fi
        # remove copias propagadas do overlay no namespace do SdkLauncher (senao ficam //deleted)
        _un=0
        while [ "$_un" -lt 32 ]; do
            _mp="$(awk '$4 ~ /\/miragem\/apps\/(plugin_view|system.conf.db)/ {print $5; exit}' /proc/self/mountinfo 2>/dev/null || true)"
            [ -n "$_mp" ] || break
            umount "$_mp" 2>/dev/null || umount -l "$_mp" 2>/dev/null || break
            _un=$((_un + 1))
        done
        rm -rf "$PLUG_VIEW" "$PLUG_REAL" 2>/dev/null || true
        rm -f "$DB_MODE_FILE" "$DB_SESS" "$DB_BASE" 2>/dev/null || true
        if mounted_at /nvram/plugins; then log "aviso: /nvram/plugins continua montado como overlay apos cleanup"; fi
        if mounted_at "$DB_REAL"; then log "aviso: $DB_REAL continua montado como overlay apos cleanup"; fi
    }

    reg_write() {
        _tmp="$APPS_ROOT/.registry.$$.tmp"
        {
            printf '{"schema":1,"updated":"%s","apps":[' "$(date '+%Y-%m-%dT%H:%M:%S' 2>/dev/null || echo '?')"
            _first=1
            for _mf in "$APPS_ROOT"/*.meta; do
                [ -f "$_mf" ] || continue
                _id=""; _title=""; _ver=""; _kind=""; _slot=""; _rt=""; _pkg=""; _md5=""; _en="1"; _hid="0"; _inst=""
                while IFS='=' read -r _k _v; do
                    case "$_k" in
                        id) _id="$_v";; title) _title="$_v";; version) _ver="$_v";;
                        kind) _kind="$_v";; slot) _slot="$_v";; runtime_id) _rt="$_v";;
                        package) _pkg="$_v";; md5) _md5="$_v";; enabled) _en="$_v";;
                        hidden) _hid="$_v";; installed_at) _inst="$_v";;
                    esac
                done < "$_mf"
                [ -n "$_id" ] || continue
                [ "$_first" = "1" ] || printf ','
                _first=0
                _et="$(printf '%s' "$_title" | json_esc)"
                _ee="$(printf '%s' "$_pkg" | json_esc)"
                printf '{"id":"%s","title":"%s","version":"%s","kind":"%s","slot":"%s","runtime_id":"%s","package":"%s","md5":"%s","enabled":%s,"hidden":%s,"installed_at":"%s"}' \
                    "$_id" "$_et" "$_ver" "$_kind" "$_slot" "$_rt" "$_ee" "$_md5" \
                    "$( [ "$_en" = "1" ] && echo true || echo false )" \
                    "$( [ "$_hid" = "1" ] && echo true || echo false )" "$_inst"
            done
            printf ']}\n'
        } > "$_tmp" 2>/dev/null && mv -f "$_tmp" "$REG_JSON" 2>/dev/null || { rm -f "$_tmp" 2>/dev/null; true; }
    }

    meta_get() { # $1=meta$2=key
        [ -r "$1" ] || { printf ''; return 0; }
        sed -n "s/^$2=//p" "$1" 2>/dev/null | head -1
    }

    meta_set() { # $1=meta $2=key $3=val
        _mt="$1.$$.tmp"
        awk -v k="$2" -v v="$3" 'BEGIN{done=0} $0 ~ "^"k"=" {print k"="v; done=1; next} {print} END{if(!done) print k"="v}' "$1" > "$_mt" 2>/dev/null && mv -f "$_mt" "$1" 2>/dev/null || rm -f "$_mt" 2>/dev/null
    }

    store_index() {
        for _f in /tmp/miragem/store/index.json /nvram/miragem/store/index.json; do
            [ -r "$_f" ] && { printf '%s' "$_f"; return 0; }
        done
        return 1
    }

    store_field() { # $1=id $2=field
        _sf="$(store_index 2>/dev/null || true)"
        [ -n "$_sf" ] || { printf ''; return 0; }
        awk -v id="$1" -v key="$2" '
            BEGIN{inobj=0}
            {
                if (!inobj && $0 ~ ("\"id\"[ \t]*:[ \t]*\"" id "\"")) inobj=1
                if (inobj) {
                    pat = "\"" key "\"[ \t]*:[ \t]*\"[^\"]*\""
                    if (match($0, pat)) {
                        s=substr($0,RSTART,RLENGTH)
                        sub(/^[^:]*:[ \t]*"/,"",s); sub(/"$/,"",s)
                        print s; exit
                    }
                    if ($0 ~ /^[ \t]*}[ \t]*,?[ \t]*$/) { exit }
                }
            }' "$_sf" 2>/dev/null
    }

    resolve_package() { # $1=id; echo path
        _id="$1"
        if [ -n "${MIRAGEM_APP_PACKAGE:-}" ] && [ -f "${MIRAGEM_APP_PACKAGE}" ]; then
            printf '%s' "${MIRAGEM_APP_PACKAGE}"; return 0
        fi
        _bn="$(store_field "$_id" package)"
        _url="$(store_field "$_id" url)"
        _ub=""; [ -n "$_url" ] && _ub="${_url##*/}"
        _cands=""
        [ -n "$_bn" ] && _cands="$_cands $_bn"
        [ -n "$_ub" ] && _cands="$_cands $_ub"
        case "$_id" in
            miragem) _cands="$_cands miragem-ndk.zip miragem-roku.zip miragem.zip";;
            doom|doom-ndk) _cands="$_cands doom_dev.zip doom.zip";;
        esac
        _cands="$_cands ${_id}.zip"
        for _n in $_cands; do
            for _d in /tmp/miragem/store/packages /nvram/miragem/store/packages /nvram/miragem/apps/packages /tmp/miragem/apps /nvram/miragem /tmp/miragem; do
                if [ -f "$_d/$_n" ]; then printf '%s' "$_d/$_n"; return 0; fi
            done
        done
        return 1
    }

    manifest_get() { # $1=manifest_text $2=key ; read stdin? use string newline
        printf '%s\n' "$1" | sed -n "s/^$2=//p" | head -1 | tr -d '\r'
    }

    pkg_manifest() { # $1=zip
        unzip -p "$1" manifest 2>/dev/null | tr -d '\r' || true
    }

    manifest_val() { # $1=zip $2=key
        unzip -p "$1" manifest 2>/dev/null | tr -d '\r' | sed -n "s/^$2=//p" | head -1
    }

    file_md5() {
        md5sum "$1" 2>/dev/null | awk '{print $1}'
    }

    validate_zip() {
        _magic="$(head -c 4 "$1" 2>/dev/null | od -An -tx1 | tr -d ' \n')"
        [ "$_magic" = "504b0304" ] || tv_die "pacote invalido (nao e ZIP): $1"
    }

    persist_package() { # $1=id $2=src -> echo dest path
        _id="$1"; _src="$2"
        _dst="$PKG_DIR/$_id.zip"
        mkdir -p "$PKG_DIR" 2>/dev/null || tv_die "nao consegui criar $PKG_DIR"
        if [ "$_src" != "$_dst" ]; then
            _sm="$(file_md5 "$_src")"; _dm="$(file_md5 "$_dst")"
            if [ -z "$_sm" ] || [ "$_sm" != "$_dm" ]; then
                cp -f "$_src" "$_dst.tmp.$$" 2>/dev/null && chmod 644 "$_dst.tmp.$$" && mv -f "$_dst.tmp.$$" "$_dst" || { rm -f "$_dst.tmp.$$"; tv_die "falha ao copiar pacote para $PKG_DIR"; }
            fi
        fi
        printf '%s' "$_dst"
    }

    live_plugin_exists() { live_has_id "$1"; }

    find_used_slot() { # $1=slot $2=except_app_id ; echo app id if used
        for _mf in "$APPS_ROOT"/*.meta; do
            [ -f "$_mf" ] || continue
            _mid="$(meta_get "$_mf" id)"
            [ "$_mid" = "$2" ] && continue
            _ms="$(meta_get "$_mf" slot)"
            _mr="$(meta_get "$_mf" runtime_id)"
            if [ "$_ms" = "$1" ] || [ "$_mr" = "$1" ]; then printf '%s' "$_mid"; return 0; fi
        done
        return 1
    }

    find_used_runtime() { # $1=runtime $2=except
        for _mf in "$APPS_ROOT"/*.meta; do
            [ -f "$_mf" ] || continue
            _mid="$(meta_get "$_mf" id)"
            [ "$_mid" = "$2" ] && continue
            [ "$(meta_get "$_mf" runtime_id)" = "$1" ] && { printf '%s' "$_mid"; return 0; }
        done
        return 1
    }

    is_protected_slot() {
        [ "$1" = "dev" ] && return 1
        case "$1" in
            sdklauncher|mfg_app_changhong|roku_mfg_lib|roku_tuning_app|screensaver_backlight|tvinput.*) return 0;;
        esac
        _loc="$(plugin_field "$1" _location)"
        _rom="$(plugin_field "$1" m.rom_only)"
        if [ "$_loc" = "0" ] || [ "$_rom" = "1" ]; then return 0; fi
        return 1
    }

    attr_file_volatile() { # $1=attr json path ; true se slot original e theme/screensaver visivel/ativo
        # O Roku restaura/sincroniza o plugin original quando o screensaver/tema
        # ativo roda (ex.: Relogio analogico 5534): zip/attr voltam ao original.
        # Slots ocultos (m.hidden=1) sao os seguros para retag.
        _avf="$1"
        [ -f "$_avf" ] || return 1
        grep -q '"m\.hidden":"1"' "$_avf" 2>/dev/null && return 1
        grep -Eq '"m\._c\.(has_screensaver|has_theme)":"1"' "$_avf" 2>/dev/null || return 1
        return 0
    }

    slot_attr_volatile() { # $1=slot
        _sav="$(attr_file_of "$1" 2>/dev/null || true)"
        [ -n "$_sav" ] && [ -f "$_sav" ] && attr_file_volatile "$_sav"
    }

    meta_slot_volatile() { # $1=app id $2=slot
        _msv_bk="$BK_DIR/$1/original.attr.json"
        if [ -f "$_msv_bk" ]; then
            attr_file_volatile "$_msv_bk" && return 0
            return 1
        fi
        slot_attr_volatile "$2"
    }

    is_safe_slot() {
        _sid="$1"
        is_protected_slot "$_sid" && return 1
        _libs="$(plugin_field "$_sid" m.bs_libs_provided)"
        _slibs="$(plugin_field "$_sid" m.sg_component_libs_provided)"
        [ -z "$_libs" ] && [ -z "$_slibs" ] || return 1
        _th="$(plugin_field "$_sid" m._c.has_theme)"
        _ss="$(plugin_field "$_sid" m._c.has_screensaver)"
        [ "$_th" = "1" ] || [ "$_ss" = "1" ] || return 1
        _hid="$(plugin_field "$_sid" m.hidden)"
        [ "$_hid" = "1" ] || return 1
        return 0
    }

    auto_slot() { # $1=app id
        _aid="$1"
        # 1) alvo explicito do catalogo (ex.: miragem -> dev)
        _tgt="$(store_field "$_aid" target)"
        case "$_tgt" in
            ""|selectable|auto|any) ;;
            *)
                if live_plugin_exists "$_tgt" || [ -f "$(attr_file_of "$_tgt" 2>/dev/null || true)" ]; then
                    printf '%s' "$_tgt"; return 0
                fi
                ;;
        esac
        # 2) base_app opcional do catalogo (titulo do app base, quando houver)
        _base="$(store_field "$_aid" base_app)"
        if [ -n "$_base" ]; then
            _hit="$(for _f in /tmp/ipc/plugins/*.attr; do
                [ -r "$_f" ] || continue
                _t="$(attr_file_field "$_f" m.title | tr 'A-Z' 'a-z')"
                case "$_t" in *"$(printf '%s' "$_base" | tr 'A-Z' 'a-z')"*) attr_file_field "$_f" _id; break;; esac
            done)"
            [ -n "$_hit" ] && { printf '%s' "$_hit"; return 0; }
        fi
        # 3) slot seguro (PoC multi-plugin 696778 primeiro, depois themes/screensavers)
        if live_plugin_exists 696778 && is_safe_slot 696778; then
            _u="$(find_used_slot 696778 "$_aid" 2>/dev/null || true)"
            [ -z "$_u" ] && { printf '696778'; return 0; }
        fi
        for _f in /tmp/ipc/plugins/*.attr; do
            [ -r "$_f" ] || continue
            _sid="$(attr_file_field "$_f" _id)"
            [ -n "$_sid" ] || continue
            if is_safe_slot "$_sid"; then
                _u="$(find_used_slot "$_sid" "$_aid" 2>/dev/null || true)"
                [ -z "$_u" ] && { printf '%s' "$_sid"; return 0; }
            fi
        done
        return 1
    }

    runtime_id_for() { # $1=app id $2=source slot
        _aid="$1"; _src="$2"
        # 1) preferir o MESMO ID do slot original (sem renomear attr/repository):
        #    o Home/ECP/PluginOrder ja conhecem esse ID; um ID novo tipo <slot>mir
        #    fica invisivel na Home//query/apps ate reboot (some o tile original e
        #    o app instalado nao aparece). O backup em backups/<id>/ restaura o
        #    attr original no remove.
        if valid_runtime_id "$_src" && [ -z "$(find_used_runtime "$_src" "$_aid" 2>/dev/null || true)" ]; then
            printf '%s' "$_src"; return 0
        fi
        # 2) fallback legado: sufixo, preservando a ordem lexicografica do map
        for _suf in mir m m1; do
            _cand="${_src}${_suf}"
            valid_runtime_id "$_cand" || continue
            if ! live_plugin_exists "$_cand" && [ -z "$(find_used_runtime "$_cand" "$_aid" 2>/dev/null || true)" ] && id_order_ok "$_src" "$_cand"; then
                printf '%s' "$_cand"; return 0
            fi
        done
        return 1
    }

    attr_dump_to() { # $1=pid $2=attr $3=outfile
        "$PATCHTOOL" "$1" attrdump "0x$2" > "$3" 2>/dev/null || return 1
        grep -q "key='title'" "$3" 2>/dev/null || return 1
        return 0
    }

    attr_dump_val() { # $1=dump $2=key
        sed -n "s/^[0-9a-fA-F]* key='$2' val='\\(.*\\)' vstr=.*/\\1/p" "$1" 2>/dev/null | head -1
    }

    shq() {
        printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
    }

    clip_attr_sso() { # max 15 bytes em SSO: nao sobrescreve buffer heap original (restore via strref)
        _cl_s="$1"
        _cl_n="$(printf '%s' "$_cl_s" | wc -c | tr -d ' ')"
        if [ "${_cl_n:-0}" -le 15 ]; then
            printf '%s' "$_cl_s"; return 0
        fi
        _cl_h="$(printf '%s' "$_cl_s" | head -c 15 | od -An -tu1 | tr -s ' \n' ' ' | sed 's/^ //;s/ $//')"
        printf '%s' "$_cl_h" | awk '{
            n=0; for(i=1;i<=NF;i++) b[++n]=$i+0;
            cut=0; for(i=n;i>=1 && b[i]>=128 && b[i]<192;i--) cut++;
            if(cut>0){ li=n-cut; if(li>=1 && b[li]>=192){ need=2; if(b[li]>=240) need=4; else if(b[li]>=224) need=3; if(cut+1 < need) n=li-1; } }
            if(n>=1 && b[n]>=192) n--;
            out="";
            for(i=1;i<=n;i++){ c=b[i]; if(c==0) continue; out=out sprintf("%c", c); }
            sub(/[ ]+$/, "", out);
            printf "%s", out;
        }'
    }

    app_is_applied() { # $1=meta_file $2=runtime_id ; true se o attr vivo e o app instalado (nao o original homonimo)
        _aa_meta="$1"; _aa_rt="$2"
        [ -f "$_aa_meta" ] || return 1
        [ -n "$_aa_rt" ] || return 1
        _aa_attr="$(live_attr_of "$_aa_rt" 2>/dev/null || true)"
        [ -n "$_aa_attr" ] || return 1
        _aa_pid="$(app_pid 2>/dev/null || true)"
        [ -n "$_aa_pid" ] || return 1
        _aa_dump="$SESS/.livecheck.$$.dump"
        if ! attr_dump_to "$_aa_pid" "$_aa_attr" "$_aa_dump"; then
            rm -f "$_aa_dump" 2>/dev/null || true
            return 1
        fi
        _aa_live_title="$(attr_dump_val "$_aa_dump" title 2>/dev/null || true)"
        _aa_want="$(clip_attr_sso "$(meta_get "$_aa_meta" title)")"
        [ -n "$_aa_want" ] || _aa_want="$(clip_attr_sso "$(meta_get "$_aa_meta" id)")"
        _aa_ok=0
        if [ "$_aa_live_title" = "$_aa_want" ]; then
            _aa_ui="$(attr_dump_val "$_aa_dump" has_ui 2>/dev/null || true)"
            _aa_ub="$(attr_dump_val "$_aa_dump" usingBytecodeURL 2>/dev/null || true)"
            if [ -z "$_aa_ui" ] || [ "$_aa_ui" = "1" ]; then
                if [ -z "$_aa_ub" ] || [ "$_aa_ub" = "0" ]; then
                    _aa_ok=1
                fi
            fi
        fi
        rm -f "$_aa_dump" 2>/dev/null || true
        [ "$_aa_ok" = "1" ]
    }

    json_set_str() { # $1=file $2=key $3=json-escaped-val ; troca valor string da chave preservando JSON
        _js_f="$1"; _js_k="$2"; _js_v="$3"; _js_t="$_js_f.$$.tmp"
        JW_KEY="\"$_js_k\":\"" JW_VAL="$_js_v" awk '
        BEGIN{ key=ENVIRON["JW_KEY"]; val=ENVIRON["JW_VAL"]; kl=length(key) }
        {
            s=$0; out="";
            while((p=index(s,key))>0){
                out=out substr(s,1,p-1) key val;
                s=substr(s,p+kl);
                esc=0; q=1;
                while(q<=length(s)){
                    c=substr(s,q,1);
                    if(esc){ esc=0 }
                    else if(c=="\\"){ esc=1 }
                    else if(c=="\""){ break }
                    q++;
                }
                s=substr(s,q);
            }
            print out s;
        }' "$_js_f" > "$_js_t" 2>/dev/null && cat "$_js_t" > "$_js_f" 2>/dev/null
        rm -f "$_js_t" 2>/dev/null
    }

    write_patched_attr_json() { # $1=dest $2=backup_json $3=dump $4=title $5=desc $6=maj $7=min $8=bld $9=ui $10=rt $11=src $12=pkg $13=ndk_path
        _wp_dst="$1"; _wp_bk="$2"; _wp_dump="$3"; _wp_title="$4"; _wp_desc="$5"
        _wp_maj="$6"; _wp_min="$7"; _wp_bld="$8"; _wp_ui="$9"
        shift 9
        _wp_rt="$1"; _wp_src="$2"; _wp_pkg="$3"; _wp_ndk="${4:-}"
        [ -f "$_wp_bk" ] || return 1
        cp -f "$_wp_bk" "$_wp_dst" 2>/dev/null || return 1
        _wp_has() { grep -q "key='$1'" "$_wp_dump" 2>/dev/null; }
        _wp_set() { json_set_str "$_wp_dst" "m.$1" "$(printf '%s' "$2" | json_esc)"; }
        if [ "$_wp_rt" != "$_wp_src" ]; then
            json_set_str "$_wp_dst" "_id" "$(printf '%s' "$_wp_rt" | json_esc)"
        fi
        json_set_str "$_wp_dst" "_pkg_path" "$(printf '%s' "$_wp_pkg" | json_esc)"
        if _wp_has title; then _wp_set title "$(clip_attr_sso "$_wp_title")"; fi
        if _wp_has classification; then _wp_set classification "Video"; fi
        if _wp_has hidden; then _wp_set hidden "0"; fi
        if _wp_has _c.has_theme; then _wp_set _c.has_theme "0"; fi
        if _wp_has _c.has_ui; then _wp_set _c.has_ui "1"; fi
        if _wp_has _c.has_screensaver; then _wp_set _c.has_screensaver "0"; fi
        if _wp_has has_ui; then _wp_set has_ui "1"; fi
        if _wp_has major_version; then _wp_set major_version "$_wp_maj"; fi
        if _wp_has minor_version; then _wp_set minor_version "$_wp_min"; fi
        if _wp_has build_version; then _wp_set build_version "$_wp_bld"; fi
        if _wp_has theme; then _wp_set theme ""; fi
        if _wp_has theme_resolutions; then _wp_set theme_resolutions ""; fi
        if _wp_has theme_thumb_fhd; then _wp_set theme_thumb_fhd ""; fi
        if _wp_has theme_thumb_hd; then _wp_set theme_thumb_hd ""; fi
        if _wp_has ui_resolutions; then _wp_set ui_resolutions "$_wp_ui"; fi
        # App BrightScript/SceneGraph em slot de tema/oculto: o attr original
        # do tema tem SDKLauncherSupported=0 e o Roku recusa o launch (503/
        # EXIT_APP_ERROR). So NDK (`ndk_app_path`) mantem o attr original.
        if [ -z "$_wp_ndk" ] && _wp_has SDKLauncherSupported; then _wp_set SDKLauncherSupported "1"; fi
        if _wp_has description; then _wp_set description "$(clip_attr_sso "$_wp_desc")"; fi
        if _wp_has usingBytecodeURL; then _wp_set usingBytecodeURL "0"; fi
        if _wp_has bytecodeURL; then _wp_set bytecodeURL ""; fi
        if _wp_has bytecodeVersion; then _wp_set bytecodeVersion "0"; fi
        return 0
    }

    write_patch_script() { # $1=pid $2=attrhex $3=source $4=runtime $5=pkg_remote $6=mf_ndk $7=out $8=meta
        _pid="$1"; _attr="$2"; _src="$3"; _rt="$4"; _pkg="$5"; _ndk="$6"; _out="$7"; _pm="$8"
        _dump="$_out.dump"
        attr_dump_to "$_pid" "$_attr" "$_dump" || return 1
        cp -f "$_dump" "$_out.origdump" 2>/dev/null || true
        _title="$(meta_get "$_pm" title)"; [ -n "$_title" ] || _title="$(manifest_val "$_pkg" title)"
        [ -n "$_title" ] || _title="Miragem"
        _desc="$(meta_get "$_pm" description)"
        [ -n "$_desc" ] || _desc="App custom Miragem"
        _maj="$(meta_get "$_pm" major)"; [ -n "$_maj" ] || _maj=1
        _min="$(meta_get "$_pm" minor)"; [ -n "$_min" ] || _min=0
        _bld="$(meta_get "$_pm" build)"; [ -n "$_bld" ] || _bld=1
        _ui="$(meta_get "$_pm" ui_resolutions)"; [ -n "$_ui" ] || _ui="fhd,hd"
        : > "$_out"
        {
            printf '#!/bin/sh\n'
            printf 'set +e\n'
            printf 'PT=%s\n' "$(shq "$PATCHTOOL")"
            printf 'PID=%s\n' "$_pid"
            printf 'p(){ "$PT" "$PID" "$@"; }\n'
            printf 'A=0x%s\n' "$_attr"
            printf 'warn(){ echo "APPS_WARN $*"; }\n'
            _has() { grep -q "key='$1'" "$_dump" 2>/dev/null; }
            _set() { # key val [rawstr?]
                if _has "$1"; then
                    printf 'p attrset "$A" %s %s || warn "attrset %s"\n' "$1" "$(shq "$2")" "$1"
                fi
            }
            _set title "$(clip_attr_sso "$_title")"
            _set classification "Video"
            _set hidden "0"
            _set _c.has_theme "0"
            _set _c.has_ui "1"
            _set _c.has_screensaver "0"
            _set has_ui "1"
            _set major_version "$_maj"
            _set minor_version "$_min"
            _set build_version "$_bld"
            _set theme ""
            _set theme_resolutions ""
            _set theme_thumb_fhd ""
            _set theme_thumb_hd ""
            _set ui_resolutions "$_ui"
            _set description "$(clip_attr_sso "$_desc")"
            _set usingBytecodeURL "0"
            _set bytecodeURL ""
            _set bytecodeVersion "0"
            # SDK app em slot de tema: liberar o SdkLauncher (attrset pode nao
            # achar a chave na arvore; rawstr usa o endereco do dump).
            if [ -z "$_ndk" ] && grep -q "key='SDKLauncherSupported'" "$_dump" 2>/dev/null; then
                _sdk_vstr="$(sed -n "s/.*key='SDKLauncherSupported'.*vstr=\([0-9a-fA-F]*\).*/\1/p" "$_dump" | head -1)"
                if [ -n "$_sdk_vstr" ]; then
                    printf 'p rawstr 0x%s 1 || warn "SDKLauncherSupported"\n' "$_sdk_vstr"
                fi
            fi
            if [ "$_rt" != "$_src" ]; then
                printf 'p attrsetid "$A" %s || { echo "APPS_FAIL attrsetid"; exit 1; }\n' "$(shq "$_rt")"
                printf 'p repokey %s %s %s || { echo "APPS_FAIL repokey"; exit 1; }\n' "$REPO_OBJ" "$(shq "$_src")" "$(shq "$_rt")"
            fi
            printf 'p rawstr 0x%s %s || { echo "APPS_FAIL rawstr_path"; exit 1; }\n' "$(printf '%x' $((0x$_attr + 172)))" "$(shq "$_pkg")"
            printf 'echo APPS_PATCH_DONE\n'
        } > "$_out"
        chmod 755 "$_out" 2>/dev/null || true
        return 0
    }

    got_patch_start() {
        copy_tool procwrite >/dev/null 2>&1 || true
        copy_tool ptraceput >/dev/null 2>&1 || true
        if [ ! -x "$PROCWRITE" ] || [ ! -x "$PTRACEPUT" ]; then
            log "aviso: procwrite/ptraceput ausentes; patch GOT RAM-only indisponivel"
            return 0
        fi
        mkdir -p "$SESS" 2>/dev/null
        cat > "$GOT_LOOP" <<'GOTEOF'
#!/bin/sh
NEED=/tmp/miragem/apps/got_need
while [ -f "$NEED" ]; do
  for p in /proc/[0-9]*; do
    [ -d "$p" ] || continue
    [ "$(cat "$p/comm" 2>/dev/null)" = "SdkLauncher" ] || continue
    pid=${p#/proc/}
    [ -f "/tmp/got_orig_w_$pid" ] || /tmp/procwrite "$pid" r 0x1f3820 4 > "/tmp/got_orig_w_$pid" 2>/dev/null
    [ -f "/tmp/got_orig_v_$pid" ] || /tmp/procwrite "$pid" r 0x1f3bac 4 > "/tmp/got_orig_v_$pid" 2>/dev/null
    /tmp/ptraceput "$pid" 0x1f3820 0x0004808f >/dev/null 2>&1
    /tmp/ptraceput "$pid" 0x1f3bac 0x418b96b1 >/dev/null 2>&1
  done
  sleep 1
done
GOTEOF
        chmod 755 "$GOT_LOOP" 2>/dev/null || true
        : > "$GOT_NEED" 2>/dev/null || true
        _running=""
        for _p in /proc/[0-9]*; do
            [ -d "$_p" ] || continue
            _cmd="$(cat "$_p/cmdline" 2>/dev/null | tr '\0' ' ')"
            case "$_cmd" in *"$GOT_LOOP"*) _running="1"; break;; esac
        done
        if [ -z "$_running" ]; then
            nohup sh "$GOT_LOOP" >"$SESS/got_patch.log" 2>&1 </dev/null &
            printf '%s\n' "$!" > "$SESS/got.pid" 2>/dev/null || true
            log "patch GOT RAM-only (sessao) iniciado para app NDK"
        fi
        return 0
    }

    got_patch_stop() {
        _other=0
        for _mf in "$APPS_ROOT"/*.meta; do
            [ -f "$_mf" ] || continue
            [ "$(meta_get "$_mf" got_patch)" = "1" ] && _other=1
        done
        [ "$_other" = "1" ] && return 0
        rm -f "$GOT_NEED" 2>/dev/null || true
        for _p in /proc/[0-9]*; do
            [ -d "$_p" ] || continue
            _cmd="$(cat "$_p/cmdline" 2>/dev/null | tr '\0' ' ')"
            case "$_cmd" in *"$GOT_LOOP"*) kill "${_p#/proc/}" 2>/dev/null || true;; esac
        done
        sleep 1
        if [ -x "$PTRACEPUT" ]; then
            for _p in /proc/[0-9]*; do
                [ -d "$_p" ] || continue
                [ "$(cat "$_p/comm" 2>/dev/null)" = "SdkLauncher" ] || continue
                _pid="${_p#/proc/}"
                [ -f "/tmp/got_orig_w_$_pid" ] || [ -f "/tmp/got_orig_v_$_pid" ] || continue
                _ow="0x00041698"; _ov="0x00041698"
                _raw="$(cat "/tmp/got_orig_w_$_pid" 2>/dev/null | tr -d ' \r\n')"
                case "$_raw" in ????????) _ow="$(tv_revword "$_raw")";; esac
                _raw="$(cat "/tmp/got_orig_v_$_pid" 2>/dev/null | tr -d ' \r\n')"
                case "$_raw" in ????????) _ov="$(tv_revword "$_raw")";; esac
                case "$_ow" in 0x????????) ;; *) _ow="0x00041698";; esac
                case "$_ov" in 0x????????) ;; *) _ov="0x00041698";; esac
                "$PTRACEPUT" "$_pid" 0x1f3820 "$_ow" >/dev/null 2>&1 || true
                "$PTRACEPUT" "$_pid" 0x1f3bac "$_ov" >/dev/null 2>&1 || true
            done
        fi
        rm -f /tmp/got_orig_w_* /tmp/got_orig_v_* 2>/dev/null || true
        rm -f "$SESS/got.pid" 2>/dev/null || true
        return 0
    }

    order_ensure() { # $1=appid $2=source $3=runtime $4=hidden ; sets PO_ADDED HO_ADDED
        PO_ADDED=0; HO_ADDED=0
        _po="$(linkdb_get PluginOrder)"
        _ho="$(linkdb_get HomeScreenVisibleTileOrder)"
        [ -n "$_po" ] || tv_die "nao consegui ler PluginOrder do LinkDB"
        _newpo="$_po"
        if ! csv_has "$_po" "$3"; then
            if csv_has "$_po" "$2"; then
                _newpo="$(list_add "$_po" "$3" "$2" after)"
            elif csv_has "$_po" "dev"; then
                _newpo="$(list_add "$_po" "$3" "dev" before)"
            else
                _newpo="$(list_add "$_po" "$3" "" append)"
            fi
            if [ "$_newpo" != "$_po" ]; then
                linkdb_set PluginOrder "$_newpo" || tv_die "falha ao gravar PluginOrder"
                PO_ADDED=1
            fi
        fi
        _newho="$_ho"
        if [ "$4" = "1" ]; then
            _newho="$(list_remove "$_ho" "$3")"
        elif ! csv_has "$_ho" "$3"; then
            if csv_has "$_ho" "$2" && [ "$2" != "dev" ]; then
                _newho="$(list_add "$_ho" "$3" "$2" after)"
            elif csv_has "$_ho" "dev"; then
                _newho="$(list_add "$_ho" "$3" "dev" before)"
            else
                _newho="$(list_add "$_ho" "$3" "" append)"
            fi
        fi
        if [ "$_newho" != "$_ho" ]; then
            linkdb_set HomeScreenVisibleTileOrder "$_newho" || tv_die "falha ao gravar HomeScreenVisibleTileOrder"
            HO_ADDED=1
        fi
        return 0
    }

    cmd_list_slots_fixed() {
        ensure_dirs
        _po="$(linkdb_get PluginOrder 2>/dev/null || true)"
        _ho="$(linkdb_get HomeScreenVisibleTileOrder 2>/dev/null || true)"
        _tsv="$SESS/slots.$$.tsv"
        _ranked="$SESS/slots.$$.ranked"
        _json="$SESS/slots.$$.json"
        : > "$_tsv" 2>/dev/null || tv_die "sem espaco em /tmp"
        awk -v SEP="$SEP" '
            function jget(s,k,   pat,i,rest,j){
                pat = "\"" k "\":\""
                i = index(s, pat); if (!i) return ""
                rest = substr(s, i + length(pat))
                j = index(rest, "\""); if (!j) return ""
                return substr(rest, 1, j-1)
            }
            {
                id=jget($0,"_id"); if(!id) next
                print id SEP jget($0,"m.title") SEP jget($0,"m.hidden") SEP jget($0,"m._c.has_ui") SEP jget($0,"m._c.has_theme") SEP jget($0,"m._c.has_screensaver") SEP jget($0,"m.classification") SEP jget($0,"m.channelVersionType") SEP jget($0,"m.ndk_app_path") SEP jget($0,"_location") SEP jget($0,"m.rom_only") SEP jget($0,"m.bs_libs_provided") SEP jget($0,"m.sg_component_libs_provided") SEP jget($0,"_pkg_path") SEP jget($0,"m.major_version") SEP jget($0,"m.minor_version") SEP jget($0,"m.build_version")
            }' /tmp/ipc/plugins/*.attr > "$_tsv" 2>/dev/null
        : > "$_ranked"
        while IFS="$SEP" read -r _id _title _hid _ui _th _ss _cls _typ _ndk _loc _rom _libs _slibs _pkg _maj _min _bld; do
            [ -n "$_id" ] || continue
            _kind="plugin"
            if [ "$_th" = "1" ]; then _kind="theme"
            elif [ "$_ss" = "1" ]; then _kind="screensaver"
            elif [ "$_typ" = "NDK" ] || [ -n "$_ndk" ]; then _kind="ndk"
            elif [ "$_ui" = "1" ]; then _kind="app"
            fi
            _protected=0
            if [ "$_id" != "dev" ]; then
                case "$_id" in
                    sdklauncher|mfg_app_changhong|roku_mfg_lib|roku_tuning_app|screensaver_backlight|tvinput.*) _protected=1;;
                esac
                [ "$_loc" = "0" ] && _protected=1
                [ "$_rom" = "1" ] && _protected=1
            fi
            _library=0
            if [ -n "$_libs" ] || [ -n "$_slibs" ]; then _library=1; fi
            _safe=0
            if [ "$_protected" = "0" ] && [ "$_library" = "0" ] && [ "$_hid" = "1" ]; then
                if [ "$_kind" = "theme" ] || [ "$_kind" = "screensaver" ]; then _safe=1; fi
            fi
            _rec=0
            [ "$_id" = "696778" ] && [ "$_safe" = "1" ] && _rec=1
            _in_home=0; csv_has "$_ho" "$_id" && _in_home=1
            _hidden_out=0
            [ "$_hid" = "1" ] && _hidden_out=1
            [ "$_in_home" = "0" ] && _hidden_out=1
            _in_po=0; csv_has "$_po" "$_id" && _in_po=1
            _used="$(find_used_slot "$_id" "" 2>/dev/null || true)"
            _rank=9
            if [ "$_id" = "696778" ]; then _rank=1
            elif [ "$_safe" = "1" ] && [ "$_kind" = "theme" ]; then _rank=2
            elif [ "$_safe" = "1" ]; then _rank=3
            elif [ "$_id" = "dev" ]; then _rank=4
            elif [ "$_hidden_out" = "0" ]; then _rank=5
            elif [ "$_kind" = "ndk" ]; then _rank=6
            elif [ "$_protected" = "0" ]; then _rank=7
            else _rank=8
            fi
            printf "%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s${SEP}%s\n" \
                "$_rank" "$_id" "$_title" "$_hidden_out" "$_safe" "$_rec" "$_kind" "$_cls" "$_typ" \
                "$( [ -n "$_ndk" ] && echo true || echo false )" "$_protected" "$_library" "$_in_home" "$_in_po" \
                "$_pkg" "$_maj" "$_min" "$_bld" "$_used" "$( [ "$_protected" = "1" ] && echo true || echo false )" "$_library" >> "$_ranked"
        done < "$_tsv"
        for _mf in "$APPS_ROOT"/*.meta; do
            [ -f "$_mf" ] || continue
            _aid="$(meta_get "$_mf" id)"; _rt="$(meta_get "$_mf" runtime_id)"; _slot="$(meta_get "$_mf" slot)"
            _title="$(meta_get "$_mf" title)"; _kind="$(meta_get "$_mf" kind)"
            [ -n "$_rt" ] || continue
            printf "0${SEP}%s${SEP}%s${SEP}0${SEP}0${SEP}0${SEP}custom:%s${SEP}${SEP}${SEP}false${SEP}false${SEP}false${SEP}1${SEP}1${SEP}${SEP}0${SEP}0${SEP}0${SEP}%s${SEP}false${SEP}false\n" \
                "$_rt" "$_title" "$_kind" "$_aid" >> "$_ranked"
        done
        sort -t "$SEP" -k1,1n -k2,2 "$_ranked" > "$_ranked.s" 2>/dev/null || cp "$_ranked" "$_ranked.s"
        {
            printf '{"ok":true,"source":"live","slots":['
            _first=1
            while IFS="$SEP" read -r _rank _id _title _hid _safe _rec _kind _cls _typ _ndk _prot _lib _inhome _inpo _pkg _maj _min _bld _used _prot2 _lib2; do
                [ -n "$_id" ] || continue
                _et="$(printf '%s' "$_title" | cut -c1-36 | json_esc)"
                _es="$(printf '%s' "$_kind" | cut -c1-12 | json_esc)"
                _eu="$(printf '%s' "$_used" | cut -c1-24 | json_esc)"
                if [ "$_first" = "0" ]; then printf ','; fi
                _first=0
                printf '{"id":"%s","name":"%s","hidden":%s,"safe":%s,"recommended":%s,"kind":"%s","ndk":%s,"protected":%s' \
                    "$_id" "$_et" \
                    "$( [ "$_hid" = "1" ] && echo true || echo false )" \
                    "$( [ "$_safe" = "1" ] && echo true || echo false )" \
                    "$( [ "$_rec" = "1" ] && echo true || echo false )" \
                    "$_es" "$_ndk" \
                    "$( [ "$_prot" = "1" ] && echo true || echo false )"
                [ -n "$_used" ] && printf ',"used_by":"%s"' "$_eu"
                printf '}'
            done < "$_ranked.s"
            printf ']}\n'
        }
        rm -f "$_tsv" "$_ranked" "$_ranked.s" 2>/dev/null || true
    }

    cmd_status() {
        ensure_dirs
        ensure_tools_optional
        _root="false"; [ "$(id -u 2>/dev/null)" = "0" ] && _root="true"
        _ft="$(srval chroot_findtask)"; _lk="$(srval grsec_lock)"
        _sr="false"; [ "$_ft" = "0" ] && _sr="true"
        _po="$(linkdb_get PluginOrder 2>/dev/null || true)"
        _ho="$(linkdb_get HomeScreenVisibleTileOrder 2>/dev/null || true)"
        _dbm="$(overlay_mode_db)"
        _plgm="false"; mounted_at /nvram/plugins && _plgm="true"
        _dbover="false"; mounted_at "$DB_REAL" && _dbover="true"
        _live_ids=""
        _pid="$(app_pid 2>/dev/null || true)"
        if [ -n "$_pid" ] && [ -x "$PLUGLIST" ]; then
            _live_ids="$(live_plugins 2>/dev/null | awk '{print $2}')"
        fi
        _apps_tmp="$SESS/status.$$.apps"
        : > "$_apps_tmp"
        _first=1
        _count=0
        for _mf in "$APPS_ROOT"/*.meta; do
            [ -f "$_mf" ] || continue
            _id=""; _title=""; _ver=""; _kind=""; _slot=""; _rt=""; _pkg=""; _md5=""
            _en="1"; _hid="0"; _inst=""; _src=""; _gp="0"
            while IFS='=' read -r _k _v; do
                case "$_k" in
                    id) _id="$_v";; title) _title="$_v";; version) _ver="$_v";;
                    kind) _kind="$_v";; slot) _slot="$_v";; runtime_id) _rt="$_v";;
                    package) _pkg="$_v";; md5) _md5="$_v";; enabled) _en="$_v";;
                    hidden) _hid="$_v";; installed_at) _inst="$_v";; source_slot) _src="$_v";;
                    got_patch) _gp="$_v";;
                esac
            done < "$_mf"
            [ -n "$_id" ] || continue
            _live="false"
            if [ -n "$_live_ids" ] && printf '%s\n' "$_live_ids" | grep -qx "$_rt"; then
                if app_is_applied "$_mf" "$_rt"; then _live="true"; fi
            fi
            _present="false"; [ -f "$PKG_DIR/$_id.zip" ] && _present="true"
            _ok="true"; [ "$_live" = "true" ] || _ok="false"
            _et="$(printf '%s' "$_title" | json_esc)"
            _ep="$(printf '%s' "$_pkg" | json_esc)"
            if [ "$_first" = "0" ]; then printf ',' >> "$_apps_tmp"; fi
            _first=0; _count=$((_count + 1))
            printf '{"id":"%s","app_id":"%s","name":"%s","title":"%s","version":"%s","kind":"%s","slot":"%s","source_slot":"%s","runtime_id":"%s","target":"%s","plugin":"%s","base":"%s","package":"%s","path":"%s","md5":"%s","installed":true,"enabled":%s,"live":%s,"hidden":%s,"package_present":%s,"got_patch":%s,"installed_at":"%s"}' \
                "$_id" "$_id" "$_et" "$_et" "$_ver" "$_kind" "$_slot" "$_src" "$_rt" "$_slot" "$_rt" "$_src" \
                "$_ep" "$_ep" "$_md5" \
                "$( [ "$_en" = "1" ] && echo true || echo false )" "$_live" \
                "$( [ "$_hid" = "1" ] && echo true || echo false )" "$_present" \
                "$( [ "$_gp" = "1" ] && echo true || echo false )" "$_inst" >> "$_apps_tmp"
        done
        printf '{"ok":true,"root":%s,"superroot":%s,"findtask":"%s","lock":"%s","overlays":{"plugins":%s,"linkdb_mount":%s,"linkdb_mode":"%s"},"linkdb":{"PluginOrder":"%s","HomeScreenVisibleTileOrder":"%s"},"apps":[' \
            "$_root" "$_sr" "${_ft:-?}" "${_lk:-?}" "$_plgm" "$_dbover" "${_dbm:-none}" \
            "$(printf '%s' "$_po" | json_esc)" "$(printf '%s' "$_ho" | json_esc)"
        cat "$_apps_tmp" 2>/dev/null
        printf '],"count":%s}\n' "$_count"
        rm -f "$_apps_tmp" 2>/dev/null || true
    }

    tv_read_hex() { # pid addr nbytes -> hex string (mem order)
        /tmp/procwrite "$1" r "$2" "$3" 2>/dev/null | tr -d '\r\n '
    }

    tv_revword() { # 8 hex chars in mem order -> 0xXXXXXXXX word
        printf '%s' "$1" | sed -n 's/^\(..\)\(..\)\(..\)\(..\)$/0x\4\3\2\1/p'
    }

    tv_poke_hex_string() { # pid addr_hex hexbytes(string) ; escreve string + NUL, preserva bytes seguintes
        _ph_pid="$1"; _ph_ahex="$2"; _ph_hex="$3"
        _ph_nb=$(( ${#_ph_hex} / 2 ))
        _ph_tot=$(( _ph_nb + 1 ))
        _ph_off=0
        while [ "$_ph_off" -lt "$_ph_tot" ]; do
            _ph_w=0; _ph_mask=0; _ph_i=0
            while [ "$_ph_i" -lt 4 ]; do
                _ph_pos=$(( _ph_off + _ph_i ))
                if [ "$_ph_pos" -lt "$_ph_tot" ]; then
                    if [ "$_ph_pos" -lt "$_ph_nb" ]; then
                        _ph_byte=$((0x${_ph_hex:$((_ph_pos * 2)):2}))
                    else
                        _ph_byte=0
                    fi
                    _ph_w=$(( _ph_w | (_ph_byte << (_ph_i * 8)) ))
                    _ph_mask=$(( _ph_mask | (255 << (_ph_i * 8)) ))
                fi
                _ph_i=$(( _ph_i + 1 ))
            done
            _ph_addr="$(printf '0x%x' $(( 0x$_ph_ahex + _ph_off )))"
            if [ "$_ph_mask" != "4294967295" ]; then
                _ph_old="$("$PTRACEPUT" "$_ph_pid" "$_ph_addr" 0 peek 2>/dev/null | sed -n 's/^old=//p' | head -1)"
                [ -n "$_ph_old" ] || return 1
                _ph_keep=$(( 0x$_ph_old & (4294967295 ^ _ph_mask) ))
                _ph_w=$(( _ph_keep | _ph_w ))
            fi
            "$PTRACEPUT" "$_ph_pid" "$_ph_addr" "$(printf '0x%08x' "$_ph_w")" >/dev/null 2>&1 || return 1
            _ph_off=$(( _ph_off + 4 ))
        done
        return 0
    }

    tv_write_vtable() { # pid fake_addr vt_hex_96 gadget_word
        _pid="$1"; _fake="$2"; _hex="$3"; _gw="$4"
        _vi=0
        while [ "$_vi" -lt 12 ]; do
            _cstart=$((_vi * 8 + 1))
            _cend=$((_vi * 8 + 8))
            _chunk="$(printf '%s' "$_hex" | cut -c"$_cstart-$_cend")"
            _word="$(tv_revword "$_chunk")"
            [ "$_vi" = "2" ] && _word="$_gw"
            _addr="$(printf '0x%x' $((_fake + _vi * 4)))"
            /tmp/ptraceput "$_pid" "$_addr" "$_word" >/dev/null 2>&1 || true
            _vi=$((_vi + 1))
        done
    }

    ndk_allow_patch() { # meta bkdir pid attr_hex dumpfile
        _meta="$1"; _bk="$2"; _pid="$3"; _attr="$4"; _dump="$5"
        _envf="$_bk/ndk.env"
        : > "$_envf" 2>/dev/null || true
        # auth token local: fake vtable no buffer antigo de bytecodeURL (leak), slot hasPerm -> true
        _bl="$(grep "key='bytecodeURL'" "$_dump" 2>/dev/null | head -1)"
        _trip="$(printf '%s\n' "$_bl" | sed -n 's/.* vptr=\([0-9a-fA-F]*\) vlen=\([0-9]*\).*/\1 \2/p')"
        set -- $_trip
        _vptr="${1:-}"; _vlen="${2:-0}"
        if [ -z "$_vptr" ] || [ "$_vlen" -lt 48 ] 2>/dev/null; then
            log "aviso: bypass whitelist NDK nao aplicado (bytecodeURL sem buffer >=48)"
            return 0
        fi
        _fake=$((0x$_vptr))
        _obj_hex="$(tv_read_hex "$_pid" "$(printf '0x%x' $((0x$_attr + 0x38)))" 4)"
        _obj_word="$(tv_revword "$_obj_hex")"
        _obj_dec=$(( _obj_word ))
        if ! [ "$_obj_dec" -gt 4096 ] 2>/dev/null; then
            log "aviso: bypass whitelist NDK nao aplicado (AuthToken invalido)"
            return 0
        fi
        _orig_vptr_hex="$(tv_read_hex "$_pid" "$(printf '0x%x' "$_obj_dec")" 4)"
        _orig_vptr="$(tv_revword "$_orig_vptr_hex")"
        _orig_hex="$(tv_read_hex "$_pid" "$(printf '0x%x' "$_fake")" 48)"
        _vt_hex="$(tv_read_hex "$_pid" "0x41cac734" 48)"
        if [ "${#_orig_hex}" != "96" ] || [ "${#_vt_hex}" != "96" ] || [ -z "$_orig_vptr" ]; then
            log "aviso: bypass whitelist NDK nao aplicado (leitura vtable falhou)"
            return 0
        fi
        tv_write_vtable "$_pid" "$_fake" "$_vt_hex" "0x4113c7b3"
        /tmp/ptraceput "$_pid" "$(printf '0x%x' "$_obj_dec")" "$(printf '0x%x' "$_fake")" >/dev/null 2>&1 || true
        _after="$(tv_revword "$(tv_read_hex "$_pid" "$(printf '0x%x' "$_obj_dec")" 4)")"
        if [ "$_after" != "$(printf '0x%x' "$_fake")" ]; then
            log "aviso: bypass whitelist NDK nao aplicado (escrita token falhou)"
            return 0
        fi
        {
            printf 'token_obj=0x%x\n' "$_obj_dec"
            printf 'token_vptr=%s\n' "$_orig_vptr"
            printf 'fake_vptr=0x%x\n' "$_fake"
            printf 'fake_orig_hex=%s\n' "$_orig_hex"
        } >> "$_envf"
        log "ndk: auth token local liberado (obj 0x$(printf '%x' "$_obj_dec") vptr->0x$(printf '%x' "$_fake"))"
        return 0
    }

    cmd_install() {
        _id="${1:-}"; _slot_arg="${2:-}"; _hidden_req="0"
        valid_id "$_id" || tv_die "id invalido"
        [ -z "$_slot_arg" ] || valid_slot "$_slot_arg" || tv_die "slot invalido"
        need_root; ensure_dirs; ensure_tools
        need_superroot
        _meta="$APPS_ROOT/$_id.meta"
        _existing=0; [ -f "$_meta" ] && _existing=1
        _old_slot=""; _old_rt=""; _old_md5=""; _old_po_added="0"; _old_ho_added="0"; _old_hidden="0"
        if [ "$_existing" = "1" ]; then
            _old_slot="$(meta_get "$_meta" slot)"
            _old_rt="$(meta_get "$_meta" runtime_id)"
            _old_md5="$(meta_get "$_meta" md5)"
            _old_po_added="$(meta_get "$_meta" linkdb_po_added)"
            _old_ho_added="$(meta_get "$_meta" linkdb_ho_added)"
            _old_hidden="$(meta_get "$_meta" hidden)"
            if [ -n "$_slot_arg" ] && [ "$_slot_arg" != "$_old_slot" ]; then
                tv_die "app $_id ja instalado no slot $_old_slot; remova antes de trocar de slot"
            fi
            _slot_arg="$_old_slot"
            _hidden_req="$_old_hidden"
        fi
        _src_pkg="$(resolve_package "$_id" 2>/dev/null || true)"
        [ -n "$_src_pkg" ] || tv_die "pacote do app '$_id' ausente na TV (store/packages ou apps/packages); rode install_manager.sh no PC"
        validate_zip "$_src_pkg"
        _pkg="$(persist_package "$_id" "$_src_pkg")"
        _md5="$(file_md5 "$_pkg")"
        [ -n "$_md5" ] || tv_die "nao consegui calcular md5 do pacote"
        _mf="$(pkg_manifest "$_pkg")"
        _title="$(manifest_get "$_mf" title)"; [ -n "$_title" ] || _title="$(store_field "$_id" name)"
        [ -n "$_title" ] || _title="$_id"
        _maj="$(manifest_get "$_mf" major_version)"; [ -n "$_maj" ] || _maj="1"
        _min="$(manifest_get "$_mf" minor_version)"; [ -n "$_min" ] || _min="0"
        _bld="$(manifest_get "$_mf" build_version)"; [ -n "$_bld" ] || _bld="1"
        _version="$_maj.$_min.$_bld"
        _ndk_path="$(manifest_get "$_mf" ndk_app_path)"
        _kind="$(store_field "$_id" kind)"
        if [ -n "$_ndk_path" ]; then _kind="ndk"; elif [ "$_kind" = "ndk" ] || [ -z "$_kind" ]; then _kind="app"; fi
        _ui="$(manifest_get "$_mf" ui_resolutions)"; [ -n "$_ui" ] || _ui="fhd,hd"
        _desc="$(manifest_get "$_mf" subtitle)"; [ -n "$_desc" ] || _desc="$_title"
        _desc="$(printf '%s' "$_desc" | json_esc)" # segura para dump/patch (sem aspas/barra)
        _hidden_req="${MIRAGEM_APP_HIDDEN:-$_hidden_req}"
        _pid="$(app_pid)"
        [ -n "$_pid" ] || tv_die "processo Application nao encontrado"

        if [ "$_existing" = "1" ] && [ -n "$_old_rt" ] && live_has_id "$_old_rt" && app_is_applied "$_meta" "$_old_rt"; then
            # ja ativo nesta sessao: idempotente/atualizacao de pacote
            _view_zip="$PLUG_VIEW/$_old_rt.zip"
            if [ ! -f "$_view_zip" ]; then
                ensure_plugin_overlay || tv_die "overlay de plugins indisponivel"
            fi
            _pkg_changed=0
            if [ "$_old_md5" != "$_md5" ] || [ "$(file_md5 "$_view_zip")" != "$_md5" ]; then
                _pkg_changed=1
                if [ -L "$_view_zip" ]; then rm -f "$_view_zip"; fi
                cp -f "$_pkg" "$_view_zip.tmp.$$" && chmod 644 "$_view_zip.tmp.$$" && mv -f "$_view_zip.tmp.$$" "$_view_zip" || tv_die "falha ao atualizar zip da sessao"
                if [ -d "/nvram/plugins/${_old_rt}.unloaded" ] && [ ! -L "/nvram/plugins/${_old_rt}.unloaded" ]; then rm -rf "/nvram/plugins/${_old_rt}.unloaded"; fi
                rm -f "/tmp/rsgPlugins/miragem-${_old_rt}"* 2>/dev/null || true
                rm -f "/var/cache/cachefs/nopersist/mod_cache/${_old_rt}.mod" "/var/cache/cachefs/nopersist/mod_cache/${_old_rt}.ccc" 2>/dev/null || true
            fi
            ensure_db_overlay || tv_die "nao consegui preparar LinkDB"
            _po_added="$_old_po_added"; _ho_added="$_old_ho_added"
            order_ensure "$_id" "$_old_slot" "$_old_rt" "$_hidden_req"
            [ "$PO_ADDED" = "1" ] && _po_added="1"
            [ "$HO_ADDED" = "1" ] && _ho_added="1"
            meta_set "$_meta" md5 "$_md5"
            meta_set "$_meta" package "$_pkg"
            meta_set "$_meta" title "$_title"
            meta_set "$_meta" version "$_version"
            meta_set "$_meta" kind "$_kind"
            meta_set "$_meta" linkdb_po_added "$_po_added"
            meta_set "$_meta" linkdb_ho_added "$_ho_added"
            if [ -n "$_ndk_path" ]; then
                if [ "$_pkg_changed" = "1" ]; then
                    ndk_watch_stop
                    rm -rf "/tmp/miragem/ndk_exec/$_id" 2>/dev/null || true
                fi
                ndk_watch_start
            fi
            _pr_id="$_id"; _pr_pkg="$_pkg"; _pr_md5="$_md5"; _pr_title="$_title"
            reg_write
            _et="$(printf '%s' "$_pr_title" | json_esc)"
            printf '{"ok":true,"already":true,"id":"%s","slot":"%s","runtime_id":"%s","package":"%s","md5":"%s","title":"%s"}\n' \
                "$_pr_id" "$_old_slot" "$_old_rt" "$_pr_pkg" "$_pr_md5" "$_et"
            return 0
        fi

        # resolve source slot
        _src="$_slot_arg"
        if [ -z "$_src" ]; then
            _src="$(auto_slot "$_id" 2>/dev/null || true)"
            [ -n "$_src" ] || tv_die "nenhum slot seguro disponivel; informe slot via list-slots/install <id> <slot>"
        fi
        valid_slot "$_src" || tv_die "slot invalido"
        if ! live_has_id "$_src"; then
            # attr files podem ter slot ainda nao carregado? exige live Plugins
            if [ ! -f "$(attr_file_of "$_src" 2>/dev/null || true)" ]; then
                tv_die "slot '$_src' nao existe no Plugins (use list-slots)"
            fi
        fi
        if is_protected_slot "$_src" && [ "${MIRAGEM_FORCE_SLOT:-0}" != "1" ]; then
            tv_die "slot '$_src' e protegido/sistema (ROM ou critico); use MIRAGEM_FORCE_SLOT=1 se realmente quiser"
        fi
        if slot_attr_volatile "$_src" && [ "${MIRAGEM_ALLOW_VOLATILE_SLOT:-0}" != "1" ]; then
            tv_die "slot '$_src' e screensaver/tema ativo (o Roku restaura o original); use Automatico ou um slot oculto seguro"
        fi
        _used="$(find_used_slot "$_src" "$_id" 2>/dev/null || true)"
        [ -z "$_used" ] || tv_die "slot '$_src' ja esta em uso pelo app $_used"

        if [ "$_existing" = "1" ] && [ -n "$_old_rt" ]; then
            [ "$_src" = "$_old_slot" ] || tv_die "app $_id ja registrado com slot $_old_slot"
            # nao aplicado nesta sessao (ex.: reboot/root novo): reaplica no
            # mesmo ID do slot (migra metas antigos com sufixo *mir)
            _rt="$(runtime_id_for "$_id" "$_src" 2>/dev/null || true)"
            [ -n "$_rt" ] || _rt="$_old_rt"
        else
            _rt="$(runtime_id_for "$_id" "$_src" 2>/dev/null || true)"
            [ -n "$_rt" ] || tv_die "nao consegui derivar runtime_id seguro para slot $_src"
        fi
        _usedr="$(find_used_runtime "$_rt" "$_id" 2>/dev/null || true)"
        [ -z "$_usedr" ] || tv_die "runtime_id '$_rt' ja em uso pelo app $_usedr"
        if [ "$_rt" != "$_src" ] && live_has_id "$_rt"; then
            tv_die "id '$_rt' ja existe no Plugins (nao e deste app); rebooting/removendo primeiro"
        fi

        # overlays obrigatorios (plugins) + DB (com fallback direto)
        ensure_plugin_overlay || tv_die "nao consegui montar overlay de /nvram/plugins (mount/superroot?)"
        ensure_db_overlay || tv_die "nao consegui preparar LinkDB"

        # metadados do slot original a partir do attr file
        _afile="$(attr_file_of "$_src" 2>/dev/null || true)"
        _orig_pkg=""
        _orig_title=""
        if [ -n "$_afile" ]; then
            _orig_pkg="$(attr_file_field "$_afile" _pkg_path)"
            _orig_title="$(attr_file_field "$_afile" m.title)"
        fi
        [ -n "$_orig_pkg" ] || _orig_pkg="/nvram/plugins/$_src.zip"
        [ "$_src" = "dev" ] && [ ! -e "$_orig_pkg" ] && _orig_pkg="/nvram/incoming/dev.zip"

        # backup do slot original antes do retag
        _bk="$BK_DIR/$_id"
        mkdir -p "$_bk" 2>/dev/null || tv_die "falha ao criar backup em $_bk"
        _attr_hex="$(live_attr_of "$_rt" 2>/dev/null || true)"
        if [ -z "$_attr_hex" ]; then
            _attr_hex="$(live_attr_of "$_src" 2>/dev/null || true)"
        fi
        [ -n "$_attr_hex" ] || tv_die "slot $_src nao encontrado no Plugins em memoria (Application pid $_pid)"
        if ! attr_dump_to "$_pid" "$_attr_hex" "$_bk/attr.dump"; then
            tv_die "falha ao ler PluginAttributes de $_src (attr 0x$_attr_hex)"
        fi
        _dt="$(attr_dump_val "$_bk/attr.dump" title 2>/dev/null || true)"
        [ -n "$_dt" ] && _orig_title="$_dt"
        [ -n "$_afile" ] && cp -f "$_afile" "$_bk/original.attr.json" 2>/dev/null || true
        if [ -f "$_orig_pkg" ]; then
            _osz="$(wc -c < "$_orig_pkg" 2>/dev/null | tr -d ' ')"
            if [ -n "$_osz" ] && [ "$_osz" -le 4194304 ]; then
                cp -p "$_orig_pkg" "$_bk/original.pkg.zip" 2>/dev/null || true
            fi
            file_md5 "$_orig_pkg" > "$_bk/original.pkg.md5" 2>/dev/null || true
        fi
        cp -p "$DB_REAL" "$_bk/system.conf.db.pre" 2>/dev/null || true
        {
            printf 'app_id=%s\n' "$_id"
            printf 'source_slot=%s\n' "$_src"
            printf 'runtime_id=%s\n' "$_rt"
            printf 'original_attr=0x%s\n' "$_attr_hex"
            printf 'original_id=%s\n' "$_src"
            printf 'original_pkg=%s\n' "$_orig_pkg"
            printf 'original_title=%s\n' "$_orig_title"
            printf 'original_plugin_order=%s\n' "$(linkdb_get PluginOrder 2>/dev/null)"
            printf 'original_home_order=%s\n' "$(linkdb_get HomeScreenVisibleTileOrder 2>/dev/null)"
        } > "$_bk/meta.env" 2>/dev/null || true

        # zip na view da sessao (caminho visivel /nvram/plugins/<rt>.zip)
        _view_zip="$PLUG_VIEW/$_rt.zip"
        if [ -L "$_view_zip" ]; then rm -f "$_view_zip"; fi
        cp -f "$_pkg" "$_view_zip.tmp.$$" 2>/dev/null && chmod 644 "$_view_zip.tmp.$$" 2>/dev/null && mv -f "$_view_zip.tmp.$$" "$_view_zip" 2>/dev/null || tv_die "falha ao preparar zip da sessao em $_view_zip"
        [ "$(file_md5 "/nvram/plugins/$_rt.zip")" = "$_md5" ] || tv_die "md5 do zip em /nvram/plugins/$_rt.zip nao confere"
        # limpa cache do id da sessao (nunca segue symlink do original)
        if [ -L "/nvram/plugins/${_rt}.unloaded" ]; then rm -f "/nvram/plugins/${_rt}.unloaded"; elif [ -e "/nvram/plugins/${_rt}.unloaded" ]; then rm -rf "/nvram/plugins/${_rt}.unloaded"; fi
        rm -f "/var/cache/cachefs/nopersist/mod_cache/${_rt}.mod" "/var/cache/cachefs/nopersist/mod_cache/${_rt}.ccc" 2>/dev/null || true

        # retag em memoria
        _rt_remote="/nvram/plugins/$_rt.zip"
        _script="$SESS/patch-$_id.sh"
        _tmp_meta="$SESS/patch-$_id.meta"
        {
            printf 'title=%s\n' "$_title"
            printf 'description=%s\n' "$_desc"
            printf 'major=%s\n' "$_maj"
            printf 'minor=%s\n' "$_min"
            printf 'build=%s\n' "$_bld"
            printf 'ui_resolutions=%s\n' "$_ui"
        } > "$_tmp_meta" 2>/dev/null
        write_patch_script "$_pid" "$_attr_hex" "$_src" "$_rt" "$_rt_remote" "$_ndk_path" "$_script" "$_tmp_meta" || tv_die "falha ao gerar patch de memoria"
        _pout="$SESS/patch-$_id.out"
        sh "$_script" > "$_pout" 2>&1 || true
        if ! grep -q "APPS_PATCH_DONE" "$_pout" 2>/dev/null; then
            tv_die "patch de memoria falhou: $(tr '\n' ' ' < "$_pout" 2>/dev/null | cut -c1-300)"
        fi
        if ! live_has_id "$_rt"; then
            tv_die "depois do patch, $_rt nao apareceu no Plugins"
        fi
        log "install $_id: retag $_src -> $_rt ok (attr 0x$_attr_hex, pkg $_rt_remote)"
        # mantem o attr json em /tmp/ipc/plugins coerente com o attr em memoria
        # (o PluginManager/ECP/servicos podem recarregar desse arquivo)
        _ajson="$PLUG_VIEW/_attr.json.$$"
        if write_patched_attr_json "$_ajson" "$_bk/original.attr.json" "$_bk/attr.dump" \
            "$_title" "$_desc" "$_maj" "$_min" "$_bld" "$_ui" "$_rt" "$_src" "$_rt_remote" "$_ndk_path"; then
            _afl="$_afile"
            [ -n "$_afl" ] || _afl="$(attr_file_of "$_rt" 2>/dev/null || true)"
            if [ -n "$_afl" ] && [ -f "$_afl" ]; then
                if cat "$_ajson" > "$_afl" 2>/dev/null; then
                    log "install $_id: attr json atualizado $_afl"
                else
                    log "aviso: falha ao atualizar attr json $_afl"
                fi
            fi
        fi
        rm -f "$_ajson" 2>/dev/null || true
        if [ -n "$_ndk_path" ]; then
            ndk_allow_patch "$_meta" "$_bk" "$_pid" "$_attr_hex" "$_bk/attr.dump"
        fi

        # LinkDB orders
        _po_added="$_old_po_added"; _ho_added="$_old_ho_added"
        order_ensure "$_id" "$_src" "$_rt" "$_hidden_req"
        [ "$PO_ADDED" = "1" ] && _po_added="1"
        [ "$HO_ADDED" = "1" ] && _ho_added="1"

        # persistencia do registro
        _now="$(date '+%Y-%m-%dT%H:%M:%S' 2>/dev/null || echo '?')"
        {
            printf 'id=%s\n' "$_id"
            printf 'title=%s\n' "$_title"
            printf 'version=%s\n' "$_version"
            printf 'kind=%s\n' "$_kind"
            printf 'slot=%s\n' "$_src"
            printf 'source_slot=%s\n' "$_src"
            printf 'runtime_id=%s\n' "$_rt"
            printf 'package=%s\n' "$_pkg"
            printf 'md5=%s\n' "$_md5"
            printf 'enabled=1\n'
            printf 'hidden=%s\n' "$_hidden_req"
            printf 'installed_at=%s\n' "$_now"
            printf 'linkdb_po_added=%s\n' "$_po_added"
            printf 'linkdb_ho_added=%s\n' "$_ho_added"
            printf 'got_patch=0\n' 
        } > "$_meta.tmp.$$" 2>/dev/null && mv -f "$_meta.tmp.$$" "$_meta" 2>/dev/null || { rm -f "$_meta.tmp.$$"; tv_die "falha ao gravar registro $_id"; }
        if [ -n "$_ndk_path" ]; then
            ndk_watch_stop
            rm -rf "/tmp/miragem/ndk_exec/$_id" 2>/dev/null || true
            ndk_watch_start
        fi
        _pr_id="$_id"; _pr_src="$_src"; _pr_rt="$_rt"; _pr_pkg="$_pkg"; _pr_md5="$_md5"; _pr_title="$_title"; _pr_kind="$_kind"; _pr_hidden="$_hidden_req"
        reg_write
        _et="$(printf '%s' "$_pr_title" | json_esc)"
        printf '{"ok":true,"id":"%s","slot":"%s","runtime_id":"%s","package":"%s","md5":"%s","title":"%s","kind":"%s","hidden":%s}\n' \
            "$_pr_id" "$_pr_src" "$_pr_rt" "$_pr_pkg" "$_pr_md5" "$_et" "$_pr_kind" \
            "$( [ "$_pr_hidden" = "1" ] && echo true || echo false )"
    }

    restore_memory_attr() { # $1=meta $2=bkdir
        _meta="$1"; _bk="$2"
        _rt="$(meta_get "$_meta" runtime_id)"
        _src="$(meta_get "$_meta" source_slot)"
        _pid="$(app_pid 2>/dev/null || true)"
        [ -n "$_pid" ] || return 0
        [ -x "$PATCHTOOL" ] || return 0
        ensure_tools_optional
        if ! app_is_applied "$_meta" "$_rt"; then
            log "remove: $_rt nao esta aplicado nesta sessao (boot/root novo); pulando restauracao de attr"
            return 0
        fi
        _cur_attr="$(live_attr_of "$_rt" 2>/dev/null || true)"
        if [ -z "$_cur_attr" ]; then
            log "remove: $_rt nao esta em memoria (boot limpo); pulando restauracao de attr"
            return 0
        fi
        _orig_pkg="$(sed -n 's/^original_pkg=//p' "$_bk/meta.env" 2>/dev/null | head -1)"
        _dump="$_bk/attr.dump"
        _ldump="$SESS/live-$_rt.$$.dump"
        rm -f "$_ldump" 2>/dev/null || true
        if ! attr_dump_to "$_pid" "$_cur_attr" "$_ldump"; then
            log "remove: nao consegui ler attr vivo de $_rt"
            return 0
        fi
        _tok_obj=""; _tok_vptr=""; _fake=""; _fake_hex=""
        _envf="$_bk/ndk.env"
        if [ -f "$_envf" ]; then
            _tok_obj="$(meta_get "$_envf" token_obj)"
            _tok_vptr="$(meta_get "$_envf" token_vptr)"
            _fake="$(meta_get "$_envf" fake_vptr)"
            _fake_hex="$(meta_get "$_envf" fake_orig_hex)"
        fi
        # restaura os 48 bytes originais do buffer usado como fake vtable
        if [ -n "$_fake" ] && [ -n "$_fake_hex" ] && [ "${#_fake_hex}" = "96" ]; then
            _fi=0
            while [ "$_fi" -lt 12 ]; do
                _cs=$((_fi * 8 + 1)); _ce=$((_fi * 8 + 8))
                _ch="$(printf '%s' "$_fake_hex" | cut -c"$_cs-$_ce")"
                _w="$(tv_revword "$_ch")"
                case "$_w" in 0x*) /tmp/ptraceput "$_pid" "$(printf '0x%x' $((_fake + _fi * 4)))" "$_w" >/dev/null 2>&1 || true;; esac
                _fi=$((_fi + 1))
            done
        fi
        # versoes antigas renomeavam ndk_libs_required -> ndk_app_path; volta a chave original
        if grep -q "key='ndk_libs_required'" "$_dump" 2>/dev/null \
           && ! grep -q "key='ndk_libs_required'" "$_ldump" 2>/dev/null \
           && grep -q "key='ndk_app_path'" "$_ldump" 2>/dev/null; then
            _lan="$(grep "key='ndk_app_path'" "$_ldump" 2>/dev/null | head -1 | awk '{print $1}')"
            if [ -n "$_lan" ] && "$PATCHTOOL" "$_pid" nodekey "0x$_lan" ndk_libs_required >/dev/null 2>&1; then
                "$PATCHTOOL" "$_pid" attrset "0x$_cur_attr" ndk_libs_required "" >/dev/null 2>&1 || true
                log "remove: chave ndk_app_path -> ndk_libs_required restaurada"
            else
                log "remove: aviso falha ao renomear ndk_app_path -> ndk_libs_required"
            fi
        fi
        _keys="title classification hidden _c.has_theme _c.has_ui _c.has_screensaver has_ui major_version minor_version build_version theme theme_resolutions theme_thumb_fhd theme_thumb_hd ui_resolutions description usingBytecodeURL bytecodeURL bytecodeVersion ndk_libs_required SDKLauncherSupported"
        _bad=0
        for _k in $_keys; do
            grep -q "key='$_k'" "$_dump" 2>/dev/null || continue
            _ov="$(attr_dump_val "$_dump" "$_k" 2>/dev/null || true)"
            _lline="$(grep "key='$_k'" "$_ldump" 2>/dev/null | head -1)"
            if [ -z "$_lline" ]; then
                log "remove: chave $_k ausente no attr vivo"
                _bad=$((_bad + 1)); continue
            fi
            _cur="$(printf '%s\n' "$_lline" | sed -n "s/^.* val='\(.*\)' vstr=.*/\\1/p")"
            [ "$_cur" = "$_ov" ] && continue
            _trip="$(sed -n "s/^[0-9a-fA-F]* key='$_k' .* vstr=\([0-9a-fA-F]*\) vptr=\([0-9a-fA-F]*\) vlen=\([0-9]*\).*/\1 \2 \3/p" "$_dump" 2>/dev/null | head -1)"
            set -- $_trip
            _ovptr="${2:-}"; _ovlen="${3:-0}"
            _ok=0
            if "$PATCHTOOL" "$_pid" attrset "0x$_cur_attr" "$_k" "$_ov" >/dev/null 2>&1; then
                _ok=1
            fi
            if [ "$_ok" != "1" ] && [ "$_ovlen" -gt 15 ] 2>/dev/null && [ -n "$_ovptr" ] && [ "$_ovptr" != "0" ]; then
                _exp_hex="$(printf '%s' "$_ov" | od -An -tx1 2>/dev/null | tr -d ' \r\n')"
                _act_hex="$(tv_read_hex "$_pid" "0x$_ovptr" "$_ovlen")"
                if [ -n "$_exp_hex" ] && [ "$_act_hex" != "$_exp_hex" ]; then
                    # versoes antigas gravavam description/title longos no buffer heap
                    # original; se o final do buffer ainda confere com o backup,
                    # reescreve os bytes originais e usa strref (auto-heal de sessao)
                    _el=$(( ${#_exp_hex} - 16 )); _al=$(( ${#_act_hex} - 16 ))
                    _et=""; _at=""
                    [ "$_el" -ge 0 ] && _et="${_exp_hex:$_el:16}"
                    [ "$_al" -ge 0 ] && _at="${_act_hex:$_al:16}"
                    if [ -n "$_et" ] && [ "$_et" = "$_at" ] && [ -x "$PTRACEPUT" ] && tv_poke_hex_string "$_pid" "$_ovptr" "$_exp_hex"; then
                        _act_hex="$(tv_read_hex "$_pid" "0x$_ovptr" "$_ovlen")"
                        log "remove: buffer original de $_k reescrito (legado)"
                    else
                        log "remove: buffer original de $_k difere; strref nao aplicado"
                    fi
                fi
                if [ -n "$_exp_hex" ] && [ "$_act_hex" = "$_exp_hex" ]; then
                    _lvstr="$(printf '%s\n' "$_lline" | sed -n 's/^.* vstr=\([0-9a-fA-F]*\) vptr=.*/\1/p')"
                    if [ -n "$_lvstr" ] && "$PATCHTOOL" "$_pid" strref "0x$_lvstr" "0x$_ovptr" "$_ovlen" >/dev/null 2>&1; then
                        _ok=1
                    fi
                else
                    log "remove: buffer original de $_k difere; strref nao aplicado"
                fi
            fi
            if [ "$_ok" != "1" ]; then
                # attrset pode nao achar a chave na arvore (ex.: SDKLauncherSupported);
                # para valores SSO (<=15 bytes) grava direto no objeto string vivo.
                _lvstr="$(printf '%s\n' "$_lline" | sed -n 's/^.* vstr=\([0-9a-fA-F]*\) vptr=.*/\1/p')"
                if [ -n "$_lvstr" ] && "$PATCHTOOL" "$_pid" rawstr "0x$_lvstr" "$_ov" >/dev/null 2>&1; then
                    _ok=1
                fi
            fi
            if [ "$_ok" != "1" ]; then
                log "remove: nao consegui restaurar $_k (len=$_ovlen)"
                _bad=$((_bad + 1))
            fi
        done
        # restaura auth token (vptr) apenas se ainda apontar para o fake vtable
        if [ -n "$_tok_obj" ] && [ -n "$_tok_vptr" ] && [ -n "$_fake" ]; then
            _cur_tok="$(tv_revword "$(tv_read_hex "$_pid" "$_tok_obj" 4)")"
            if [ "$_cur_tok" = "$_fake" ]; then
                /tmp/ptraceput "$_pid" "$_tok_obj" "$_tok_vptr" >/dev/null 2>&1 || true
                _chk_tok="$(tv_revword "$(tv_read_hex "$_pid" "$_tok_obj" 4)")"
                [ "$_chk_tok" = "$_tok_vptr" ] || { log "remove: aviso restore token vptr falhou"; _bad=$((_bad + 1)); }
            else
                log "remove: token vptr atual $_cur_tok != fake $_fake; nao alterado"
            fi
        fi
        # id, repository e pkg path originais
        if [ "$_rt" != "$_src" ]; then
            if ! "$PATCHTOOL" "$_pid" attrsetid "0x$_cur_attr" "$_src" >/dev/null 2>&1; then
                log "remove: aviso falha attrsetid -> $_src"; _bad=$((_bad + 1))
            fi
            if ! "$PATCHTOOL" "$_pid" repokey "$REPO_OBJ" "$_rt" "$_src" >/dev/null 2>&1; then
                log "remove: aviso falha repokey $_rt -> $_src"; _bad=$((_bad + 1))
            fi
        fi
        if [ -n "$_orig_pkg" ]; then
            if ! "$PATCHTOOL" "$_pid" rawstr "$(printf '0x%x' $((0x$_cur_attr + 172)))" "$_orig_pkg" >/dev/null 2>&1; then
                log "remove: aviso falha restaurar pkg_path"; _bad=$((_bad + 1))
            fi
        fi
        log "remove: restore attr $_rt -> $_src (avisos=$_bad)"
        rm -f "$_ldump" 2>/dev/null || true
        return 0
    }

    cmd_remove() {
        _id="${1:-}"
        valid_id "$_id" || tv_die "id invalido"
        need_root; ensure_dirs; ensure_tools_optional
        _meta="$APPS_ROOT/$_id.meta"
        if [ ! -f "$_meta" ]; then
            _eid="$(printf '%s' "$_id" | json_esc)"
            printf '{"ok":true,"id":"%s","removed":false,"msg":"app nao instalado"}\n' "$_eid"
            return 0
        fi
        _src="$(meta_get "$_meta" slot)"
        _rt="$(meta_get "$_meta" runtime_id)"
        _kind="$(meta_get "$_meta" kind)"
        _pu_id="$_id"; _pu_src="$_src"; _pu_rt="$_rt"
        _po_added="$(meta_get "$_meta" linkdb_po_added)"
        _ho_added="$(meta_get "$_meta" linkdb_ho_added)"
        _bk="$BK_DIR/$_id"
        ensure_plugin_overlay >/dev/null 2>&1 || true
        ensure_db_overlay >/dev/null 2>&1 || true
        privacy_remove_linkdb "$_id"
        # attr json em /tmp/ipc/plugins costuma ser reescrito pelo merge do
        # manifest no launch; guarda o caminho para devolver o original no remove
        _afile_restore="$(attr_file_of "$_rt" 2>/dev/null || true)"
        restore_memory_attr "$_meta" "$_bk"
        if [ -z "$_afile_restore" ]; then
            _afile_restore="$(attr_file_of "$_src" 2>/dev/null || true)"
        fi
        if [ -n "$_afile_restore" ] && [ -f "$_afile_restore" ] && [ -f "$_bk/original.attr.json" ]; then
            if cat "$_bk/original.attr.json" > "$_afile_restore" 2>/dev/null; then
                log "remove: attr json restaurado $_afile_restore"
            else
                log "remove: aviso falha ao restaurar attr json $_afile_restore"
            fi
        fi
        # fecha app se ativo? ECP loopback pode 403; tenta Home sem bloquear
        if [ -x /tmp/miragem/ecp ] && [ -n "$_rt" ]; then
            /tmp/miragem/ecp POST "/keypress/Home" >/dev/null 2>&1 || true
        fi
        # remove zip/cache da sessao (nunca segue symlink)
        if [ -n "$_rt" ]; then
            _vz="$PLUG_VIEW/$_rt.zip"
            if [ -L "$_vz" ]; then rm -f "$_vz"; elif [ -f "$_vz" ]; then rm -f "$_vz"; fi
            _ud="/nvram/plugins/${_rt}.unloaded"
            if [ -L "$_ud" ]; then rm -f "$_ud"; elif [ -d "$_ud" ]; then rm -rf "$_ud"; fi
            # mesmo ID: devolve o symlink da view para o pacote/cache originais
            # (senao, enquanto outro app mantiver o overlay montado, o slot
            # original ficaria sem zip/cache na view)
            if [ "$_rt" = "$_src" ]; then
                if [ -e "$PLUG_REAL/$_src.zip" ] && [ ! -e "$PLUG_VIEW/$_src.zip" ] && [ ! -L "$PLUG_VIEW/$_src.zip" ]; then
                    ln -s "$PLUG_REAL/$_src.zip" "$PLUG_VIEW/$_src.zip" 2>/dev/null || true
                fi
                if [ -d "$PLUG_REAL/$_src.unloaded" ] && [ ! -e "$PLUG_VIEW/$_src.unloaded" ] && [ ! -L "$PLUG_VIEW/$_src.unloaded" ]; then
                    ln -s "$PLUG_REAL/$_src.unloaded" "$PLUG_VIEW/$_src.unloaded" 2>/dev/null || true
                fi
            fi
            rm -f "/var/cache/cachefs/nopersist/mod_cache/${_rt}.mod" "/var/cache/cachefs/nopersist/mod_cache/${_rt}.ccc" 2>/dev/null || true
            rm -f "/tmp/rsgPlugins/miragem-${_rt}"* 2>/dev/null || true
            rm -f "/nvram/plugin_usage/bucket2/${_rt}" "/nvram/plugin_usage/bucket2/${_rt}miragem" 2>/dev/null || true
        fi
        # LinkDB: remove tokens adicionados por este app
        if [ -n "$_rt" ]; then
            _po="$(linkdb_get PluginOrder 2>/dev/null || true)"
            _ho="$(linkdb_get HomeScreenVisibleTileOrder 2>/dev/null || true)"
            if [ "$_po_added" = "1" ] && csv_has "$_po" "$_rt"; then
                _newpo="$(list_remove "$_po" "$_rt")"
                linkdb_set PluginOrder "$_newpo" || tv_die "falha ao limpar PluginOrder"
            fi
            if [ "$_ho_added" = "1" ] && csv_has "$_ho" "$_rt"; then
                _newho="$(list_remove "$_ho" "$_rt")"
                linkdb_set HomeScreenVisibleTileOrder "$_newho" || tv_die "falha ao limpar HomeScreenVisibleTileOrder"
            fi
        fi
        rm -f "$_meta" 2>/dev/null || true
        rm -f "$PKG_DIR/$_id.zip" 2>/dev/null || true
        if [ "$_kind" = "ndk" ]; then
            _ndk_left=0
            for _mf in "$APPS_ROOT"/*.meta; do
                [ -f "$_mf" ] || continue
                [ "$(meta_get "$_mf" kind)" = "ndk" ] && _ndk_left=1
            done
            [ "$_ndk_left" = "1" ] || ndk_watch_stop
        fi
        reg_write
        # se nao restam apps: para daemon GOT e desmonta overlays
        _left=0
        for _mf in "$APPS_ROOT"/*.meta; do [ -f "$_mf" ] && _left=1; done
        if [ "$_left" = "0" ]; then
            got_patch_stop
            cleanup_overlays_if_unused
        else
            got_patch_stop
        fi
        _eid="$(printf '%s' "$_pu_id" | json_esc)"
        printf '{"ok":true,"id":"%s","removed":true,"slot":"%s","runtime_id":"%s","remaining":%s}\n' \
            "$_eid" "$_pu_src" "$_pu_rt" "$_left"
    }

    cmd_reapply() {
        ensure_dirs; need_root; ensure_tools
        _ok=0; _fail=0; _first=1
        _outf="$SESS/reapply.$$.out"
        _apps_json=""
        for _pass in 1 2; do
            for _mf in "$APPS_ROOT"/*.meta; do
                [ -f "$_mf" ] || continue
                _aid="$(meta_get "$_mf" id)"; _slot="$(meta_get "$_mf" slot)"
                _rt="$(meta_get "$_mf" runtime_id)"
                _en="$(meta_get "$_mf" enabled)"
                [ -n "$_aid" ] || continue
                [ "$_en" = "0" ] && continue
                if [ "$_pass" = "1" ]; then
                    [ "$_aid" = "miragem" ] || continue
                else
                    [ "$_aid" = "miragem" ] && continue
                fi
                _good=0; _already="false"
                if meta_slot_volatile "$_aid" "$_slot"; then
                    # Slot theme/screensaver ativo/visivel (ex.: 5534 Relogio
                    # analogico): o Roku restaura zip/attr quando o screensaver
                    # roda. Migra para um slot oculto seguro preservando o pacote.
                    log "reapply $_aid: slot $_slot volatil (screensaver/tema ativo); migrando para slot seguro"
                    _mig_ok=0
                    if [ -f "$PKG_DIR/$_aid.zip" ]; then
                        mkdir -p /tmp/miragem/store/packages 2>/dev/null || true
                        cp -f "$PKG_DIR/$_aid.zip" "/tmp/miragem/store/packages/$_aid.zip" 2>/dev/null && _mig_ok=1 || true
                    fi
                    if [ "$_mig_ok" = "1" ] && ( cmd_remove "$_aid" ) > "$_outf" 2>&1; then
                        _newslot="$(auto_slot "$_aid" 2>/dev/null || true)"
                        if [ -z "$_newslot" ] || [ "$_newslot" = "$_slot" ]; then
                            log "reapply $_aid: nenhum slot oculto seguro livre (atual $_slot)"
                        elif ( cmd_install "$_aid" "$_newslot" ) > "$_outf" 2>&1 && grep -q '"ok":true' "$_outf" 2>/dev/null; then
                            _good=1
                            log "reapply $_aid: migrado slot $_slot -> $_newslot"
                            _slot="$_newslot"
                        else
                            log "reapply $_aid: falha ao migrar para $_newslot: $(tr '\n' ' ' < "$_outf" 2>/dev/null | cut -c1-240)"
                        fi
                    else
                        log "reapply $_aid: falha ao preparar migracao (pacote ausente/remove)"
                    fi
                elif [ -n "$_rt" ] && live_has_id "$_rt" && app_is_applied "$_mf" "$_rt"; then
                    _good=1; _already="true"
                else
                    if ( cmd_install "$_aid" "$_slot" ) > "$_outf" 2>&1; then
                        if grep -q '"ok":true' "$_outf" 2>/dev/null; then
                            _good=1
                            grep -q '"already":true' "$_outf" 2>/dev/null && _already="true"
                        fi
                    fi
                fi
                if [ "$_good" = "1" ]; then
                    _ok=$((_ok + 1))
                    log "reapply $_aid slot=$_slot ok already=$_already"
                else
                    _fail=$((_fail + 1))
                    log "reapply $_aid falhou: $(tr '\n' ' ' < "$_outf" 2>/dev/null | cut -c1-240)"
                fi
                _eaid="$(printf '%s' "$_aid" | json_esc)"
                [ "$_first" = "1" ] || _apps_json="$_apps_json,"
                _first=0
                _apps_json="$_apps_json\"$_eaid\""
            done
        done
        rm -f "$_outf" 2>/dev/null || true
        printf '{"ok":%s,"reapplied":%s,"failed":%s,"apps":[%s]}\n' \
            "$( [ "$_fail" = "0" ] && echo true || echo false )" "$_ok" "$_fail" "$_apps_json"
        [ "$_fail" = "0" ] && return 0 || return 1
    }

    case "${1:-}" in
        list-slots) cmd_list_slots_fixed ;;
        status) cmd_status ;;
        install) shift; cmd_install "${1:-}" "${2:-}" ;;
        remove|restore) shift; cmd_remove "${1:-}" ;;
        reapply) cmd_reapply ;;
        *)
            printf '{"ok":false,"error":"uso: apps.sh list-slots|status|install <id> [slot]|remove <id>|reapply"}\n'
            exit 2
            ;;
    esac
    exit 0
fi

# ------------------------- modo PC (contra a TV) -------------------------
exec python3 - "$0" "$@" <<'PYEOF'
import hashlib, json, os, re, shlex, socket, subprocess, sys, time, zipfile

SCRIPT = os.path.abspath(sys.argv[1])
ARGS = sys.argv[2:]
HERE = os.path.dirname(SCRIPT)
REPO = os.path.dirname(HERE)
HOST = os.environ.get("ROKU_HOST", "")
TARGET = os.environ.get("ROKU_TARGET", "h536x-15.0.4.5537")
TOOLS = HERE
TVCMD = os.path.join(TOOLS, "tvcmd.py")
TVPUT = os.path.join(TOOLS, "tvput.py")
if TOOLS not in sys.path:
    sys.path.insert(0, TOOLS)
import tvtransport

def die(msg):
    sys.stderr.write("apps.sh: %s\n" % msg)
    print(json.dumps({"ok": False, "error": msg, "msg": msg}))
    sys.exit(1)

if not HOST:
    die("defina ROKU_HOST com o IP da TV")
if not ARGS:
    die("uso: apps.sh list-slots|status|install <id> [slot]|remove <id>")
CMD = ARGS[0]
if CMD not in ("list-slots", "status", "install", "remove", "restore", "reapply"):
    die("uso: apps.sh list-slots|status|install <id> [slot]|remove <id>|reapply")
if CMD == "restore":
    ARGS[0] = CMD = "remove"

def tv_run(cmd, timeout=60.0):
    try:
        out, rc = tvtransport.run(cmd, hostname=HOST, timeout=timeout)
    except Exception as e:
        return None, 255, str(e)
    out = out or ""
    if rc in (124, 255) and out.startswith("ERRO "):
        return out, rc, out[-300:]
    return out, rc, ""

def ensure_root():
    out, rc, err = tv_run("id", timeout=10)
    if not out or "uid=0" not in out:
        die("sem root na TV (%s): SSH (22) e legado 2222/2323 nao responderam uid=0. "
            "Reative root/GhostLock primeiro (%s)" % (HOST, (out or err or "")[-160:]))

def ensure_2323():
    # compatibilidade: tvtransport escolhe SSH/SCP ou sobe o 2323 sozinho no fallback
    return True

def md5_bytes(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(65536), b""):
            h.update(b)
    return h.hexdigest()

def pkg_basename(id_):
    idx = os.path.join(REPO, "store", "index.json")
    try:
        data = json.load(open(idx))
        for a in data.get("apps", []):
            if a.get("id") == id_:
                p = a.get("package") or ""
                if p:
                    return os.path.basename(p), a
                u = a.get("url") or ""
                if u:
                    return os.path.basename(u), a
                return "", a
    except Exception:
        pass
    return "", {}

def find_local_package(id_):
    envp = os.environ.get("MIRAGEM_APP_PACKAGE", "")
    if envp and os.path.isfile(envp):
        return os.path.abspath(envp)
    base, entry = pkg_basename(id_)
    cands = []
    for name in [base, "miragem-ndk.zip" if id_ == "miragem" else "", id_ + ".zip"]:
        if not name:
            continue
        for d in [os.path.join(REPO, "store", "packages"),
                  os.path.join(REPO, "store"),
                  os.path.join(REPO, "apps", id_, "dist"),
                  os.path.join(REPO, "apps", id_)]:
            cands.append(os.path.join(d, name))
    if id_ == "miragem":
        cands += [
            os.path.join(REPO, "apps", "miragem-ndk", "dist", "miragem-ndk.zip"),
            os.path.join(REPO, "apps", "miragem-roku", "dist", "miragem-roku.zip"),
            os.path.join(os.path.dirname(REPO), "roku", "analysis", "plugin-poc", "miragem-roku.zip"),
        ]
    if id_ in ("doom", "doom-ndk"):
        cands += [os.path.join(REPO, "apps", "doom-ndk", "doom_dev.zip")]
    for p in cands:
        if os.path.isfile(p):
            return os.path.abspath(p)
    # procura generica em apps/*/dist/*.zip conferindo manifest id
    for root, dirs, files in os.walk(os.path.join(REPO, "apps")):
        if root.count(os.sep) - os.path.join(REPO, "apps").count(os.sep) > 3:
            dirs[:] = []
            continue
        for f in files:
            if not f.endswith(".zip"):
                continue
            p = os.path.join(root, f)
            try:
                with zipfile.ZipFile(p) as z:
                    mf = z.read("manifest").decode("utf-8", "replace")
                mid = re.search(r"^id=(.+)$", mf, re.M)
                if mid and mid.group(1).strip() == id_:
                    return p
            except Exception:
                pass
    return None

def tv_put(remote, local):
    for _ in range(3):
        try:
            out, rc = tvtransport.put(remote, local, hostname=HOST)
        except Exception as e:
            out, rc = str(e), 255
        if rc == 0 and "put:" in (out or ""):
            return True
        time.sleep(0.3)
    return False

def remote_md5(path):
    out, rc, _ = tv_run("md5sum %s 2>/dev/null | awk '{print $1}'" % shlex.quote(path), timeout=10)
    if rc != 0 or not out:
        return ""
    m = re.findall(r"\b[0-9a-f]{32}\b", out)
    return m[-1] if m else ""

def sync_file(local, remote_tmp, remote_persist=None, mode="755"):
    if not os.path.isfile(local):
        return True
    lm = md5_bytes(local)
    rm = remote_md5(remote_persist) if remote_persist else ""
    if lm != rm:
        need = True
    elif remote_persist:
        test = "-f"
        if mode == "755":
            test = "-x"
        out, rc, _ = tv_run("test %s %s && echo Y || echo N" % (test, shlex.quote(remote_tmp)), timeout=8)
        need = ("Y" not in (out or ""))
    else:
        need = True
    if not need:
        return True
    if not tv_put(remote_tmp, local):
        sys.stderr.write("apps.sh: aviso: falha ao enviar %s\n" % local)
        return False
    cmds = []
    for dst in [remote_tmp] + ([remote_persist] if remote_persist else []):
        cmds.append("cp -f %s %s 2>/dev/null || true" % (shlex.quote(remote_tmp), shlex.quote(dst)))
        cmds.append("chmod %s %s 2>/dev/null || true" % (mode, shlex.quote(dst)))
    tv_run(" && ".join(cmds) + "; echo OK", timeout=10)
    return True

def sync_tv_assets():
    # diretorios basicos + script + helpers ARM (plugin-poc/native-poc)
    tv_run("mkdir -p /tmp/miragem /tmp/miragem/store/packages /tmp/miragem/apps "
           "/tmp/miragem/bin /nvram/miragem /nvram/miragem/bin /nvram/miragem/store/packages "
           "/nvram/miragem/apps/packages /nvram/miragem/apps/backups && echo OK", timeout=12)
    sync_file(SCRIPT, "/tmp/miragem/apps.sh", "/nvram/miragem/apps.sh", "755")
    # helpers
    candidates = [
        (os.environ.get("MIRAGEM_PLUGIN_POC", "/home/teogabriel/roku-2/roku/analysis/plugin-poc"), ["patchtool", "pluglist", "attrdump"]),
        (os.path.join(os.environ.get("MIRAGEM_NATIVE_POC", "/home/teogabriel/roku-2/roku/analysis/native-poc"), "tools"), ["procwrite", "ptraceput", "patch_got_ndk.sh"]),
    ]
    for d, names in candidates:
        for n in names:
            lp = os.path.join(d, n)
            if not os.path.isfile(lp):
                continue
            mode = "755"
            sync_file(lp, "/tmp/%s" % n, "/nvram/miragem/bin/%s" % n, mode)
            tv_run("mkdir -p /tmp/miragem/bin; cp -f /tmp/%s /tmp/miragem/bin/%s 2>/dev/null || true; chmod %s /tmp/miragem/bin/%s 2>/dev/null || true" % (n, n, mode, n), timeout=8)
    # store index
    idx = os.path.join(REPO, "store", "index.json")
    if os.path.isfile(idx):
        sync_file(idx, "/tmp/miragem/store/index.json", "/nvram/miragem/store/index.json", "644")
    # pacote local para install
    if CMD == "install" and len(ARGS) >= 2:
        id_ = ARGS[1]
        lp = find_local_package(id_)
        if lp:
            base = os.path.basename(lp)
            # envia para /tmp/miragem/store/packages/<basename> se ainda nao houver igual
            rp = "/tmp/miragem/store/packages/%s" % base
            if remote_md5(rp) != md5_bytes(lp):
                if not tv_put(rp, lp):
                    sys.stderr.write("apps.sh: aviso: falha ao enviar pacote %s\n" % lp)
                else:
                    tv_run("chmod 644 %s 2>/dev/null || true" % shlex.quote(rp), timeout=8)

def main():
    ensure_root()
    sync_tv_assets()
    args = " ".join(shlex.quote(a) for a in ARGS)
    out, rc, err = tv_run("sh /tmp/miragem/apps.sh %s" % args, timeout=170)
    if out is None:
        die("falha ao executar apps.sh na TV: %s" % err)
    # o shell remoto pode devolver eco/ruido antes do JSON; imprime saida limpa
    sys.stdout.write(out)
    if out and not out.endswith("\n"):
        sys.stdout.write("\n")
    sys.exit(rc if rc != 124 else 124)

main()
PYEOF
