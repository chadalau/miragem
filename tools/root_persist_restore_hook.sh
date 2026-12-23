#!/bin/sh
# root_persist_restore_hook.sh - recria o hook se o root persistente ainda
# estiver habilitado ($BASE/ENABLED). Roda como root (after_root wrapper) ou
# uid=501 (worker apos sucesso); /nvram e 0777, entao ambos conseguem.
#
# Deteccao por capacidade (sem hardcode de modelo): procura o init script que
# le SharedObjectNumPages/shared_object_alloc e o caminho de hook configurado
# nele (ex.: /etc/init.d/S20nvram_sharedobject -> /nvram/SharedObjectNumPages).
BASE=/nvram/miragem/rootpersist
HOOK="${MIRAGEM_RP_HOOK:-}"
if [ -z "$HOOK" ]; then
    HOOK=/nvram/SharedObjectNumPages
    init=""
    if [ -f /etc/init.d/S20nvram_sharedobject ] && grep -q 'SharedObjectNumPages' /etc/init.d/S20nvram_sharedobject 2>/dev/null; then
        init=/etc/init.d/S20nvram_sharedobject
    else
        for f in /etc/init.d/*; do
            [ -f "$f" ] || continue
            if grep -q 'SharedObjectNumPages' "$f" 2>/dev/null && grep -q 'shared_object_alloc' "$f" 2>/dev/null; then
                init="$f"; break
            fi
        done
    fi
    if [ -n "$init" ]; then
        hp=$(sed -n 's/.*["'"'"']\([^"'"'"']*SharedObjectNumPages[^"'"'"']*\)["'"'"'].*/\1/p' "$init" 2>/dev/null | head -n 1)
        case "$hp" in /nvram/*|/tmp/*|/var/*) HOOK="$hp" ;; esac
    fi
fi
CONTENT='; /bin/sh /nvram/miragem/rootpersist/boot.sh'

[ -f "$BASE/ENABLED" ] || exit 0

cur=$(cat "$HOOK" 2>/dev/null | tr -d '\r\n' || true)
if [ "$cur" = "$CONTENT" ]; then
    exit 0
fi

printf '%s\n' "$CONTENT" > "$HOOK.new" 2>/dev/null || exit 1
chmod 644 "$HOOK.new" 2>/dev/null || true
mv -f "$HOOK.new" "$HOOK" 2>/dev/null || { rm -f "$HOOK.new"; exit 1; }
sync 2>/dev/null || true

set -- $(cat /proc/uptime 2>/dev/null)
up=${1:-?}
printf '[uptime=%s] restore_hook ok path=%s\n' "$up" "$HOOK" >> "$BASE/last-boot.log" 2>/dev/null || true
exit 0
