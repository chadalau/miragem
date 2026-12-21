# Miragem — canal Roku unificado (instalador + manager, BrightScript/SceneGraph)

Canal Roku nativo do **Miragem** (não é Ginga) que funciona como **instalador
e gerenciador no mesmo app**:

1. ao abrir, verifica se a TV **já tem root** (GET `http://127.0.0.1:8090/api/status`
   pela Task HTTP; `root:true` → manager);
2. **sem root** → abre o instalador com **dois métodos**:
   - **ParseJSON UAF (app dev, sem Ginga)** — executa o RCE `ParseJSON` UAF
     (`ParseJSON` + fake `roByteArray` + GOT `strtod→system`, uid 501), copia
     os binários do `pkg:` para `/tmp/appx`, confere o **kernel/build** via
     shell uid 501 contra `kernels.json`, roda `gx_bind_soft esc` (GhostLock),
     e o `rootagent_clean`/`after_root.sh` aplicam `srpatch`+`sroot_tool`
     (root + superroot), sobem `miragemd` (8090), Dropbear SSH (22) e
     `bindsh` (2222); ao terminar o app entra no manager automaticamente;
   - **Método Ginga (fluxo existente)** — guia com os passos do instalador
     Ginga/DTV Play + Chromium/CVE + `gx_bind.rld`/servidores PC
     (`tools/start_servers.sh`, `auto_root.py`, `install_manager.sh`), com
     polling de root: quando o 8090 responder `root:true`, o app abre o manager.
     O fluxo Ginga do repositório **não foi alterado** e continua sendo o
     caminho para TVs com Ginga sem dev mode;
3. **com root** → manager completo: Início/status, Tweaks, Sistema/Diagnóstico/
   Logs, Controle ECP, Loja e Ajustes (URLs do manager/loja, idioma PT/EN, ID
   do app). Usa `/api/status`, `/api/sysinfo`, `/api/diag`, `/api/logs`,
   `/api/tweaks/*`, `/api/remote` e `<store>/index.json`.

Se o alvo **não estiver em `kernels.json`** (kernel/build diferente), o app
**não executa o GhostLock**: ele sobe o shell **uid=501** (`u501sh`, porta
**2223**) e mostra o modo de fallback para o PC coletar kernel/informações com
`tools/fallback_kernel.py`. O ParseJSON UAF **descobre em runtime** classes/base ELF/GOT/libc na TV
(`discovery_class.json` p11b -> `classHigh3`; `discovery_split.json` N=1024 ->
fake `roString` reutilizável -> `roString`/`roByteArray`/base ELF;
`discovery_fake_lib.json`/`discovery_fake_libc.json` -> fake `roByteArray` ->
ELF/dynamic/rel.plt/GOT `strtod` -> libc/base/`GNU_HASH`/`system`). A tabela
`../brightscript_targets.json` virou **opcional/fallback** (usada só se a
descoberta validada falhar e houver alvo compatível); antes de qualquer
escrita valida ELF/GOT/`system`, limpa o reader split e preserva o teardown
(Home/exit sem crash). Testado no boot frio da H536X 15.0.4.5537 e com
`targets.json`/`bin/targets.json` vazios (`MIRAGEM: dyn ok ... target=
runtime-dynamic` -> uid501/fallback 2223). `debugForceDiscovery=true` continua
disponível para forçar/logar o caminho dinâmico. Limitações/premissas
(estrutura do parser/classes/fake, JSON sem NUL, janela ~16 MB, GNU_HASH,
kernel/GhostLock ainda por `kernels.json`): `brightscript-re/MIRAGEM-PORT-CONT.md`
§8 e `docs/PORTING.md` §0.

## Estrutura

```
manifest                        título Miragem, ícones/splash, build_version=2
source/main.brs                 entrypoint (roSGScreen → MiragemScene; shims SGDEX)
components/MiragemScene.xml/.brs UI manager + instalador (ParseJSON/Ginga/fallback)
components/MiragemRow.xml/.brs  linha de lista focável
components/MiragemTile.xml/.brs card de status
components/MiragemTask.xml/.brs Task HTTP (AsyncGetToString/AsyncPostFromString)
config.json                     defaults: manager http://127.0.0.1:8090, loja, idioma
targets.json                    cópia de brightscript_targets.json (layout ParseJSON)
parsejson_payload.hex           JSON de grooming N=256 (gerado no build)
discovery_class.json            p11b sem último "a":"" (leak classHigh3; retry/lote)
discovery_split.json            split-UAF N=1024 + bigkey único (fake reader)
discovery_fake_lib.json         template full-overwrite fake (janela libBS)
discovery_fake_libc.json        template full-overwrite fake (janela libc)
images/                         fundo, logo, ícones FHD/HD/SD, splash
make_assets.py                  gera imagens com PIL
bin/                            payloads e binários ARM para a TV (ver abaixo)
dist/miragem-roku.zip           pacote pronto para o slot dev (portal 80)
```

