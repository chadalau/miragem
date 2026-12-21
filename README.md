<p align="center">
  <img src="assets/logo.png" alt="miragem" width="320">
</p>

<p align="center">
  <strong>Instalador e gerenciador homebrew para TVs Roku — Ginga + ParseJSON UAF · app portátil PC/Android</strong><br>
  <em>Verificado no H536X / Philco PTV24G5YR2CP · kernel 4.9.118 · descoberta dinâmica sem Ginga</em>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-6a556f.svg"></a>
  <img alt="Version: 1.0.1" src="https://img.shields.io/badge/version-1.0.1-2f7d5b.svg">
  <img alt="Target: Roku 15.0.4 (Ginga / dev ParseJSON)" src="https://img.shields.io/badge/target-Roku%2015.0.4%20%2B%20Ginga%2FParseJSON-a3505f.svg">
  <img alt="App: PC + Android" src="https://img.shields.io/badge/app-PC%20%2B%20Android-8a6a2f.svg">
</p>

Miragem é um **instalador/gerenciador homebrew** para **TVs Roku** com **dois
métodos** que convergem para o mesmo estado (root + superroot + manager 8090 +
SSH 22 + shell 2222):

- **ParseJSON UAF** (novo): funciona **sem Ginga**, via app dev sideloaded
  (`apps/miragem-roku`), com **descoberta dinâmica em runtime** dos endereços do
  `libBrightScript`/libc (`brightscript_targets.json` virou opcional/fallback);
- **Ginga** (existente, preservado 100%): para TVs com Ginga/ISDB-Tb, pacote
  USB/interativo + servidores no PC (`app/installer.html`, `tools/start_servers.sh`).

Inclui o **Miragem Studio** (`studio/`): app portátil com o **mesmo codebase**
para **PC (Electron)** e **celular (Capacitor/Android)** — instala o Miragem,
descobre a TV, coleta kernel/MTD **somente leitura** via uid 501, roda o
**autoport** de offsets, exporta/envia o alvo pro GitHub (issue/PR via API,
sem firmware/dumps) e fala **PT-BR / EN / ES**. O kernel pode ser obtido **só
com uid 501** (H536X: `Firmware` → AImage → uImage gzip, ~4,36 MB/7,2 s) e os
offsets são derivados automaticamente (H536X validado; `update.roku.tcl.roku`
da **Semp S42R** analisado offline, ainda não validado em TV).

Verificado no **H536X / Philco PTV24G5YR2CP** (kernel **Linux 4.9.118 ARMv7**,
MStar **mt5867**, Roku OS **15.0.4.5537**); outros modelos/builds entram pelo
autoport/port de `kernels.json` (`docs/PORTING.md`, `docs/KERNELS.md`). O site
gera o pacote USB no navegador e o Vercel publica site/apps/API.

