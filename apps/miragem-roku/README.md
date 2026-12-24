> **Novidades 1.2.11 — Miragem Privacy ELF integrado:** linha **Miragem Privacy (ELF nativo)** em Ajustes (status ativo/limitado/desligado/parcial/erro/legado, Ativar/Desativar e restaurar, refresh, confirmação PT/EN) usando `GET/POST /api/privacy`; `/api/persistence` reporta `mode=elf/legacy`, `elf`, `config`, `legacy`. O ZIP inclui `bin/miragem-privacy` (ELF ARM estático), `bin/miragemd` novo e `after_root.sh`/legacy com `privacy_boot_autostart` (config `/nvram/miragem/autostart.conf`, allowlist, migração legada, sem `privacy.sh` no boot novo). Bundle rootpersist V2 passa a 31 arquivos. O app Roku Privacy separado deixa de ser necessário.
>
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
3. **com root** → manager: **Início**, **Sistema/Diagnóstico/Logs**,
   **Controle** ECP, **Loja** (apps do GitHub + manager) e **Ajustes**. Usa
   `/api/status`, `/api/sysinfo`, `/api/diag`, `/api/logs`, `/api/remote`,
   `/api/apps`, `/api/apps/slots`, `/api/apps/install/<id>`,
   `/api/apps/remove/<id>`, `/api/store`, `/api/store/repos`,
   `/api/store/package/<id>` e o `index.json` do GitHub.