`bin/` contém: `gx_bind_soft` (GhostLock soft-float; carrega o rootagent
local de `/tmp/appx/rootagent_clean`, sem depender do servidor PC 47192),
`rootagent_clean` (fecha fds/setsid, move helpers para `memory:/`, sobe
`bindsh 2222` e executa `after_root.sh`), `srpatch`/`sroot_tool` (superroot
`grsec_lock` + 12 flags), `after_root.sh` (staging do manager/SSH,
superroot, `miragemd` 8090, Dropbear 22), `u501sh` (shell/transferência
uid501 porta 2223), `miragemd`, `manager.html`, `mqfd`, `ecp`, `fbserve`,
`apps.sh`, `miragem_bootstrap.sh`, `zipapp_apply.sh`, `dlna_apply.sh`,
`kernels.json`, `targets.json`, `target.env`, `store-index.json`, e os
binários/script/hash default do SSH (`ssh_dropbear*`, `ssh_scp`,
`ssh_sftp-server`, `ssh_cryptpw`, `ssh_start.sh`, `ssh_shadow` — senha root
default `miragem`, só aplicada se não houver `/nvram/miragem/ssh/shadow`).

## Como buildar e instalar

O build compila os binários soft-float (toolchain em
`../brightscript-re/armel-root`, sobrescreva com `ARMEL_ROOT`), copia os
helpers do Miragem/SSH, gera os `discovery_*.json` (descoberta dinâmica) e o
`parsejson_payload.hex` de fallback a partir de `brightscript_targets.json`:

```sh
cd miragem-repo
python3 tools/build_parsejson_app.py            # compila + empacota
# só reempacotar (binários já compilados):
python3 tools/build_parsejson_app.py --no-compile
```

Instalação no **slot `dev`** via portal Digest (dev mode/sideload; preserva o
backup do `dev.zip` anterior em `brightscript-re/backup_miragem_port/`):

```sh
python3 ../brightscript-re/tvtest/install_dev_app.py apps/miragem-roku/dist/miragem-roku.zip
curl -X POST http://<tv>:8060/launch/dev
```

> Observação prática: se o portal responder `Install Failure: Compilation
> Failed`, ele pode remover `/nvram/incoming/dev.zip`; restaure o backup (ou
> reenvie um pacote válido) antes de relançar.

Em uso normal o app fica no slot dev; `tools/zipapp.sh push/apply dev` também
funciona para overlay de sessão (preserva manifesto original do slot).

## Detecção de alvo e logs (8085)

- **ParseJSON**: `roDeviceInfo.GetOSVersion()` na TV retorna
  `build="5537"`, `major="15"`, `minor="0"`, `revision="4"`; o app monta
  `os=15.0.4`, `build=5537` e compara com `targets.json` (`os` +
  `software_build`/sufixo `04E05537A`/build ECP quando disponível). O ECP
  local `http://127.0.0.1:8060/query/device-info` é tentado como fonte
  redundante; em loopback este firmware responde **404**, e o app segue com
  `roDeviceInfo` (loga o motivo). Logs exatos:
  `MIRAGEM: devinfo raw ...`, `MIRAGEM: target ... osOk=... buildOk=...`,
  `MIRAGEM: ParseJSON target MATCH/MISMATCH ...`.
- **Kernel/GhostLock**: o shell uid501 coleta `VERSION` (`/proc/version`),
  `UNAME`, `BUILD` (`/etc/build-info`), `PLID` (`/etc/BUILD_PLID`) e `id`.
  `findKernelTarget` confere separadamente: `kernel` (`4.9.118`) em
  `VERSION/UNAME`, `arch` (`armv7`) em `UNAME`, sufixo do build
  (`04E05537A`) em `BUILD`, e `os` (`15.0.4.5537`) contra
  `roDeviceInfo/ECP`. Em qualquer mismatch: `GhostLock bloqueado (fallback
  seguro)` e sobe só o shell uid501. Logs brutos e o motivo de cada check
  saem no 8085.

## Fluxo instalador (ParseJSON UAF)

1. Descoberta dinâmica (p11b `discovery_class.json` + split `discovery_split.json`
   + ELF/GOT/libc) e em seguida o `ParseJSON` UAF/fake roByteArray; o payload de
   grooming de tabela (N=256; pré-alocação de 4096 strings únicas de 30 bytes
   **antes** do ParseJSON drena os fastbins do heap do
   SceneGraph para o chunk X ficar adjacente à tabela hash `calloc(0x3000)`
   zerada — lock `+40=0`); fake `roByteArray` → GOT `strtod` lida/validada
   (`(strtod & 0xfff) == 0xe1d`), escrita para `strtod+0x5d78` (libc Roku 2.38)
   e **GOT restaurada logo após cada `Val(cmd)`**.
