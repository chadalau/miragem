# SSH, SCP e SFTP na TV (Dropbear)

O Miragem agora sobe um **servidor SSH leve na própria TV** para substituir o
uso cotidiano do shell cru `2222` (`bindsh`) e do agente de upload `2323`
(`ra6`) pelas ferramentas do PC. Ele sobe automaticamente nos **dois fluxos**
da v1.0.11: no app Roku `Miragem 1.2.8` (ParseJSON UAF, dev mode/sideload) via
`rootagent_clean`/`after_root.sh`, e no fluxo Ginga via
`tools/install_manager.sh`/bootstrap. Depois do root, o PC só é necessário para
o primeiro root Ginga (no ParseJSON UAF o app é self-contained após o
sideload); root/superroot/SSH continuam **por boot**.

> **Senha do SSH ≠ senha do portal dev:** a senha root do SSH tem default
> **`miragem`** (troque-a); a senha do portal de desenvolvimento (Digest,
> porta 80, usada no sideload/Studio) é definida pelo usuário e **não tem valor
> padrão** no Miragem Studio/scripts/docs.

```sh
ssh root@192.168.1.100 'id; uname -a'     # aceita chave pública ou senha root (default: miragem)
scp arquivo.bin root@192.168.1.100:/tmp/arquivo.bin
scp -O arquivo.bin root@192.168.1.100:/tmp/arquivo.bin   # protocolo legado
sftp root@192.168.1.100                                   # subsystem sftp
```

Quem não tem chave pública configurada no PC pode simplesmente digitar a
senha root (default **`miragem`**; troque com `tools/ssh_setup.sh --password`
ou `sh /nvram/miragem/ssh/start.sh --set-password`, veja abaixo). Quem tem
chave em `authorized_keys` entra sem prompt; os scripts do PC usam
`BatchMode=yes` (chave) e nunca ficam pedindo senha.

As ferramentas do repo continuam com a mesma interface (`ROKU_HOST=...`):

```sh
ROKU_HOST=192.168.1.100 ./tools/tvsh                 # shell interativo (SSH/PTY)
ROKU_HOST=192.168.1.100 python3 tools/tvcmd.py 'id'  # comando (stdout+stderr+rc)
ROKU_HOST=192.168.1.100 python3 tools/tvput.py /tmp/dest arquivo.bin
ROKU_HOST=192.168.1.100 python3 tools/tvget.py /tmp/dest arquivo.bin
```

O transporte antigo continua disponível como **fallback automático** (e pode
ser forçado com `ROKU_TRANSPORT=raw`) — veja a seção *Fallback legado*.

## O que é e onde fica

| Componente | Local | Observação |
|---|---|---|
| Dropbear 2026.95 (`dropbear.arm`) | `tools/ssh/dropbear.arm` no repo | estático musl ARMv7, ~330 KB |
| `dropbearkey` | `tools/ssh/dropbearkey.arm` | gera host key Ed25519 na TV |
| SFTP server (`miragem_sftp.c`) | `tools/ssh/sftp-server.arm` | SFTP v3 mínimo (~58 KB) |
| SCP server (`miragem_scp.c`) | `tools/ssh/scp.arm` | lado servidor p/ `scp -O` (~54 KB) |
| `cryptpw` (`miragem_cryptpw.c`) | `tools/ssh/cryptpw.arm` | gera hash `$6$` da senha root na TV (~63 KB) |
| Patch/fonte de build | `tools/ssh/dropbear-musl.patch`, `dropbear_localoptions.h`, `build_dropbear.sh` | reproduzível; baixa o tarball fixado e confere SHA-256 |
| Licença Dropbear | `tools/ssh/LICENSE-Dropbear` | copiada do tarball (MIT-like) |
| Instalador PC | `tools/ssh_setup.sh` | envia/persiste binários+chaves+senha e sobe; `--password` troca a senha |
| Script TV | `tools/ssh/start_ssh.sh` | vira `/nvram/miragem/ssh/start.sh` |
| Binários/script/chaves/senha persistidos | `/nvram/miragem/ssh/` | inclui `shadow` (`root:$6$...`); sobrevive ao `/tmp`/reboot (root continua por boot) |
| Sessão SSH | `/tmp/miragem/ssh/` | binários copiados p/ execução, `home` gravável, pid/log |

Porta e autenticação:

- **Porta 22** (padrão SSH; `MIRAGEM_SSH_PORT`/`ROKU_SSH_PORT` mudam se quiser).
- **Chave pública (mantida como opção):** `authorized_keys` é montado no PC com
  as chaves públicas locais (`ROKU_SSH_KEY` + `ROKU_SSH_PUBKEY`/`~/.ssh/id_*.pub`
  ou `ROKU_SSH_AUTHORIZED_KEYS`) e enviado para
  `/nvram/miragem/ssh/authorized_keys` (modo `600`). Quem tem a chave entra sem
  prompt; os scripts do PC (`tvcmd`/`tvput`/`tvget`/`install_manager`/`apps.sh`)
  usam `BatchMode=yes` e chave.
- **Senha root (habilitada):** o `Dropbear` NÃO usa o `/etc/passwd`/`/etc/shadow`
  da Roku (rootfs squashfs somente leitura e sem `/etc/shadow`). O patch lê um
  shadow simplificado em `MIRAGEM_SSH_PASSWORD_FILE` =
  `/tmp/miragem/ssh/shadow` (linhas `usuario:$6$salt$hash`), restaurado de
  `/nvram/miragem/ssh/shadow` (root `600`) a cada sessão. O hash é **SHA-512
  crypt (`$6$`)** com salt aleatório; a senha em texto não fica armazenada na
  TV. Na primeira instalação o `ssh_setup.sh` define a **senha default
  `miragem`**; troque com `ssh_setup.sh --password '...'` ou pelo comando na TV
  (veja *Trocar a senha*). O Dropbear aceita `publickey` **e** `password`
  (não usamos mais `-s`); senha vazia é rejeitada.
- **Nenhuma chave privada do PC** é copiada para a TV nem versionada no repo.
- A **host key** Ed25519 é gerada pela própria TV na primeira execução com
  `dropbearkey` e persistida em `/nvram/miragem/ssh/dropbear_ed25519_host_key`
  (assim o `known_hosts` do PC não muda a cada boot/root).
- O `HOME` do root na TV é `/tmp/miragem/ssh/home` (a raiz da TV é somente
  leitura e não tem `/root`); cwd dos comandos/SFTP também cai ali. O
  `start.sh` restaura de `/nvram/miragem/ssh/neofetch` o mini **neofetch**
  POSIX (BusyBox ash) em `~/neofetch` (e `~/neofetch.sh` / `bin/neofetch`);
  no SSH basta rodar `neofetch`.
- Forwarding TCP/stream/agent e X11 ficam **compilados fora** do Dropbear.

### Como o Dropbear foi adaptado ao Roku

O build é estático (musl ARMv7; sem depender do loader glibc softfp da TV) e
usa `tools/ssh/dropbear-musl.patch` para poucos ajustes necessários no aparelho:

1. `checkpubkeyperms`: em Roku o `authorized_keys` fica em `/tmp/miragem/ssh`
   (o `/tmp` é `777`); valida só o arquivo e o diretório imediato, ambos
   `root` e `755/600`.
2. `svr_switch_user`/`checkpubkey`: o grsecurity do Roku nega `setgid/setuid/
   setegid/seteuid` mesmo para `root`→`root` (`EPERM`); os ajustes pulam a
   troca quando o processo já está no usuário alvo (login `root`).
3. `svr-chansession`: usa `HOME=/tmp/miragem/ssh/home` e faz `chdir` nele em
   vez do `/root` inexistente.
4. PTY (`bidir_fd=1`): no devpts do Roku fechar o master ao receber EOF do
   cliente matava a saída; agora as direções são controladas separadamente
   (`ssh -tt` com stdin fechado também funciona).
5. `fill_passwd` (`common-session.c`): procura o usuário no shadow próprio em
   `/tmp/miragem/ssh/shadow` antes de `/etc/passwd`/`/etc/shadow`; o
   `svr-authpasswd.c` original do Dropbear valida o hash `$6$` via `crypt()`
   (constante no tempo) e limita tentativas (padrão 10).

O `sftp-server` implementa o subconjunto SFTP v3 usado por `scp`/`sftp`:
INIT/VERSION, REALPATH, STAT/LSTAT/FSTAT, OPEN/READ/WRITE/CLOSE, OPENDIR/
READDIR, MKDIR/RMDIR/REMOVE/RENAME, SETSTAT/FSETSTAT, READLINK/SYMLINK.
Extensões OpenSSH (`posix-rename@`, `fsync@`, `statvfs@`, `expand-path@`,
`copy-data`) não são anunciadas; o cliente usa o protocolo padrão. O `scp`
moderno do OpenSSH 9+/10 usa SFTP por padrão; `scp -O` usa o protocolo legado
atendido por `scp.arm` (arquivos, `-r` e `-p` básicos, nomes com espaço).

## Como compilar

