#!/bin/sh
# root_persist_restore_hook.sh - recria /nvram/SharedObjectNumPages se o hook
# ainda estiver habilitado ($BASE/ENABLED). Roda como root (after_root wrapper)
# ou uid=501 (worker apos sucesso); /nvram e 0777, entao ambos conseguem.
BASE=/nvram/miragem/rootpersist
HOOK=/nvram/SharedObjectNumPages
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
printf '[uptime=%s] restore_hook ok\n' "$up" >> "$BASE/last-boot.log" 2>/dev/null || true
exit 0
