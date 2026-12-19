# Changelog

Formato inspirado no [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
O projeto usa versionamento semântico; cada tag `vX.Y.Z` deste repositório
corresponde a um estado testado no H536X (Roku OS 15.0.4.5537).

## v0.5.0 — 2026-12-19

### Adicionado

- **SSH/SCP/SFTP na TV**: Dropbear 2026.95 estático (musl ARMv7) na porta **22**
  com autenticação por **chave pública** (opcional, sem prompt para as
  ferramentas) e **senha root** (senha default **`miragem`**, hash SHA-512
  `$6$` em `/nvram/miragem/ssh/shadow` via patch próprio do Dropbear — sem
  alterar `/etc/passwd`/`/etc/shadow` da Roku), host key Ed25519 gerada e
  persistida na TV, e servidores mínimos de **SFTP v3** (`scp` moderno/`sftp`)
  e **SCP legado** (`scp -O`). Binários, fontes, patch de build, licença e
  script reproduzível em `tools/ssh/`; detalhes em `docs/SSH.md`.
- **Troca de senha prática**: `tools/ssh_setup.sh --password 'nova'` (ou
  `ROKU_SSH_PASSWORD=...`), que persiste o novo hash em
  `/nvram/miragem/ssh/shadow` sem sobrescrever senha custom em reinstalações, e
  comando na TV `sh /nvram/miragem/ssh/start.sh --set-password 'nova'`
  (helper `cryptpw.arm`). Sem reiniciar o Dropbear para aplicar.
- Persistência em `/nvram/miragem/ssh` (binários/chaves/`start.sh`), restauração
  em `/tmp/miragem/ssh` e início automático via `tools/ssh_setup.sh` chamado
  por `install_manager.sh`, `miragem_bootstrap.sh` e `start_servers.sh`.
- `tools/tvtransport.py`: camada comum SSH/SCP com fallback automático para o
  protocolo legado 2222/2323. `tvcmd.py`, `tvput.py`, `tvget.py`, `tvsh`,
  `apps.sh`, `screen*.sh`, `zipapp.sh`, `miragem_cli.py` e o pacote USB passam a
  usá-la; uploads são atômicos (temporário + `mv`) e preservam modo do arquivo.
- `neofetch` POSIX (BusyBox ash, `tools/ssh/neofetch.sh`) no HOME do SSH
  (`/tmp/miragem/ssh/home/neofetch` / `neofetch.sh`) e no PATH da sessão
  (`bin/neofetch`), restaurado de `/nvram/miragem/ssh/neofetch` pelo `start.sh`.

### Mantido (compatibilidade)

- O exploit continua subindo `bindsh 2222` e o agente `ra6 2323` como fallback
  (e o `auto_root.py`/gerenciador seguem usando a 2222 legada; ver
  `docs/SSH.md` § Limitações). Nada de flash/MTD/U-Boot/reboot.
- Correções no fluxo de instalação: `install_manager.sh` não deixa o
  `miragemd` parado em loop de `set -e` e substitui executáveis em uso de forma
  atômica.

## v0.4.5 — 2026-11-20

### Corrigido

- **auto_root**: `port_up(port, host)` agora aceita o IP da TV. A v0.4.3
  chamava `port_up(2222, tv_ip)` mas a função ainda tinha só um argumento,
  gerando `TypeError` no watcher e impedindo a instalação automática de
  `target.env`/helpers após o root.
- Sem esse bug, o pós-root do instalador instala o gerenciador completo e o
  gate do superroot funciona de primeira.

## v0.4.4 — 2026-11-19

### Corrigido

- **Sem depender de `kernels.json` na TV/PC**: o instalador leva o catálogo
  embutido (`__TARGETS__`) e, depois do root, envia o alvo escolhido para
  `POST /api/superroot/target/<id>/<build>/<kernel>/<lock>/<0|1>`. O
  `miragemd` grava o `target.env` na hora, então o gate do superroot funciona
  mesmo se o `install_manager.sh`/`kernels.json` não estiverem disponíveis.
- O servidor continua validando o **build/kernel reais** da TV antes de
  aplicar; alvo errado continua bloqueado.
- Instalador/USB atualizados com o push do alvo após o root.

## v0.4.3 — 2026-11-19

### Corrigido

- **Pós-root confiável**: o `auto_root.py` agora checa a **2222 da TV**
  (`tv_ip:2222`, não `127.0.0.1`) e tem um watcher independente do agente que
  roda o `install_manager.sh` assim que o root sobe. Isso instala
  `target.env`/`kernels.json` e os helpers; antes o gerenciador abria sem
  `target.env` e dizia “kernel sem superroot”.
- O gate do superroot passa a funcionar já no primeiro install; o DLNA também
  (helpers presentes).

## v0.4.2 — 2026-11-19

### Corrigido

- **Gerador USB**: agora pede o **IP do PC** e grava
  `window.MIRAGEM_PC="..."` dentro do instalador do pacote antes de zipar.
  O campo é obrigatório (IPv4) junto com o MANIFEST.
- **Instalador**: usa o IP gravado, **esconde o campo** e mostra o aviso
  “IP já configurado no gerador”. Resolve o caso da TV sem teclado/entrada de
  texto no Ginga. Pacotes gerados antes desta versão continuam pedindo IP;
  gere de novo no site/gerador.
- Teste `test_installer.mjs` cobre IP gravado, campo escondido e aviso.

## v0.4.1 — 2026-11-19

### Adicionado

- **Gate de superroot por alvo**: `install_manager.sh` gera
  `/tmp/miragem/target.env` + `/tmp/miragem/kernels.json`; `GET /api/targets`
  serve o catálogo, `GET /api/superroot` expõe `target`, `supported`,
  `build_ok`, `kernel_ok`, `match` e `lock_addr`. O apply recusa kernel sem
  superroot, build/kernel fora do alvo, lock diferente do alvo e confere
  `chroot_findtask=0` no fim. A UI desabilita/avisa.
- **Instalação automática pós-root**: `auto_root.py` roda
  `install_manager.sh` quando a 2222 sobe — o instalador USB passa a deixar
  `miragemd` + helpers + UI + `fbserve` + `target.env` prontos, corrigindo o
  DLNA que falhava por helpers ausentes. O servidor 47193 passa a servir o
  `miragemd` atual.
- UI do pendrive atualizada: instalador **85.993 B** e gerenciador **76.003 B**
  (linha Tela no PC + gate do superroot).

### Notas

- DLNA segue por sessão (`usbonly=0` + bind) e é reaplicado pelo gerenciador.
- Tema completo continua bloqueado no 15.0.4 desvinculado (ver v0.4.0).

## v0.4.0 — 2026-11-17

### Adicionado

- **Tela no PC com controle**: `tvscreen.py --control` mapeia o teclado para
  ECP (setas, Enter, Backspace, Esc=Home, volume, play/stop, canais). A janela
  usa Tk; `--ecp URL` permite o relay `:8092` quando a rede bloqueia o 8060.
- **Modo 16 bpp**: `fbserve -16` / `SCREEN_BPP=16` converte BGRX→RGB565 na TV;
  os tiles caem pela metade (2 B/pixel). O viewer decodifica via PIL (`BGR;16`)
  com fallback puro Python; `--shot` continua PNG.
- **Gerenciador**: linha **Tela no PC** em *Ajustes → Sessão (runtime)* com
  status (porta/bpp) e botões Iniciar/Parar (`GET /api/screen`,
  `POST /api/screen/start|stop`); `install_manager.sh` instala o `fbserve` em
  `/tmp/miragem/fbserve`.
- `docs/SCREEN.md`: tabela de teclas, modo 16 bpp, uso pelo gerenciador,
  exemplos e troubleshooting.

### Notas

- **Temas**: a investigação no 15.0.4.5537 mostrou que o `SGThemeManager`
  limpa `SGThemeUrl`/`SGThemeName`/`SGThemeVersion` no boot e a UI de TV
  desvinculada não expõe papéis de parede/packs; o override em
  `/nvram/BrandTheme` não foi honrado (removido no boot). Tema completo segue
  dependente de conta/loja ou de um MITM do catálogo.
- Ativação em um clique (superroot + ZIP + DLNA) segue como próximo update.

## v0.3.0 — 2026-11-16

### Adicionado

- **Tela no PC (mirror)**: `tools/fbserve.c`/`fbserve.arm` lê a UI (`/dev/fb1`)
  por `mmap`, respeita o double buffer (`yoffset`) e envia só os tiles 64×64
  alterados por TCP 2331 (protocolo `FBS2`, sem áudio). `tools/tvscreen.py`
  mostra no PC (ffplay ou Tk) e salva PNG (`--shot`); `tools/screen.sh` faz
  push/start/stop/shot. Limite: só a UI (fb1); vídeo (`fb0`) não aparece
  (`docs/SCREEN.md`).
- **App custom (ZIP)** por sessão: `tools/zipapp.sh` (`push`, `apply`,
  `status`, `restore`), helpers na TV (`zipapp_apply.sh`, `mqfd`, `ecp`) e
  `tools/zipapp_sample/`. Preserva o manifest/token do slot, monta o ZIP via
  ZipMountServer, invalida `mod_cache/<id>.*`, mata só o `SdkLauncher` do app
  e lança por ECP (relay `tools/ecp_relay.py` na 8092 quando o loopback dá 403).
- **DLNA no USB Media Player (2213)** por sessão: bind do manifest
  (`usbonly=0`) + cold start seletivo, `tools/rmp_dlna.sh` e endpoints no
  gerenciador (`/api/dlna`, `/api/dlna/apply|restore`).
- **Superroot no gerenciador**: botão em *Ajustes → Superroot → Sessão
  (runtime)* (`POST /api/superroot/apply/...`), `srpatch` persistido em
  `/nvram/miragem` e restaurado por `install_manager.sh`; suporte a
  `grsec_lock`/sysctl e a `lock_optional`/endereço do `kernels.json`.
- Gerenciador: endpoints `/api/zipapp` e `/api/zipapp/apply|restore/<slot>`;
  UI PT/EN/ES para ZIP, DLNA e superroot; verificação de `grsec_lock` por
  sysctl (evita falso negativo).
- Docs: `docs/SCREEN.md`, `docs/SUPERROOT.md`, `docs/RMP-DLNA.md`; README com
  status, estrutura e uso das ferramentas; `api/manager.js` publica
  `fbserve.arm`, `screen.sh`, `tvscreen.py` e os helpers.

### Corrigido

- Ordem do restore do superroot (gate antes de caps/lock).
- Superroot respeita `lock_optional` e o endereço do alvo no catálogo.
- `install_manager.sh` reinstala `miragemd`/UI a cada root e evita binário
  antigo servido pelo instalador (porta 47193).

## v0.2.0 — 2026-11-15

### Adicionado

- **Superroot** (`srpatch`): desliga as travas do grsecurity por boot
  (`chroot_findtask`, `grsec_lock`), com bloco `grsec` no `kernels.json`,
  documentação de portabilidade e `docs/PORTING.md`.
- Gerenciador: tela de superroot, botão de aplicar e persistência do
  `srpatch` em `/nvram/miragem`.

### Corrigido

- Ajustes de logo/banner e navegação do site/gerador.

## v0.1.0 — 2026-11-15

### Adicionado

- Publicação inicial: instalador USB (Ginga) + gerador de pacote no navegador,
  landing PT/EN/ES, rotas `/installer`, `/manager`, `/gerador`,
  `/kernels.json` e API de payload/catálogo no Vercel.
- Gerenciador local (`miragemd`, porta 8090) com status, `tvsh` on/off,
  plugins e modo desenvolvedor; shell root em TCP 2222 (`tools/tvsh`).
- Toolchain ARM, scripts de servidores no PC e documentação de instalação,
  portabilidade, kernels e aspectos legais.