```sh
# toolchain musl ARM (mesma dos demais tools/*.arm); o script baixa o
# dropbear-2026.95.tar.bz2 de matt.ucc.asn.au e confere o SHA-256
TC=~/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf \
  bash tools/ssh/build_dropbear.sh

# build offline: passe o tarball já baixado
DROPBEAR_TARBALL=/caminho/dropbear-2026.95.tar.bz2 bash tools/ssh/build_dropbear.sh
```

O script gera `dropbear.arm`, `dropbearkey.arm`, `sftp-server.arm`,
`scp.arm` e `cryptpw.arm` em `tools/ssh/`. O binário suporta `-D <dir>`
(diretório do `authorized_keys`), lê a senha em `/tmp/miragem/ssh/shadow` e
aponta o subsystem `sftp` para `/tmp/miragem/ssh/bin/sftp-server`.

## Subir / reinstalar / restaurar após reboot

O root da TV continua sendo **por boot** no fluxo padrão (não persiste no flash; ver
`docs/RE.md`). Na **H536X 15.0.4.5537** há a opção validada de root persistente
pós-boot V2 (**Miragem v1.1.0 / Studio 1.1.0 — em preparação; app Roku 1.2.8
inalterado**) via `tools/root_persist.sh`: nesse caso o Dropbear/SSH 22 sobe
sozinho no boot junto com root/superroot/manager (veja
[`PERSISTENCE.md`](PERSISTENCE.md)). Os binários e chaves SSH ficam em
`/nvram/miragem/ssh`; quando o root sobe de novo (manual ou persistente), um
script restaura `/tmp/miragem/ssh` e inicia:

```sh
# instala/atualiza binários + authorized_keys e sobe o Dropbear na 22
ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh

# idempotente: só age se o SSH não estiver respondendo (usado no bootstrap)
ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --ensure

# reinicia o Dropbear (usa o shell legado 2222 no PC; evita matar a própria sessão SSH)
ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --restart
```

### Trocar a senha

A senha default é **`miragem`**. Para trocar (persistido em
`/nvram/miragem/ssh/shadow`, sobrevivendo à restauração de `/tmp` e a
reinstalações sem `--password`):

```sh
# pelo PC (hash SHA-512 gerado com openssl; fallback perl) e já aplica na TV
ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --password 'novasenha'

# ou via variável de ambiente
ROKU_SSH_PASSWORD='novasenha' ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh

# ou direto na TV (usa /tmp/miragem/ssh/bin/cryptpw; não reinicia o Dropbear)
ssh root@192.168.1.100 "sh /nvram/miragem/ssh/start.sh --set-password 'novasenha'"
# (sem argumento, lê a senha do stdin — em tty pergunta sem eco)
```

`--set-password` grava o novo `root:$6$...` em `/nvram/miragem/ssh/shadow` e
copia para `/tmp/miragem/ssh/shadow`; novas conexões já usam a senha nova (não
precisa reiniciar). O `ssh_setup.sh` sem `--password` **preserva** o shadow
existente na TV; só instala o default `miragem` quando o arquivo ainda não
existe. O `ssh_setup.sh --password` aceita qualquer senha não vazia (até 100
caracteres, limite do Dropbear); use uma senha forte se a rede não for isolada.

Integração automática no fluxo existente:

- `tools/install_manager.sh` chama `tools/ssh_setup.sh` antes de instalar
  `miragemd`/srpatch/helpers; como o `auto_root.py` roda o `install_manager.sh`
  quando o root sobe, o SSH também sobe sozinho em cada novo root.
- `tools/miragem_bootstrap.sh` chama `ssh_setup.sh --ensure` no início.
- `tools/start_servers.sh` (`sync_apps_min`) chama `ssh_setup.sh --ensure`
  quando o root já está ativo.
- Na TV, `/nvram/miragem/ssh/start.sh` [start|restart|stop|--set-password] é
  idempotente: copia os binários de `/nvram` para `/tmp/miragem/ssh/bin`
  (rename atômico), restaura `authorized_keys` e `shadow` (senha), gera a host
  key se faltar e inicia o Dropbear.
  Sem reboot, para simular a volta após reboot: apague `/tmp/miragem/ssh`,
  mate o `dropbear` e rode `sh /nvram/miragem/ssh/start.sh` — ele restaura
  tudo do `/nvram` e mantém a mesma host key.

Variáveis do PC (`tools/tvtransport.py`):

