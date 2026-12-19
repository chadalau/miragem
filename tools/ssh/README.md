# tools/ssh — Dropbear + SFTP/SCP para a TV

Binários ARMv7 (musl estático) e fontes do servidor SSH usado pelo Miragem:

- `dropbear.arm`, `dropbearkey.arm` — Dropbear 2026.95 (porta 22, chave
  pública e senha root via shadow próprio), compilados com
  `dropbear-musl.patch` + `dropbear_localoptions.h`
- `sftp-server.arm` — SFTP v3 mínimo (`miragem_sftp.c`, subsystem `sftp`)
- `scp.arm` — lado servidor do SCP legado (`miragem_scp.c`, para `scp -O`)
- `cryptpw.arm` — gera hash SHA-512 crypt `$6$` da senha root na TV
  (`miragem_cryptpw.c`; usado por `start.sh --set-password`)
- `start_ssh.sh` — script que roda na TV (`/nvram/miragem/ssh/start.sh`)
- `neofetch.sh` — mini neofetch POSIX (BusyBox ash): instalado em
  `/nvram/miragem/ssh/neofetch` e restaurado no HOME do SSH
  (`/tmp/miragem/ssh/home/neofetch` / `neofetch.sh`) e no PATH
- `build_dropbear.sh` — build reproduzível (baixa o tarball fixado 2026.95 e
  confere SHA-256; use `DROPBEAR_TARBALL=...` offline)
- `LICENSE-Dropbear` — licença do Dropbear (copiada do tarball)

Instalação/uso e detalhes: **[`docs/SSH.md`](../../docs/SSH.md)**.