**Downloads — release [v1.0.1](https://github.com/teogabrielofc/miragem/releases/tag/v1.0.1):**
[`miragem-roku.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.0.1/miragem-roku.zip)
(app Roku 1.2.0, ParseJSON/dev sideload) ·
[`Miragem-Studio-1.0.1-win-x64.exe`](https://github.com/teogabrielofc/miragem/releases/download/v1.0.1/Miragem-Studio-1.0.1-win-x64.exe)
(instalador Windows) ·
[`Miragem-Studio-1.0.1-win-x64-portable.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.0.1/Miragem-Studio-1.0.1-win-x64-portable.zip)
(portátil) · APK/builds Linux/macOS nos workflows do GitHub Actions.

Pesquisa feita **no próprio aparelho**. Não é um produto, não tem garantia, e
não redistribui firmware nem código proprietário da Roku.

## Dois métodos de instalação (Ginga + ParseJSON UAF) — 2026-12-20

O Miragem agora oferece **dois métodos** que convergem para o mesmo estado
(root + superroot + manager 8090 + SSH 22 + shell 2222), e o **fluxo Ginga
existente foi preservado 100%** (não alteramos `exploit/gx_bind.c`,
`tools/auto_root.py`, `tools/start_servers.sh` nem `app/installer.html`):

| Método | Como | Requisitos |
|---|---|---|
| **Ginga (existente)** | app Ginga/DTV Play (Antena TV) ou `/installer` + PC com `tools/start_servers.sh`/`auto_root.py`/`gx_bind.rld` | Ginga/ISDB-Tb + PC na LAN; **sem dev mode** |
| **ParseJSON UAF (novo)** | app Roku unificado `apps/miragem-roku` no slot dev (dev mode/sideload) | dev mode/portal 80; descoberta dinâmica em runtime (tabela `brightscript_targets.json` opcional/fallback); **sem Ginga** e sem depender dos servidores 471xx no instante do root |

O app **`apps/miragem-roku`** é agora **instalador + manager**: ao abrir
verifica `http://127.0.0.1:8090/api/status`; se já há root → manager; se não →
tela de métodos (ParseJSON UAF direto ou guia Ginga com polling de root).
O ParseJSON UAF roda `ParseJSON` + fake `roByteArray` + GOT `strtod→system`
(uid 501), confere o kernel/build real via shell contra `kernels.json` e, se o
kernel for desconhecido, **não roda GhostLock** — sobe o shell uid 501
(`u501sh` porta 2223) para `tools/fallback_kernel.py` coletar kernel/MTD/
símbolos e gerar um rascunho de alvo (`docs/PORTING.md`). Build/instalação do
app: `python3 tools/build_parsejson_app.py` e
`python3 ../brightscript-re/tvtest/install_dev_app.py apps/miragem-roku/dist/miragem-roku.zip`.
Detalhes: [`apps/miragem-roku/README.md`](apps/miragem-roku/README.md) e
`brightscript-re/MIRAGEM-PORT-CONT.md`.

**Descoberta dinâmica completa (2026-12-21):** o app descobre em runtime as
classes `roString`/`roByteArray`, a base ELF do `libBrightScript`, a GOT de
`strtod`, a base da libc e `system` (`discovery_class.json` + split-UAF
reutilizável `discovery_split.json` + fake `roByteArray`/parser ELF32/ARM/
`DT_GNU_HASH`), grava a GOT via `SetEntry`, executa `Val(cmd)` (uid501) e
restaura a GOT. Na TV H536X 15.0.4.5537 isso passou no **boot frio** (sem root
-> descoberta -> GhostLock -> manager) e no teste com `targets.json` vazio
(`target=runtime-dynamic` -> uid501/fallback 2223), com Home/exit limpos;
`brightscript_targets.json` virou opcional/fallback. Premissas/limitações
honestas (estrutura do parser/classes/fake, JSON sem NUL, janela ~16 MB,
`GNU_HASH`, GhostLock ainda específico de kernel): `brightscript-re/
MIRAGEM-PORT-CONT.md` §8 e [`docs/PORTING.md`](docs/PORTING.md) §0.

> ## ⚠️ Requer Roku OS 15.0.4? Ginga **ou** dev mode (ParseJSON); kernel precisa ser suportado
>
> **O Miragem funciona em TVs Roku com Ginga (fluxo original, Brasil) e em TVs
> sem Ginga via ParseJSON UAF + dev mode/sideload.** O ParseJSON UAF descobre a
> base do `libBrightScript`/classes/GOT/libc **em runtime** (sem depender de
> tabela fixa). O que muda de modelo para modelo é o **kernel**: o GhostLock
> escreve em memória do kernel e um offset errado pode dar panic. O autoport
> (`tools/fallback_kernel.py`, via shell uid 501 **somente leitura**) deriva
> símbolos/offsets/superroot e gera o alvo; hoje os offsets publicados são do
> **H536X / PTV24G5YR2CP (15.0.4.5537, Linux 4.9.118)**, e o
> `update.roku.tcl.roku` da **Semp S42R** já tem kernel/offsets derivados
> estaticamente (ainda não validados em TV). Detalhes:
> **[`docs/PORTING.md`](docs/PORTING.md)**, [`kernels.json`](kernels.json) e
> [`docs/KERNELS.md`](docs/KERNELS.md). O port/uso do GhostLock exige **root +
> superroot** (offsets do GhostLock **e** bloco de flags do grsecurity):
> **superroot é obrigatório** para o Miragem e para o bootstrap multi-app/NDK —
> o gerenciador bloqueia alvos sem `superroot` (`docs/SUPERROOT.md` §1.1).
>
> **EN:** works on Roku TVs with Ginga (OS 15.0.4) and, without Ginga, via the
> ParseJSON UAF + dev-mode sideload with runtime address discovery. Only the
> kernel offsets are model/build-specific; use the uid-501 autoport and validate
> root + the mandatory grsecurity/superroot block (`docs/PORTING.md`).
>
> **ES (breve):** funciona en TVs Roku con Ginga (OS 15.0.4) y, sin Ginga, con
> ParseJSON UAF + dev mode y descubrimiento dinámico; los offsets de kernel son
> por build (autoport por uid 501; `docs/PORTING.md`).

## Índice

- [Compatibilidade](#compatibilidade)
- [Por que só no Brasil?](#por-que-só-no-brasil)
- [Status](#status-2026-11-15)
- [Versão, downgrade e backup](#versão-downgrade-e-backup)
- [Como funciona](#como-funciona-resumo)
- [Estrutura](#estrutura)
- [Guia rápido](#guia-rápido-do-zero-ao-root)
- [Início rápido](#início-rápido)
- [HTTPS, domínio e o instalador USB](#https-domínio-e-o-instalador-usb)
- [Tela no PC (mirror)](#tela-no-pc-mirror)
- [Apps e jogos NDK](#apps-e-jogos-ndk)
- [Portar para outro kernel](#portar-para-outro-kernel)
- [Aviso](#aviso)
- [Licença](#licença)

## Compatibilidade

| Item | Estado |
|---|---|
| Modelo | Qualquer **TV Roku com Ginga** (OS 15.0.4) **ou** com dev mode/portal (ParseJSON UAF, inclusive sem Ginga) — verificado no **H536X / Philco PTV24G5YR2CP** |
| Roku OS | **15.0.4** (build verificado: `15.0.4.5537`, `G1G.04E05537A`); build diferente pode precisar de port/validação |
| Kernel | **Linux 4.9.118 ARMv7**, sem KASLR (no H536X); autoport via uid 501 deriva símbolos/offsets/superroot (Semp S42R derivado estaticamente, não validado em TV) |
| Região | **Brasil (Ginga/ISDB-Tb)** ou **fora do Brasil** via ParseJSON UAF + dev mode/sideload |
| Root / ParseJSON | ✅ **ParseJSON UAF com descoberta dinâmica em runtime** (sem Ginga); ✅ H536X validado em boot frio |
| Root / Ginga | ✅ fluxo original preservado 100% (Brasil, Ginga + PC na LAN) |
| Superroot (grsec off) | ✅ **obrigatório** para o Miragem/apps NDK — aplicado automaticamente no startup (por boot) |
| Kernel só com uid 501 | ✅ confirmado no H536X (`Firmware` → AImage/uImage gzip em ~4,36 MB/7,2 s) |
| App portátil | ✅ **Miragem Studio** PC (Electron) + Android (Capacitor), PT-BR/EN/ES (`studio/`) |
| Outros modelos/builds | 🧩 autoport (`tools/fallback_kernel.py`) gera alvo/offsets; GhostLock/validação na TV ainda é manual — `docs/PORTING.md` |
| Loja/Apps (fonte padrão de apps) | ✅ **Loja/Apps** substitui Tweaks — catálogo em repositórios (`index.json`, como os tweaks); app inicial: **Miragem NDK** (instalação manual via Loja/apps.sh — não instala sozinho no boot; YouTube: usar o **Playlet** já instalado, 693751) |
| Roku OS 16.0 | ❌ remove a cadeia de certificados usada no MITM (Ginga); ParseJSON/descoberta dinâmica não foram validados no 16.0 |
| Instalação sem PC | 🧪 em pesquisa — Ginga ainda abre TCP para o host; ParseJSON já é self-contained após sideload |

## Por que só no Brasil?

**Não é mais só no Brasil.** O entrypoint original é o app interativo HTML5
**Ginga/DTV Play** da TV digital **ISDB-Tb** brasileira (a TV guarda apps de
pendrive em `/ginga/installed/<id>/` e os carrega pela entrada **Antena TV**,
onde roda o Chromium 104 como `uid=500`). Fora do Brasil, Rokus normalmente não
expõem Ginga — mas o **ParseJSON UAF** roda em qualquer app BrightScript
sideloadado (dev mode/portal) e **descobre em runtime** a base do
`libBrightScript`, classes (`roString`/`roByteArray`), GOT `strtod` e `system`
da libc, sem tabela fixa. O kernel continua específico por build, agora com
**autoport via uid 501** (`docs/PORTING.md`).

## Status (2026-12-21)

| Item | Estado |
|---|---|
| Root (`uid=0`) na TV | **Funciona** — ParseJSON UAF (descoberta dinâmica) e Ginga/GhostLock; kernel 4.9.118 |
| ParseJSON UAF sem Ginga | **Funciona** — app dev `Miragem 1.0.2` no H536X; boot frio sem root → dinâmico → root/superroot/manager/SSH; Home/exit sem crash |
| App portátil (PC + Android) | **Miragem Studio** em `studio/` (Electron + Capacitor, mesmo codebase, PT-BR/EN/ES; PC compilado; APK via GitHub Actions) |
| Kernel só com uid 501 / autoport | **Funciona** — H536X `Firmware` 4,36 MB/7,2 s, match exato 18 offsets + superroot; Semp S42R derivado estaticamente (não validado em TV) |
| Superroot (grsec off) | **Obrigatório, funciona por boot, com gate por alvo** — `/proc` completo, `mount`, `dmesg`, `chmod +s`, `mknod`; aplicado automaticamente no startup do Miragem; bloqueia se o kernel não tem offsets ou o build/kernel não confere (`docs/SUPERROOT.md` §1.1) |
| Loja/Apps (fonte padrão de apps) | **Loja/Apps** substitui os Tweaks — catálogo em repositórios (`index.json`); **Miragem NDK** é instalado manualmente pela Loja/`apps.sh` (o bootstrap não instala sozinho); YouTube sem app próprio (usar **Playlet** já instalado, `693751`) — dependem de root + superroot |
| DLNA no USB Media Player | **Por sessão** — bind do manifesto (`usbonly=0`) + cold start seletivo (`docs/RMP-DLNA.md`) |
| App custom (ZIP) | **Por sessão** — ZIP/FUSE em slot lançável, manifest original (token), cache invalidado e kill seletivo (`tools/zipapp.sh`; `docs/SUPERROOT.md`) |
| Tela no PC (mirror) | **Funciona por sessão** — fb1 por tiles em TCP 2331, janela ou gravação MP4 no PC (`tools/screen.sh`, `--record`; sem áudio; vídeo `fb0` não aparece) |
| Shell root | **Funciona** — SSH/SCP/SFTP (Dropbear estático na porta 22, chave pública **ou senha root default `miragem`**; `tools/tvsh`/`tvcmd`/`tvput`/`tvget`) + shell legado 2222/2323 como fallback (`docs/SSH.md`) |
| Instalador USB (app Ginga) | **Funciona** com o PC na mesma rede rodando os servidores |
| Gerenciador (8090) | **Funciona** — status, shell legado 2222 on/off, plugins, dev mode, app custom (ZIP) e DLNA |
| Site gerador de pacote | **Funciona** — zip montado 100% no navegador, PT/EN/ES |
| Site + instalador por HTTPS | **Funciona** — landing, `/installer`, `/manager`, `/api/*` no Vercel |
| Catálogo de kernels | **Funciona** — `/api/targets`, escolha de alvo no instalador |
| Root persistente após reboot | **Não resolvido** — ver `docs/RE.md` |
| Instalação sem PC | **Em pesquisa** — o loader nativo ainda abre TCP para o host |
| Roku OS 16.0 | **Bloqueia a cadeia** — remove a cadeia de certificados usada no MITM |

## Versão, downgrade e backup

- **Alvo**: **Roku OS 15.0.4.5537** (build `G1G.04E05537A`), kernel **Linux
  4.9.118 ARMv7**, no **H536X / PTV24G5YR2CP**. É o build verificado com
  offsets em [`kernels.json`](kernels.json); outros kernels entram como novas
  entradas (veja `docs/KERNELS.md` e `docs/PORTING.md`).
- **Downgrade**: o update oficial fica em <https://tvupdate.roku.com/>. Se ele
  ainda oferecer a imagem **15.0.4** para o seu modelo/serial, instale essa
  imagem. Existe a chance de a 15.0.4 continuar sendo servida mesmo com a 16.0
  já existente, mas **não é garantido** e depende da Roku.
- **Riscos**: um downgrade pode falhar, ser recusado pelo aparelho ou deixar a
  TV num estado inconsistente. Faça por sua conta e risco, só na **sua** TV.
  O **16.0** remove a cadeia de certificados usada no MITM (eMudhra) e pode
  quebrar o foothold de vez.
- **Backup (pedido)**: se você conseguir o `update.roku` da 15.0.4, espelhe o
  arquivo em um item público do **archive.org** (respeitando os termos da Roku;
  este repositório não hospeda nem linka o binário) e abra uma issue aqui
  dizendo que ele está espelhado. Isso deixa um backup caso a Roku remova a
  imagem.

## Como funciona (resumo)

1. **Pacote USB** — `site/` gera um zip com dois apps interativos
   (`ginga/installed/<id>/`) e ferramentas de PC (`ferramentas/`). Extraia na
   raiz do pendrive.
2. **Foothold uid=500** — a TV carrega o app Ginga (ou abre `/installer` no
   navegador); o instalador roda o estágio V8 (**CVE-2023-3079**) contra o
   Chromium 104 do RokuBrowser (sem seccomp). A página checa em **etapas**:
   Chrome (esperado 104) antes de instalar; depois do payload V8, o kernel —
   se o host não confirmar, ela abre a **lista de modelos/kernels** de
   `kernels.json` para escolher o alvo (ou "tentar mesmo assim").
3. **Root** — o agente uid=500 baixa `gx_bind.rld` do PC e executa o
   **GhostLock (CVE-2026-43499)** num processo filho: `task->cred = init_cred`,
   `task->fs = init_fs` (escape do chroot) e `bindsh 2222` (fallback legado).
   Em seguida o `install_manager.sh`/bootstrap sobe o **Dropbear SSH (porta 22)**
   com chave pública (opcional) **e senha root default `miragem`**, SCP e SFTP
   (`docs/SSH.md`). Troque a senha com `tools/ssh_setup.sh --password` ou
   `sh /nvram/miragem/ssh/start.sh --set-password`.
4. **Gerenciador** — `miragemd` serve a UI em `127.0.0.1:8090` e a API JSON que o
   app usa para status, ligar/desligar o shell, listar plugins e gravar as flags
   de desenvolvedor no LinkDB.

## Estrutura

```
app/       manager.html (gerenciador) · installer.html (instalador)
site/      landing.html (site) · index.html (gerador USB) · template.html
api/       targets.js (catálogo) · payload.js (binários por alvo) · manager.js
lib/       data.js (kernels.json + scans de payload/)
payload/   <target-id>/ com binários publicados (opcional; veja o README)
assets/    logo.png · banner.png (wordmark do Miragem)
tools/     tvsh · tvcmd/tvget/tvput · tvtransport.py (SSH/SCP + fallback) · ssh_setup.sh
           ssh/ (Dropbear ARM + sftp-server/scp/source/patch/licença/build)
           auto_root · srvrld_multi · start_servers
           build.mjs (site) · dev_server.mjs · check_site.mjs · test_installer.mjs
           install_manager.sh (miragemd + srpatch + helpers na TV, persiste em /nvram)
           zipapp.sh (app custom ZIP: push/apply/status/restore · dlna)
           zipapp_apply.sh · dlna_apply.sh (helpers que rodam na TV)
           zipapp_sample/ (app BrightScript de exemplo: beacon + prova)
           mqfd.c (mqueue do ZipMountServer) · ecp.c (HTTP/ECP minimo)
           ecp_relay.py (relay do ECP no PC; a TV recusa loopback)
           rmp_dlna.sh (DLNA no 2213 por sessão: bind do manifesto + cold start)
           screen.sh (espelha a tela no PC) · tvscreen.py (janela/shot)
           fbserve.c (fb1 -> TCP, tiles 64x64) · fbserve.arm (binário ARM)
           miragemd.c (servidor local) · miragemd.arm (binário ARM)
exploit/   gx.c · gx_bind.c · rootagent.c · rootboot.c · mtdtool.c · pack.py
           srpatch.c (superroot: desliga as travas do grsecurity, por boot)
foothold/  página Ginga, addons mitmproxy, base do exploit V8, README
windows/   roku_root.bat (lançador Windows: mitmweb + servidores + tvsh)
vercel.json  build + output + rotas + headers do projeto na Vercel
apps/      miragem-roku (app unificado instalador ParseJSON/Ginga + manager) ·
           apps NDK/jogos: doom-ndk · roku-sdl2 · xash3d (Half-Life) ·
           quake · fruitninja (fontes/patch/README/dist/evidence de cada um)
studio/    Miragem Studio — app portatil PC (Electron) + Android (Capacitor) mesmo
           codebase (www/core, i18n PT-BR/EN/ES, portal/digest, u501, kernels,
           GitHub PR); build PC local, APK via .github/workflows/studio-android.yml
docs/      QUICKSTART.md · INSTALL.md · SITE.md · SSH.md · RE.md · PORTING.md
           KERNELS.md · SUPERROOT.md · STUDIO.md · RMP-DLNA.md · SCREEN.md · LEGAL.md
kernels.json  tabela de kernels/offsets suportados (GhostLock + superroot)
brightscript_targets.json  layout do ParseJSON UAF por build (fallback opcional;
           descoberta dinamica em runtime e o caminho principal)
exploit/parsejson/  fontes do port ParseJSON (gx_bind local, rootagent_clean, srpatch,
           sroot_tool, u501sh) + tools/build_parsejson_app.py
tools/fallback_kernel.py + tools/test_fallback_kernel.py  autoport uid501/update.roku
           (uImage/ELF/AImage/TAR/squashfs, kallsyms, Capstone Thumb-2, ctl_table)
CONTRIBUTING.md  regras para PR (kernel, payload, docs)
```

## Guia rápido (do zero ao root)


Se é a primeira vez, siga **[`docs/QUICKSTART.md`](docs/QUICKSTART.md)**: ele
mostra **quem puxa o quê** (o `gx_bind.rld` é buscado pelo agente da TV no PC,
porta 47190), o que compilar/rodar no PC, o que digitar na TV e os problemas
comuns. O resumo abaixo é para quem já conhece o fluxo.

## Início rápido

Pré-requisitos: TV no **15.0.4.5537** (não atualize para 16.0; veja
[Versão, downgrade e backup](#versão-downgrade-e-backup)), PC Linux na mesma
rede com Python 3, pendrive FAT32. Endereços usados nos exemplos:
host Linux `192.168.1.2`, TV `192.168.1.100`, Windows `192.168.1.3`.
Ajuste os placeholders para a sua rede.

```sh
# 0. preview do site (landing + instalador + API) sem Vercel
node tools/dev_server.mjs 3000     # http://localhost:3000

# 1. toolchain ARM (musl) e artefatos (PC = IP do PC na LAN)
TC=/caminho/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf
PC=192.168.1.2
$TC-gcc -O2 -static -no-pie -DHOST_IP="\"$PC\"" -DHOST_PORT=47140 \
  -Wl,-Ttext-segment=0x20000000 -o agent8 exploit/rootagent.c
cp agent8 rootagent7
$TC-gcc -O2 -static -no-pie -DHOST_IP="\"$PC\"" \
  -Wl,-Ttext-segment=0x10000 -o gx_bind exploit/gx_bind.c
$TC-gcc -O2 -static -no-pie -o miragemd tools/miragemd.c
python3 exploit/pack.py agent8 agent8.rld
python3 exploit/pack.py gx_bind gx_bind.rld

# alternativa: use o gx_bind publicado (com placeholder de IP) direto do site:
#   curl -fLO "https://<dominio>/api/payload?target=h536x-15.0.4.5537&file=gx_bind.rld&ip=$PC"

# 2. servidores no PC (agente uid=500, exploit, agente root, miragemd)
#    o IP do PC (ROKU_PC_IP) vai embutido no gx_bind; sem ele, o script
#    detecta pela rota até a TV
ROKU_TARGET=h536x-15.0.4.5537 ROKU_PC_IP=192.168.1.2 \
  ROKU_HOST=192.168.1.100 bash tools/start_servers.sh

# 3. shell root, quando o instalador terminar
ROKU_HOST=192.168.1.100 ./tools/tvsh      # SSH/PTY (porta 22); exit/Ctrl-D sai (Ctrl-] no fallback 2222)
ssh root@192.168.1.100 'id; uname -a'    # SSH direto (chave pública ou senha root default: miragem)
scp arquivo.bin root@192.168.1.100:/tmp/ # SCP/SFTP
```

> O `auto_root.py` (usado pelo instalador) roda o `install_manager.sh` logo
> após o root: `miragemd`, helpers, UI, `fbserve`, `target.env`,
> `kernels.json` e o **Dropbear SSH/SCP/SFTP na porta 22** entram sozinhos
> (`/nvram/miragem/ssh` persiste binários/chaves; `docs/SSH.md`). No startup o
> Miragem habilita **root e
> superroot automaticamente** (apply/lock rápido no gerenciador, fallback
> `apply/races`, usando o alvo de `kernels.json`; `srpatch` persistido em
> `/nvram/miragem/srpatch`). É idempotente e reaplicado a cada boot — o estado
> do grsec não persiste entre reboots; se o alvo não tiver superroot (ou
> build/kernel/`grsec_lock` não conferir), o gerenciador devolve
> `ok:false`/`blocked` e bloqueia. O bootstrap multi-app/NDK também é
> automático no startup e depende do superroot.

No gerador USB (`site/index.html` ou `/gerador`), informe também o **IP do PC**:
ele é gravado dentro do instalador do pacote, então a TV **não pede teclado**
na hora de instalar. Pacotes antigos (sem o IP gravado) precisam ser gerados
de novo.

No Windows: edite os placeholders de `windows/roku_root.bat` (usuário/IP do
Linux, IP da TV, IP do Windows) e dê duplo clique. No navegador, abra
`site/index.html` (ou o site publicado), envie o `MANIFEST` da TV e baixe
`miragem-usb.zip`.

Passo a passo completo: **`docs/QUICKSTART.md`** (quem puxa o quê, portas e
problemas comuns) e **`docs/INSTALL.md`**. Gerador e deploy:
**`docs/SITE.md`**. Superroot: **`docs/SUPERROOT.md`**. Achados de engenharia reversa e limites:
**`docs/RE.md`**. SSH/SCP/SFTP: **`docs/SSH.md`**. Portar para outro kernel:
**`docs/PORTING.md`** e **`docs/KERNELS.md`**.

## Apps e jogos NDK

Além do Doom (`apps/doom-ndk`), o repositório versiona os ports de jogos e a
base SDL2 para a Roku TV H536X (Roku OS 15.0.4, ARMv7 soft-float):

| App (`apps/`) | O que é | Dados / observações |
|---|---|---|
| `roku-sdl2` | Base reutilizável SDL2 2.32.11 + GLES2 (libmali) + áudio ALSA + controle remoto pelo celular (`/pad`, `/slice` na porta 8123), com patch reproduzível (`patches/sdl2-roku.patch`) | `build.sh`, headers/libs, `libDfb`, helper DirectFB, demo e evidências. Requer a toolchain/glibc da TV descritas no README. |
| `xash3d` | **Half-Life** via Xash3D FWGS + HLSDK-portable + SDL2 Roku, app NDK | **Os dados do Half-Life NÃO estão no repo nem no ZIP.** O app exige a cópia própria do usuário no pendrive em `/media/RW/ext1:/hl/valve`; o pacote leva só engine, launcher, libs do HLSDK, `extras.pk3`, SDL2/DirectFB, ícones e `LICENSE-hlsdk.txt`. Fontes/build/commits em `apps/xash3d/README.md` e `build/`. Sem DRM/Steam bypass. |
| `quake` | **Quake 1 Shareware v1.06** (TyrQuake 0.71 + presenter GLES2) em NDK | Inclui o shareware legal Episódio 1 (`data/id1/pak0.pak`) e licenças id/GPLv2/zlib; patch em `data/tyrquake-roku.patch`, build em `build_arm.sh`/`tools/`; limitado a 640x480 4:3, saves de sessão. |
| `fruitninja` | **Fruit Ninja** (port Bada v1.6.1 + SDL2 Roku GLES2) em NDK | **Não inclui `FruitNinjaBada/Data` v1.6.1.** Exige a cópia própria dos dados no pendrive em `/media/RW/ext1:/fruitninja/Data`; fontes do port em `source/` (`fruitninja-roku.patch`, `tools/roku/`). |

**Requisitos e riscos (comuns aos apps NDK):** TV H536X com Roku OS 15.0.4,
root + superroot ativos na sessão e instalação via gerenciador/Loja ou
`tools/apps.sh install <id>` (slot oculto seguro ou app que você não usa;
reversível com `remove`). O retag/overlay, o root e os saves em `/tmp/miragem`
são de sessão e não persistem reboot; nada de flash/MTD/reboot. Cada app traz
README, limitações e evidências (`evidence/`) próprios. Os pacotes também são
publicados no catálogo `miragem-apps` (`index.json`); o validador local é
`python3 tools/validate_repo.py` no repo `miragem-apps`.

## App custom (ZIP) e DLNA

Com root + superroot, o gerenciador roda **seu BrightScript** num slot
ZIP/FUSE já lançável (ex.: USB Media Player **2213**) e liga o **DLNA** desse
app, por sessão, sem flash/reboot e sem tocar no pacote assinado:

```sh
# PC: prepara e envia o ZIP (manifest original preservado)
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh push 2213 tools/zipapp_sample \
  --beacon "http://192.168.1.2:8901/zipapp/beacon?slot=2213"
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh apply 2213
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh restore 2213

ROKU_HOST=192.168.1.100 bash tools/zipapp.sh dlna apply
```

O `apply` monta o ZIP pelo `ZipMountServer`, faz `mount --bind` sobre
`pkg:` do slot, apaga `mod_cache/<slot>.{mod,ccc}`, mata **só** o
`SdkLauncher` do app (cgroup `memory:/plugins/<pid>`) e relança pelo ECP. O
`restore` desmonta e devolve o cache original byte a byte. O gerenciador tem
os mesmos botões em *Ajustes → Superroot → Sessão (runtime)*
(`/api/zipapp`, `/api/zipapp/apply|restore/<slot>`, `/api/dlna`,
`/api/dlna/apply|restore`).

> **ECP e loopback:** no build 15.0.4.5537 o ECP recusa pedidos da própria TV
> (`403 ECP is not allowed from loopback address`). O helper tenta
> `127.0.0.1:8060` e, se falhar, usa o relay `tools/ecp_relay.py` (porta
> **8092**) no PC; `zipapp.sh push`/`relay-bg` e `install_manager.sh` sobem o
> relay e gravam `<ip-do-pc>:8092` em `/tmp/miragem/ecp_relay`.

Limites: só **ids já registrados no boot e lançáveis** (id novo em runtime dá
404), só pacotes **ZIP/FUSE**, precisa de root/superroot e o kill é **um**
`SdkLauncher` por vez. Reboot volta ao stock; detalhes em
**`docs/SUPERROOT.md`** §6.2 e **`docs/RMP-DLNA.md`**.

## Tela no PC (mirror)

Com root ativo, dá para ver a UI da TV no PC e tirar screenshot, no estilo do
scrcpy (sem áudio). A TV envia só os tiles que mudaram; parado não trafega.

No gerenciador: **Ajustes → Sessão (runtime) → Tela no PC** liga/desliga o
servidor na TV; no PC, rode só o viewer (`python3 tools/tvscreen.py --host IP`).

```sh
# janela ao vivo (Ctrl-C encerra)
ROKU_HOST=192.168.1.100 bash tools/screen.sh

# screenshot PNG
ROKU_HOST=192.168.1.100 bash tools/screen.sh shot tela.png

# encerrar o servidor na TV (se precisar)
ROKU_HOST=192.168.1.100 bash tools/screen.sh stop
```

Extras: `--control` mapeia o teclado do PC para ECP (setas, Enter, Backspace,
Esc=Home, volume) e `SCREEN_BPP=16` usa RGB565 (metade da banda). Detalhes,
protocolo, build do `fbserve.arm` e limites em **`docs/SCREEN.md`**.
Resumo dos limites: só a **UI (fb1)** aparece — o plano de vídeo (`fb0`, apps de
streaming/HDMI) fica preto; sem áudio.

## HTTPS, site e API

O site é publicado **a partir deste repositório** (Vercel: build
`node tools/build.mjs`, output `dist/`) e expõe:

| Rota | O que entrega |
|---|---|
| `/` | landing PT/EN/ES com compatibilidade, aviso e CTA |
| `/installer` | instalador completo **por HTTPS** (`?pick=1`, `?target=<id>`) |
| `/manager` | gerenciador (conversa com `127.0.0.1:8090` na TV) |
| `/gerador` | gerador do pacote USB, offline |
| `/api/targets` | catálogo de kernels + estado do payload (CORS `*`) |
| `/api/payload` | metadados do alvo / binário de `payload/<id>/` |
| `/api/manager` | `miragemd.arm`, `tvsh`, `tvcmd.py`, `tvtransport.py`… por HTTPS |

Merge na `main` → produção atualiza; PR → preview. Detalhes e deploy em
**`docs/SITE.md`**.

- **IP do PC**: o instalador pede o IPv4 do PC porque o `gx_bind.rld` é
  compilado com `HOST_IP` e conecta de volta nele (47190/47192) para buscar o
  agente root. O payload publicado em `payload/<id>/gx_bind.rld` usa o
  placeholder `255.255.255.255`; o site troca pelo IP
  (`/api/payload?...&ip=`) e o `start_servers.sh` faz o mesmo no PC. Sem IP
  certo o GhostLock roda e o root não sobe.
- **Limite atual**: o payload V8 vai embutido no instalador (nada de HTTP) e
  o estágio nativo (`gx_bind.rld`) ainda abre **TCP direto** para o PC. O que
  falta para instalar 100% remoto é o PC sair da jogada (o `gx_bind` buscar o
  agente root por HTTPS em vez de voltar na LAN).
- O endpoint de status do kernel (`GET http://HOST:PORT/status`,
  `?status=` no instalador) ainda não existe; sem ele o instalador abre a
  lista de alvos. Veja `docs/KERNELS.md`.

## Portar para outro kernel

O kernel é **específico de cada build**: `init_cred`, `tcp_wmem`, `runqueues` e
os offsets de `task_struct` mudam. O layout do **ParseJSON UAF**
(`libBrightScript`/libc) também muda por build do Roku OS, mas o app descobre
classes/base ELF/GOT/libc em runtime (`discovery_*.json`) e usa
`brightscript_targets.json` apenas como fallback opcional (ver §8 do
relatório); em kernel/build desconhecido o app usa o fallback uid 501
(`u501sh` 2223 + `tools/fallback_kernel.py`, que lê `/proc/kallsyms`,
`/etc/build-info`, `/dev/mtd*` somente-leitura etc. e gera
`kernels.draft.json`). Para portar o GhostLock/kernel:

1. Obtenha o `update.roku` da **sua** TV em <https://tvupdate.roku.com/>.
2. Siga o prompt de **`docs/PORTING.md`** (extrair kernel, achar offsets,
   portar o gatilho, validar leitura/root/escape **e o superroot**).
3. Abra um PR preenchendo `.github/PULL_REQUEST_TEMPLATE.md` e adicionando a
   entrada em [`kernels.json`](kernels.json), obrigatoriamente com o bloco
   `superroot` (base do grsec + flags + evidência). O schema está em
   `docs/KERNELS.md`.
4. Sem port, o instalador deve **recusar** o GhostLock em kernel desconhecido —
   não tente "forçar" offsets de outro build. Port sem superroot é inválido: o
   gerenciador bloqueia o alvo (`docs/SUPERROOT.md` §1.1).

## Aviso

- Use **somente na sua TV**. A cadeia usa MITM de hosts de terceiros e um
  exploit de kernel: pode violar termos de uso e leis se usada em aparelho de
  outra pessoa. Hoje o fluxo é **Brasil-only** (Ginga/ISDB-Tb).
- O **SSH (porta 22)** aceita chave pública do PC (usada sem prompt pelas
  ferramentas) ou **senha root** (default **`miragem`**, fraca — troque com
  `tools/ssh_setup.sh --password 'nova'` ou
  `sh /nvram/miragem/ssh/start.sh --set-password 'nova'`; só o hash SHA-512
  fica em `/nvram/miragem/ssh/shadow`). Rede confiável. As portas legadas
  **2222/2323** continuam **sem autenticação** enquanto `bindsh`/`ra6` rodam
  (necessárias ao root inicial e ao fallback): desligue quando não estiver
  usando (`docs/SSH.md`).
- Offsets de kernel são **exclusivos** do build 15.0.4.5537 (veja
  `kernels.json`). Outro build = panic/corrupção; use `docs/PORTING.md`.
- Nada de firmware, `.pkg`/`.jwt`, certificados, chaves, serial/MAC ou
  credenciais neste repositório.

## Licença

**MIT** — veja [`LICENSE`](LICENSE). Política de segurança:
[`SECURITY.md`](SECURITY.md). Termos e responsabilidade:
[`docs/LEGAL.md`](docs/LEGAL.md).