| Variável | Padrão | Função |
|---|---|---|
| `ROKU_HOST` | `192.168.1.100` (nos wrappers) | IP da TV |
| `ROKU_TRANSPORT` | `auto` | `auto` (SSH se responder, senão legado), `ssh` (força), `raw` (força legado) |
| `ROKU_SSH_PORT` | `22` | porta SSH (também `-p` no `tvsh`) |
| `ROKU_SSH_KEY` | chaves usuais do OpenSSH | chave privada do cliente (`ssh -i`) |
| `ROKU_SSH_BIN` | `ssh` do PATH/Windows OpenSSH | binário SSH alternativo |
| `ROKU_SSH_HOSTKEY` | `accept-new` | `StrictHostKeyChecking` |
| `ROKU_SSH_KNOWN_HOSTS` | `~/.ssh/known_hosts` | arquivo `known_hosts` alternativo |
| `ROKU_RAW_PORT` | `2222` | porta do shell legado (`bindsh`) |
| `ROKU_RAW_PUT_PORT` | `2323` | porta do agente legado (`ra6`) |

Chaves públicas autorizadas em `ssh_setup.sh`:

- `ROKU_SSH_AUTHORIZED_KEYS=/caminho/authorized_keys` usa o arquivo inteiro; ou
- `ROKU_SSH_PUBKEY=<arquivo|linha>` + `ROKU_SSH_KEY=<privada>` + os
  `~/.ssh/id_ed25519.pub`, `~/.ssh/id_ecdsa.pub`, `~/.ssh/id_rsa.pub` e
  `~/.ssh/roku_root.pub` existentes são reunidos (sem duplicatas) e enviados.

Para adicionar outra chave do PC depois: adicione-a em `~/.ssh/...` ou passe
`ROKU_SSH_AUTHORIZED_KEYS` e rode `tools/ssh_setup.sh` de novo (o Dropbear lê o
`authorized_keys` novo sem reiniciar).

## Ferramentas do PC

- `tools/tvtransport.py`: camada comum. `auto` verifica a porta 22 e testa
  `ssh root@TV :`; se o SSH aceitar a chave, usa `ssh`/`scp` (upload sempre
  para um temporário no mesmo diretório + `mv -f` atômico, então funciona até
  substituindo um executável em uso, ex. `/tmp/srpatch`). Senão, cai no
  protocolo legado; o upload legado sobe o `ra6 bind 2323` sozinho se
  precisar. O `tvput/tvget` usam `scp -p` (preserva modo do arquivo local).
- `tools/tvcmd.py`: roda um comando remoto, imprime stdout+stderr e devolve o
  exit code remoto (SSH `exit 7` → `tvcmd.py` sai 7). Comandos com aspas,
  `;`, `$(...)` e múltiplas linhas funcionam.
- `tools/tvput.py` / `tools/tvget.py`: upload/download via `scp` (SFTP;
  nomes com espaço ok) com fallback legado.
- `tools/tvsh`: abre `ssh -tt root@TV` (porta 22) por padrão; mantém o relay
  PTY legado quando `ROKU_TRANSPORT=raw` ou quando só a 2222 está ativa.
  `-h HOST`, `-p PORTA`, `-w SEGUNDOS`, `--ssh`, `--raw`. Saída: `exit`/Ctrl-D
  no SSH; Ctrl-] no fallback legado (fallback usa `-p 2222` se quiser forçar).
- `tools/apps.sh` (modo PC), `tools/miragem_bootstrap.sh`,
  `tools/install_manager.sh`, `tools/screen*.sh`, `tools/zipapp.sh`,
  `tools/miragem_cli.py`, `windows/roku_root.bat` e o pacote USB
  (`site/template.html` inclui `ferramentas/tvtransport.py` junto com `tvsh` e
  `tvcmd.py`) passaram a usar a mesma camada de transporte.

## Fallback legado (2222/2323)

Os protocolos antigos **não foram removidos**: o exploit `gx_bind`/`rootagent`
continua subindo o `bindsh` PTY na **2222** e o agente de comandos `ra6` pode
ser aberto na **2323**. Eles são usados para o primeiro acesso root (antes do
SSH existir) e como fallback se o Dropbear não estiver de pé. `tools/tvcmd.py`,
`tools/tvput.py`, `tools/tvget.py`, `tools/tvsh`, scripts e `miragemd`
continuam compatíveis; `ROKU_TRANSPORT=raw` força esse caminho.

**Segurança:** 2222 e 2323 não têm autenticação (qualquer um na LAN pode usar
enquanto estão abertos). O SSH 22 aceita **chave pública** ou **senha root**
(default `miragem`, fraca — troque com `tools/ssh_setup.sh --password` ou
`start.sh --set-password`; o hash SHA-512 fica em `/nvram/miragem/ssh/shadow`,
nunca a senha em texto). Use rede confiável; prefira chave pública e desligue
tudo quando terminar: legado pelo gerenciador (`/api/tvsh/stop`) e SSH com
`sh /nvram/miragem/ssh/start.sh stop`.
Rede confiável, sem expor as portas à internet. O gerenciador (8090) ainda
reflete/controla o shell legado 2222; o SSH sobe independente por
`install_manager.sh`/bootstrap.