2. shell uid501 (`system()`): copia `pkg:/bin/*` para `/tmp/appx`; coleta
   kernel/build (`/tmp/appx` wrapper via `tmp:/`); verifica `kernels.json`.
3. suportado → `gx_bind_soft esc` em subshell com fds 0..127 fechados e
   `setsid`; o `gx_bind_soft` faz fork (pai retorna rápido para o app) e o
   filho executa GhostLock (~20 s), carrega `rootagent_clean` de
   `/tmp/appx`, que fecha fds/setsid/move cgroup e roda `after_root.sh`.
4. o app faz poll de `/tmp/appx/after.log` via `tmp:/` a cada ~0.8 s; quando
   vê `DONE`, restaura/limpa o GOT e chama o manager (`showView("home")`).
5. `after_root.sh`: `srpatch step grsec_lock --no-prim --allow-lock` +
   `sroot_tool`, sobe `miragemd` (−a 0.0.0.0 −p 8090 −d /tmp/miragem/www),
   Dropbear 22 (persistido em `/nvram/miragem/ssh`), `ra6 bindsh 2222`;
   escreve `/tmp/appx/after.log` e `/tmp/appx/install.done`.

Saída/Home durante o manager **não** derruba root/agente/manager/SSH: eles
rodam em sessão/pgid/cgroup (`memory:/`) destacados do plugin (validado).

## Fallback (kernel/build desconhecido)

- O app não roda GhostLock; sobe `/tmp/appx/u501sh 2223` em `setsid` e mostra
  a tela de fallback (o shell fica ativo enquanto o app estiver aberto; o app
  tenta matar um `u501sh` antigo antes de subir o novo).
- No PC: `python3 tools/fallback_kernel.py --host <tv> --port 2223 [--out DIR]`.
  Ele coleta `id`, `uname`, `/proc/version`, `/proc/cmdline`,
  `/etc/BUILD_PLID`, `/etc/build-info`, `/proc/mtd`, `/proc/modules`,
  `/proc/kallsyms`, `/proc/self/maps`, libs legíveis, testa `STAT/HEAD` em
  `/proc/kcore`, `/boot`, `/proc/iomem`, `/dev/mtd*` e gera `collect.json` +
  `kernels.draft.json`. `--dump-mtd NOME` (ex.: `LLAT`, `PC`, `Firmware`)
  lê a partição **somente leitura** via `READCHUNK` (nunca escreve/flasha);
  `--kernel`/`--update-roku` ajudam a analisar o kernel/update.
- O que o uid501 realmente consegue ler nesta build está documentado em
  `docs/PORTING.md` (destaque: `/proc/kallsyms` com endereços e `/dev/mtd*`
  legíveis pelo grupo `app`; `/proc/kcore` e `/boot` não existem;
  `/proc/iomem` vem zerado; `/dev/mtd*` serve para extrair o firmware/kernel
  da própria TV sem update externo). Para o port completo ainda é preciso
  achar os offsets de struct e o bloco `superroot` no kernel (update.roku ou
  imagem MTD) conforme `docs/PORTING.md`.

## Debug (somente testes)

`config.json` aceita `debugForceInstaller`, `debugSkipGhostlock` e
`debugForceKernelUnsupported` (default ausentes/false) para testar o
instalador com root ativo, o shell uid501 sem GhostLock e o bloqueio por
kernel desconhecido. **Não** use em uso normal.

## Manager

- **Início**: `/api/status` + `/api/sysinfo` + loja; tiles Root/Superroot/
  Shell/Loja; atalhos.
- **Tweaks**: catálogo da loja, status `/api/tweaks/status`, baixa script,
  base64 e POST `/api/tweaks/run`.
- **Sistema/Logs**: `/api/sysinfo`, `/api/diag` (semáforo), `/api/logs`
  (miragemd, home-lite, dmesg).
- **Controle**: teclas ECP via `/api/remote`, reload, active-app, launch id.
- **Loja**: `GET <store>/index.json`, instalar/restaurar.
- **Ajustes**: editar manager/loja/ID (KeyboardDialog), PT/EN, testar,
  restaurar padrões; persistência em `roRegistrySection("Miragem")`.

Defaults em `config.json`: manager `http://127.0.0.1:8090` (funciona em
qualquer TV com o `miragemd` local; evita IP fixo) e loja
`http://192.168.18.150:8800` (ajustável em Ajustes).