Se o alvo **não estiver em `kernels.json`** (kernel/build diferente), o app
> **Modelo específico primeiro (H000X sozinho NÃO valida):**
> `kernels.json`/`targets.json` trazem `model_ids` (`H536X`/`PTV24G5YR2CP`) +
> `model_numbers` (`H536X`) + `model_names` (`PTV24G5YR2CP`) e `hw_models:
> ["H000X"]` apenas informativo — vários modelos Roku TV retornam `H000X` em
> `GetModel()`. O app lê `roDeviceInfo.GetModelDetails()/GetModelDisplayName()`
> e ECP `/query/device-info` pelo IP da TV (`model-number`/`model-name`/
> `friendly-model-name`/`vendor`), registrando `model`/`hw`/`modelNumber`/
> `modelName` no `devinfo raw` e no log do instalador. Alvo estático/fallback/
> legacy/offsets/GhostLock só é usado se OS, build, kernel **e** o par
> `modelNumber`+`modelName` casarem; OS/build iguais não bastam. Modelo vazio/
> genérico/ambíguo, ECP 403/offline, TCL com `H000X`/modelName próprio ou outro
> hardware (ex.: HW `G000X`/Element E450AC58R no mesmo OS 15.0.4 build 5537)
> não casa H536X: o app avisa “modelo não validado / talvez compatível”, segue
> na descoberta dinâmica ParseJSON + coleta uid501 (`uname -a`/`kernel raw`/
> build) e bloqueia GhostLock/offsets estáticos até modelo específico+kernel+
> build baterem com alvo validado.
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
§8 e `docs/PORTING.md` §0. **Roku OS 16.0.4 build 853 (issue #3):**
parcialmente validado no **3940X2/3940BR2** (descoberta dinâmica com a correção
de header, GhostLock v2 `stamp_mode=classic`, root/escape/superroot e
persistência em 3 reboots com worker dedicado no port). O relato histórico
mostrou leak/reader funcionando, mas reader NUL-terminado (header contíguo de
12 B truncado em 4 B), leitura endereço-relativa confirmada e walk `+4/+8`
terminando em `short_header`/`name_ptr_invalid` (app kill antes de GOT/kernel
no relato da TV; Express 4K ficou vivo). O app reconstrói headers em torno de
NUL dentro da mesma página 4K (relendo no endereço seguinte, sem cruzar
página), restringe ponteiros à região de 1 MB, rejeita o marcador P-spray e
registra diagnóstico (`MIRAGEM: dyn diag`: alinhamento do bucket, contagens de
leitura curta/vazia, `hdrRaw12/hdrRec/hdrPage`, layout
`w0/w1/w2`/`prev-4`/`name`, `reader raw0/+1/+4`, motivo de saída do
walk/ciclo) e bloqueia sem escrever; `Count()<12` não chama `GetSignedLong`
fora de faixa e o bucket de 256 B não exige alinhamento 4K. **Outras builds
16.0.4 seguem não validadas**; escopo em `docs/PARSEJSON-UAF.md` §5 — não
atualize outras TVs para 16.x.

## Loja de apps (GitHub + manager, igual ao Ginga)

- **Default da loja** em `config.json` e `MiragemScene.brs`
  (`m.defaultStore`):
  `https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`
  (sem IP fixo/local). O default antigo de demo salvo no registry da TV é
  migrado/ignorado no `loadConfig()`.
- **Catálogo**: lê `apps` do `index.json` do GitHub (nome, `subtitle`,
  `description`, `warning`, `version`, `kind`, `experimental`,
  `requires_root`, `package`, `url`, `size`, `md5`, `target`, `target_hint`,
  `entry`, `author`). `url`/`package` relativos são resolvidos contra a base do
  repositório (`https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/`),
  ex.: `packages/doom.zip`. Também consulta `/api/store/repos` (enabled) para
  outros repos e usa `/api/store` (cache local do manager) como fallback se o
  GitHub falhar.
- **Estado instalado/slots**: `GET /api/apps` (status do `apps.sh` + slots) e
  `GET /api/apps/slots` (usado no seletor de slot/fallback). O mapa
  instalado é montado a partir de `status.apps` (ou `installed`/`custom`/
  `enabled`), com slot, runtime_id, versão, etc.
- **UI**: lista com metadados/repo, marca `[EXPERIMENTAL]`/`INSTALADO`, ação
  `Instalar`/`Remover`; modal de detalhes (subtítulo, descrição, aviso,
  target_hint, ID, versão, tipo, autor, pacote, tamanho, MD5, repo, requer
  root, status/slot) com `OK` para instalar/remover e `Back` para fechar;
  `OK` em instalar abre o seletor de slot (**Automático (slot oculto seguro)**
  ou um slot oculto seguro vindo de `/api/apps/slots`; `dev`, protegidos,
  `used_by` e apps visíveis da Home não são oferecidos); cada app instalado
  ganha uma linha **Abrir app** (ECP `/launch/<runtime_id>` via manager);
  feedback persistente na lista + toast + modal de erro com saída do manager.
- **Instalar de verdade no app Roku** (sem recompilar binário ARM; usa as APIs
  reais do OS 15.0.4):
  1. `roUrlTransfer.AsyncGetToFile` baixa o ZIP do GitHub para
     `tmp:/miragem_store_<id>.zip` (HTTPS com `common:/certs/ca-bundle.crt`).
  2. `roUrlTransfer.AsyncPostFromFile` envia o ZIP **binário cru** para
     `POST /api/store/package/<id>` com `Content-Type: text/plain` (o
     `Content-Length` é calculado pelo próprio Roku; não há base64).
  3. `POST /api/apps/install/<id>?slot=<slot>` (corpo `slot=<slot>` quando
     escolhido; sem `slot` = automático) — o manager roda `apps.sh install`.
  4. `POST /api/apps/remove/<id>` — o manager roda `apps.sh remove`.
  5. Falha de download/upload tenta fallback de instalação direta (igual ao
     Ginga) e reporta erro combinado; o arquivo temporário é removido com
     `roFileSystem.Delete`.
- **Task HTTP** (`MiragemTask`) ganhou `op` (`http`/`getfile`/`postfile`),
  `filePath`, `contentType` e `timeoutSec`; o watchdog do Scene usa o timeout
  da requisição (download/upload 120 s, `/api/apps` 70 s, install/remove
  210 s). `SetMinimumTransferRate` foi removido para não abortar respostas
  longas do manager (`apps.sh` pode levar vários segundos).
- **Slots/retag (correção 1.2.4)**: o `apps.sh` agora reutiliza o **mesmo ID
  do slot original** (sem `<slot>mir`): o Home/ECP/`PluginOrder` já conhecem
  esse ID, então o app instalado aparece em `/query/apps` e o tile escolhido
  continua acessível (substituindo temporariamente o tema/protetor/app de
  origem) até o `remove`, que restaura attr em memória, attr json
  `/tmp/ipc/plugins/*.attr`, symlink do zip/cache na `plugin_view` e o LinkDB.
  Os overlays de `/nvram/plugins` e `/nvram/system.conf.db` também são
  espelhados no bind `/nvram` do chroot do `SdkLauncher` (Home/UI), para o
  Home e o ECP verem a sessão sem reboot. O patch de `title`/`description`
  usa strings SSO (≤15 bytes) para não sobrescrever buffers longos do slot
  original; o `miragemd` teve buffers de `/api/apps*` ampliados (listas
  maiores com vários apps instalados).
- **Miragem Privacy em repo próprio + hook de remoção (correção 1.2.8)**: `tools/apps.sh` (md5 `f59b543935f8ed10837a27442501c18f`) chama `linkdb-restore` via `privacy_remove_linkdb` no `cmd_remove` antes de apagar meta/pacote, restaurando o LinkDB real+overlay do app `privacy` sem tocar hosts/overlay (o app 1.0.2 vive em `github.com/teogabrielofc/miragem-privacy`, release v1.0.2, com LinkDB persistente no NVRAM real; firewall/hosts de sessão).
- **App SDK em slot oculto de tema/screensaver (correção 1.2.7)**: `tools/apps.sh` (md5 `1d0cab31ebb649fa26a25fd9ed4b44ee`) define `SDKLauncherSupported=1` no attr vivo (`rawstr`) e no attr JSON para apps BrightScript/SceneGraph não-NDK (evita `503`/`EXIT_APP_ERROR` no launch), e o `remove` restaura valores SSO via fallback `rawstr` (`avisos=0`). Validado na H536X com o **Miragem Privacy 1.0.1** no slot oculto `709724`; relatório `brightscript-re/PRIVACY-APP.md`.
- **Slot screensaver/tema ativo (correção 1.2.6)**: o Roku restaura o pacote/attr original de slots screensaver/tema visíveis (ex.: `5534` Relógio analógico, `m._c.has_screensaver=1` sem `m.hidden=1`), mesmo com root. O `apps.sh` agora detecta slots voláteis (`attr_file_volatile`/`meta_slot_volatile`), só considera seguros theme/screensaver ocultos (`m.hidden=1`), recusa novo `install` em slot volátil e o `reapply` **migra** o app para slot oculto seguro (Auto → `696778`), preservando pacote/registro/LinkDB e restaurando o original do slot antigo. Na TV H536X: Doom migrado `5534 -> 696778` (`live:true`, Home/ECP/launch `doom_ndk`, estável após ocioso), 5534 de volta ao Relógio analógico; app 1.2.6/Studio 1.0.8; relatório `brightscript-re/STORE-SLOT-BUG3.md`.
- **Reaplicação após root/reboot (correção 1.2.5)**: o retag/overlay é de
  sessão (RAM/tmpfs). O root persistente pós-boot V2 opcional (**Miragem v1.1.1
  / Studio 1.1.1, app Roku 1.2.10**, H536X
  15.0.4.5537, `tools/root_persist.sh`) restaura root/superroot/manager/SSH
  automaticamente no boot e executa este `reapply`; firewall/hosts do Privacy
  continuam de sessão — veja [`docs/PERSISTENCE.md`](../../docs/PERSISTENCE.md).
  `after_root.sh` (legacy H536X e runtime-config) agora
  persiste `/nvram/miragem/apps.sh` e executa `apps.sh reapply` depois de subir
  superroot/manager/SSH; o app **1.2.5**, ao abrir no manager com root online,
  chama `POST /api/apps/reapply` uma vez por execução (`miragemd` novo endpoint)
  e os apps do registro (`/nvram/miragem/apps/*.meta`) são reaplicados sem
  duplicar. `apps.sh status`/`install`/`remove` agora distinguem o app instalado
  do slot original homônimo (após reboot o ID `5534` existe de novo, mas é o
  relógio original): `app_is_applied` valida título/`has_ui`/`usingBytecodeURL`
  do attr vivo antes de considerar `live:true` ou pular instalação/restore.
- **Dependência do manager**: `apps.sh install/remove` precisa dos helpers
  `patchtool`/`pluglist` (e opcionalmente `procwrite`/`ptraceput`) em
  `/tmp/miragem/bin` ou `/nvram/miragem/bin`; o `tools/install_manager.sh` do
  repo os envia para a TV. Sem eles, o manager responde
  `helpers ausentes (rode install_manager.sh): patchtool pluglist`, mostrado
  no modal de falha do app. O build do canal não embute esses helpers.

## Idioma automático

- `config.json` tem `"lang": "auto"`. No boot o app consulta
  `roDeviceInfo.GetCurrentLocale()` (ex.: `pt_BR`, `en_US`): locale que
  começa com `pt` → **Português**; qualquer outro → **Inglês** (log:
  `MIRAGEM: lang auto locale='pt_BR' -> pt`).
- Em **Ajustes** › `Idioma / Language` o usuário pode alternar
  `AUTO → PT → EN → AUTO`; o override manual é salvo em
  `roRegistrySection("Miragem")` na chave `langMode`. O `lang` antigo do
  registry (escrito automaticamente por versões anteriores) é ignorado para
  o default continuar sendo automático. A tela mostra o modo e o locale
  detectado (`Automático · detectado pt_BR → PT`).

## Logo/identidade

- `make_assets.py` gera `images/logo.png` (640x200 RGBA transparente),
  `bg_fhd.png`/`bg_hd.png`, `icon_focus_{fhd,hd,sd}.png` e
  `splash_{fhd,hd}.png` com a identidade atual: wordmark **miragem** na fonte
  **Parisienne** (`fonts/Parisienne-Regular.ttf`, derivada de
  `assets/parisienne.woff2`), tinta `#4B3A55`, rosa `#A3505F` e o gradiente
  pastel de `assets/logo.png`/Studio. O wordmark é medido pelo bbox real dos
  glifos e escalado proporcionalmente (LANCZOS), sem esticar nem cortar.
- Os ícones antigos (fonte serifada errada, texto de categoria e wordmark
  cortado) foram substituídos por um tile pastel com o wordmark e um losango
  discreto; o splash usa o mesmo wordmark + tagline.

## Estrutura

```
manifest                        título Miragem 1.2.11, ícones/splash, splash_color #E7D2D8
source/main.brs                 entrypoint (roSGScreen → MiragemScene; shims SGDEX)
components/MiragemScene.xml/.brs UI manager + instalador (5 abas: Início, Sistema, Controle, Loja, Ajustes)
components/MiragemRow.xml/.brs  linha de lista focável
components/MiragemTile.xml/.brs card de status
components/MiragemTask.xml/.brs Task HTTP: GET/POST string, AsyncGetToFile, AsyncPostFromFile
config.json                     defaults: manager http://127.0.0.1:8090, loja GitHub, lang auto, launchId dev
targets.json                    cópia de brightscript_targets.json (layout ParseJSON)
parsejson_payload.hex           JSON de grooming N=256 (gerado no build)
discovery_class.json            p11b sem último "a":"" (leak classHigh3; retry/lote)
discovery_split.json            split-UAF N=1024 + bigkey único (fake reader)
discovery_fake_lib.json         template full-overwrite fake (janela libBS)
discovery_fake_libc.json        template full-overwrite fake (janela libc)
images/                         fundo, logo, ícones FHD/HD/SD, splash (gerados por make_assets.py)
fonts/Parisienne-Regular.ttf    fonte usada só para gerar os assets (não vai no ZIP)
make_assets.py                  gera imagens com PIL (Parisienne + paleta do Miragem)
bin/                            payloads e binários ARM (inclui `miragem-privacy` ELF estático e `miragemd` com /api/privacy)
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
`kernels.json`, `targets.json`, `target.env`, `store-index.json` (catálogo de
apps; o build valida que é um catálogo de apps antes de empacotar), e os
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
cp -f apps/miragem-roku/dist/miragem-roku.zip studio/www/resources/miragem-roku.zip
```

Pacote atual (app Roku **1.2.10**): `apps/miragem-roku/dist/miragem-roku.zip` — **3.472.635 bytes**,
MD5 **aeb6d1dac24385f7469560eab2583996**, 61 arquivos (mesmo md5 em
`studio/www/resources/miragem-roku.zip`; SHA256
`51a14e9d1a2724fef673e02d74d76374bc14165cfecf15b543895c32b0ca539c`).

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
- **Loja**: logs `MIRAGEM: load store catalog ...`,
  `MIRAGEM: store catalog ok repo=... apps=5 primary=true`,
  `MIRAGEM: store pkg downloaded id=... status=200`,
  `MIRAGEM: store pkg uploaded id=... bytes=...`,
  `MIRAGEM: store install ok id=... slot=...`,
  `MIRAGEM: apps installed=... slots=...`,
  `MIRAGEM: store remove ok id=... slot=...`.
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

`config.json` aceita `debugForceInstaller`, `debugSkipGhostlock`,
`debugForceKernelUnsupported` e `debugForceDiscovery` (default
ausentes/false) para testar os caminhos do instalador. **Não** use em uso
normal.

## Manager

- **Início**: `/api/status` + `/api/sysinfo` + catálogo; tiles Root/Superroot/
  Shell/Loja; atalhos para Sistema, Controle e Loja.
- **Sistema/Logs**: `/api/sysinfo`, `/api/diag` (semáforo), `/api/logs`
  (miragemd, home-lite, dmesg).
- **Controle**: teclas ECP via `/api/remote`, reload, active-app, launch id.
- **Loja**: catálogo `apps` do GitHub (`miragem-apps/index.json`), detalhes,
  slots, instalar/remover de verdade (download ZIP → upload binário →
  `/api/apps/install` ou `/api/apps/remove`), estado `/api/apps` +
  `/api/apps/slots`, fallback `/api/store/repos`/`/api/store`.
- **Ajustes**: editar manager/loja/ID (KeyboardDialog), idioma
  AUTO/PT/EN (auto por `roDeviceInfo.GetCurrentLocale()`), testar,
  restaurar padrões; persistência em `roRegistrySection("Miragem")`.

Defaults em `config.json`: manager `http://127.0.0.1:8090` (funciona em
qualquer TV com o `miragemd` local; evita IP fixo), loja
`https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`,
`lang=auto`, `launchId=dev`.