## Desligar / limpar

```sh
# na TV, como root (via SSH ou legado):
sh /nvram/miragem/ssh/start.sh stop       # para o Dropbear
# remover a instalação SSH persistida (opcional; inclui chaves/hash e não toca em apps/srpatch):
rm -rf /nvram/miragem/ssh /tmp/miragem/ssh
# para o legado 2222/2323 use o botão no gerenciador ou mate bindsh/ra6
```

O SSH não grava flash/MTD, não altera U-Boot, não mexe em `/plugins` nem nos
dados de apps/pendrive; só ocupa `/nvram/miragem/ssh` (~650 KB) e `/tmp`.

## Limitações e o que ainda depende do PC

- **Chain inicial de root**: no **fluxo Ginga**, o SSH remove a dependência do
  PC para shell, comandos e transferência de arquivos *depois* do root, mas o
  foothold/root em si ainda depende do PC na mesma rede: o instalador (página
  Ginga/Chromium) fala com o servidor do PC (47127/47140/47190/47192/47193) e o
  `gx_bind` tem o IP do PC embutido para baixar o agente root. Tirar o PC dessa
  etapa exige reescrever o loader/`gx_bind` para baixar os payloads por HTTPS
  (ex.: GitHub Releases/raw) sem callback TCP ao PC; é um trabalho separado.
  No **fluxo ParseJSON UAF** (`miragem-roku.zip` no slot `dev`, dev
  mode/sideload pelo portal 80 + **Miragem Studio** em PC/Android), o app
  executa a descoberta dinâmica e o root na própria TV, sem servidores PC
  471xx no instante do root; o Studio só instala o ZIP pelo portal Digest
  (senha definida pelo usuário, sem default) e acompanha o manager. Em ambos
  os fluxos o SSH/SCP/SFTP (porta 22) é instalado no pós-root e persiste
  binários/chaves em `/nvram/miragem/ssh`.
- **Root pós-reboot**: no fluxo padrão continua por sessão; o `/nvram/miragem/ssh` só evita
  reenviar binários/chaves, mas o Dropbear só sobe de novo após reaplicar o
  root/exploit (aí `install_manager.sh`/bootstrap restauram e iniciam). Com o
  root persistente V2 opcional na H536X 15.0.4.5537 (**Miragem v1.1.0 /
  Studio 1.1.0 — em preparação**), o `after_root.sh` já restaura e sobe o
  Dropbear automaticamente no boot — veja [`PERSISTENCE.md`](PERSISTENCE.md).
- **SFTP**: subset v3 (sem extensões OpenSSH, sem `statvfs`/`copy-data`);
  `sftp` básico (ls/get/put/mkdir/rm/rename/chmod) funciona. `scp` moderno e
  `scp -O` testados; `scp -O` com espaços no caminho é reconstruído no lado
  servidor.
- **Senha**: autenticação por senha root usa o shadow próprio
  (`/nvram/miragem/ssh/shadow`, hash `$6$`) via patch do Dropbear — sem PAM e
  sem alterar `/etc/passwd`/`/etc/shadow` da Roku. A senha default `miragem` é
  pública/fraca: troque-a. Sem forwarding/agent/X11.
- **Windows**: o `miragem_cli.py`/`Miragem.bat` usam `ssh`/`scp` do OpenSSH
  (Windows 10+ em `C:\Windows\System32\OpenSSH` ou Git/OpenSSH no PATH) e
  `ROKU_SSH_KEY`/`%USERPROFILE%\.ssh`. No prompt do Windows dá para usar
  `ssh root@TV`/`scp`/`sftp` digitando a senha root (default `miragem`); para
  trocar a senha pelo Windows use `ssh root@TV "sh /nvram/miragem/ssh/start.sh --set-password 'nova'"`.
  Os scripts bash (`tools/ssh_setup.sh` etc.) precisam de Linux/WSL/Git Bash
  com `bash`, `python3` e `openssl` (ou `perl`).
- **Gerenciador**: a UI/API do `miragemd` fiel ao fluxo antigo mostra/controla
  o shell legado 2222 e o agente 2323; o Dropbear na 22 é independente e deve
  ser consultado com `ssh`/`tvcmd.py`/`miragem_cli.py status`.
