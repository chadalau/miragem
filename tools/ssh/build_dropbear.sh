#!/usr/bin/env bash
# build_dropbear.sh - compila o Dropbear 2026.95 (estatico, musl ARMv7) usado
# no Miragem e os helpers sftp-server/scp do repo.
#
# Saida em tools/ssh/:
#   dropbear.arm       servidor SSH (porta 22, auth por chave publica)
#   dropbearkey.arm    gerador de host key (dropbearkey -t ed25519)
#   sftp-server.arm    subsystem SFTP v3 minimo (miragem_sftp.c)
#   scp.arm            servidor SCP legado p/ scp -O (miragem_scp.c)
#   cryptpw.arm        gera hash $6$ da senha root na TV (miragem_cryptpw.c)
#
# Uso:
#   bash tools/ssh/build_dropbear.sh
# Env opcionais:
#   TC=/caminho/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf
#   DROPBEAR_TARBALL=/caminho/dropbear-2026.95.tar.bz2  (build offline)
#
# Fonte upstream: https://matt.ucc.asn.au/dropbear/dropbear.html
# Licenca: tools/ssh/LICENSE-Dropbear (copiada do tarball).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
VERSION="2026.95"
URL="https://matt.ucc.asn.au/dropbear/releases/dropbear-${VERSION}.tar.bz2"
SHA256="931b8ed5e8f5493951af656bf0e52164e7cc49a073f8942fabb580472680ad36"
TC="${TC:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf}"
[ -x "${TC}-gcc" ] || { echo "build_dropbear: toolchain nao encontrada: ${TC}-gcc" >&2; exit 1; }
export PATH="$(dirname "${TC}-gcc"):$PATH"

WORK="$(mktemp -d /tmp/opencode/miragem-dropbear-build.XXXXXX 2>/dev/null || mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
TARBALL="${DROPBEAR_TARBALL:-$WORK/dropbear-${VERSION}.tar.bz2}"
if [ ! -f "$TARBALL" ]; then
    echo "== baixando Dropbear $VERSION"
    if command -v curl >/dev/null; then curl -fsSL -o "$TARBALL" "$URL"
    elif command -v wget >/dev/null; then wget -qO "$TARBALL" "$URL"
    else echo "build_dropbear: instale curl/wget ou defina DROPBEAR_TARBALL" >&2; exit 1; fi
fi
echo "$SHA256  $TARBALL" | sha256sum -c - >/dev/null || {
    echo "build_dropbear: sha256 do tarball nao confere" >&2; exit 1; }
tar xjf "$TARBALL" -C "$WORK"
cd "$WORK/dropbear-${VERSION}"
patch -p1 < "$HERE/dropbear-musl.patch"
cp "$HERE/dropbear_localoptions.h" localoptions.h

CC="${TC}-gcc" CFLAGS="-Os -fno-pie" LDFLAGS="-static -no-pie -s" \
./configure --host=arm-linux-musleabihf \
    --disable-zlib --disable-syslog --disable-lastlog --disable-utmp \
    --disable-utmpx --disable-wtmp --disable-wtmpx --disable-loginfunc \
    --disable-pam --enable-static > "$WORK/configure.log" 2>&1
make -j"$(nproc 2>/dev/null || echo 2)" PROGRAMS="dropbear dropbearkey" > "$WORK/make.log" 2>&1

cp dropbear "$HERE/dropbear.arm"
cp dropbearkey "$HERE/dropbearkey.arm"
chmod 755 "$HERE/dropbear.arm" "$HERE/dropbearkey.arm"

"${TC}-gcc" -Os -static -no-pie -s -Wall -Wextra -o "$HERE/sftp-server.arm" "$HERE/miragem_sftp.c"
"${TC}-gcc" -Os -static -no-pie -s -Wall -Wextra -o "$HERE/scp.arm" "$HERE/miragem_scp.c"
"${TC}-gcc" -Os -static -no-pie -s -Wall -Wextra -o "$HERE/cryptpw.arm" "$HERE/miragem_cryptpw.c" -lcrypt
chmod 755 "$HERE/sftp-server.arm" "$HERE/scp.arm" "$HERE/cryptpw.arm"

echo "== ok:"
ls -l "$HERE/dropbear.arm" "$HERE/dropbearkey.arm" "$HERE/sftp-server.arm" "$HERE/scp.arm" "$HERE/cryptpw.arm"
file "$HERE/dropbear.arm" "$HERE/sftp-server.arm" "$HERE/scp.arm" "$HERE/cryptpw.arm" 2>/dev/null || true
