# Miragem — app/canal Roku (SceneGraph + BrightScript) — instalador + manager

**Status (atualizado 2026-12-22):** app unificado **instalador + manager** em
BrightScript/SceneGraph (**1.2.8**), com dois métodos de root (**ParseJSON UAF**
no app dev e **Ginga** preservado), manager com cinco abas (**Início, Sistema,
Controle, Loja, Ajustes**), **Loja de apps puxando do GitHub**
(`miragem-apps/index.json`) com instalação/remoção real pelo manager,
**idioma automático da TV** e identidade visual corrigida (fonte
Parisienne/logo do Miragem). O fluxo Ginga do repositório (`app/manager.html`,
`tools/apps.sh`/`tools/miragemd.c` evoluíram na correção de slots 1.2.4) não
teve o instalador alterado.

Validado na TV Philco 24" (H536X, Roku OS 15.0.4.5537, `192.168.18.76`,
root+superroot ativos, manager em `0.0.0.0:8090`), sem flash/MTD/update/reboot.
Detalhes técnicos completos, evidências e limitações:
`brightscript-re/ROKU-APP-STORE-FIX.md`,
`brightscript-re/STORE-SLOT-BUG.md`, `brightscript-re/STORE-SLOT-BUG2.md`,
`brightscript-re/STORE-SLOT-BUG3.md`, `brightscript-re/PRIVACY-APP.md` e `apps/miragem-roku/README.md`.

**Download (release v1.0.11):**
<https://github.com/teogabrielofc/miragem/releases/download/v1.0.11/miragem-roku.zip>
(3.178.802 B, md5 `b4d4e68f995f111526a05cca1ef8adcc`, app **Miragem 1.2.8** — inalterado na 1.0.11).
O **Miragem Studio 1.0.11** (PC Windows `.exe`/portátil; APK Android e builds
desktop pelos workflows) instala esse ZIP pelo portal dev Digest e tem o mesmo
ZIP embutido — links em `docs/QUICKSTART.md` §1, `docs/INSTALL.md` §1 e
`docs/STUDIO.md` §4. i18n PT-BR/EN/ES no Studio; no app Roku o idioma é
automático pela TV (`GetCurrentLocale`: `pt*` → PT, outro → EN).

## Correção 1.0.11 / Studio 1.0.11 — issue #2: HTTP 403 em `/query/apps` (Control by mobile apps)

- **Issue #2 (RJohnsonPGH):** `/query/apps` pode retornar **HTTP 403** quando
  **Control by mobile apps** não está em `Enabled`; documentado em
  README/QUICKSTART/INSTALL §3.3/STUDIO §0/TESTERS/SITE/landing e neste repo
  (caminho `Settings → System → Advanced system settings → Control by mobile
  apps → Network access → Enabled`, variantes `External control`/`Mobile app
  control`, PT: Controle por aplicativos móveis → Acesso à rede → Ativado).
  É separado do dev mode/portal Digest; `POST /plugin_install` pode continuar
  funcionando, mas listar/confirmar apps, `keypress` e `launch` ECP podem
  falhar (o `/query/device-info` pode responder).
- **Studio 1.0.11:** `core/ecp.js` marca `forbidden` em 403; `core/discovery.js`
  adiciona card de apps/controle por apps móveis com aviso acionável;
  `core/portal.js` preserva o sucesso do portal e sinaliza
  `appsForbidden`/`launchForbidden`; `core/onboarding.js` permite avançar no
  passo 4 em 403; `app.js`/`index.html`/wizard/logs/toasts localizados;
  `scripts/test-tv.mjs` reporta `apps.forbidden`; i18n **1268 chaves** PT/EN/ES;
  testes `portal-discovery`/`i18n`/`updates-onboarding`; **67/67** Windows.
- **App Roku 1.2.8 inalterado** (`miragem-roku.zip` 3.178.802 B, md5
  `b4d4e68f995f111526a05cca1ef8adcc`, SHA256 `8124adb74dc913ee3a3b1bada4c0b88fc240b5e82aeec975afe25ea21aa7b750`); Studio **1.0.11** (Android `versionCode
  12`/`1.0.11`); build Windows 1.0.11 em `release-v1.0.11/` (NSIS `126.042.147`
  B SHA256 `6e72b868a2cf67e2724d69251dd3153e1e36c4cb431b8a3a4074d9c726a352cc`; portátil `163.649.587` B SHA256 `5dc349dc6502b11a24edb8181015dcf5b733238758e6c9b438ebc2b7b94ba7f0`).
  Detalhes no `CHANGELOG.md` v1.0.11.

## Correção 1.2.8 / Studio 1.0.10 (histórico) — Miragem Privacy em repo próprio + hook de remoção

- **Miragem Privacy 1.0.2** saiu do repo principal: fonte, `privacy.sh`, build,
  doc, testes e pacote agora em [github.com/teogabrielofc/miragem-privacy](https://github.com/teogabrielofc/miragem-privacy)
  (release [v1.0.2](https://github.com/teogabrielofc/miragem-privacy/releases/tag/v1.0.2), `miragem-privacy.zip` 339.865 B md5
  `8da7fbccab5254f98c8d0b543b83d425`). `apps/miragem-privacy/`, `tools/privacy.sh`,
  `tools/build_privacy_app.py`, teste local e entrada do `store/index.json`
  foram removidos; `docs/PRIVACY.md` aponta para o repo novo. LinkDB do app
  agora persiste no NVRAM real (bind alias de `/nvram`, backup/restore);
  firewall/hosts/DNS seguem de sessão.
- **`tools/apps.sh`** (md5 `f59b543935f8ed10837a27442501c18f`): hook
  `privacy_remove_linkdb` em `cmd_remove` executa `linkdb-restore` do
  `/nvram/miragem/privacy/privacy.sh` persistido (ou extraído de
  `data/privacy.sh` do ZIP) antes de apagar meta/pacote, sem desmontar
  hosts/overlay; remover o app não deixa flags órfãs no NVRAM real. App Roku
  **1.2.8** (`build_version=8`) leva o script novo; Studio **1.0.10** (Android
  `versionCode 11`/`1.0.10`).
- **Testes/build:** **65/65** testes Windows/Node 24; build Windows 1.0.10 em
  `release-v1.0.10/` (NSIS `126.039.339` B, portátil `163.643.601` B);
  `miragem-roku.zip` **3.178.802 B**, md5 `b4d4e68f995f111526a05cca1ef8adcc`, SHA256 `8124adb74dc913ee3a3b1bada4c0b88fc240b5e82aeec975afe25ea21aa7b750`.
  Catálogo `miragem-apps` commit `736c93e` com `privacy` 1.0.2. Relatório:
  `brightscript-re/PRIVACY-LINKDB-PERSIST.md`.

## Correção 1.2.7 / Studio 1.0.9 (histórico) — app SDK em slot oculto + Miragem Privacy 1.0.1

**Correção `apps.sh`:** app BrightScript/SceneGraph (não-NDK) instalado em slot
oculto de tema/screensaver herdava `SDKLauncherSupported=0` do tema original e
o Roku recusava o launch (`503`/`EXIT_APP_ERROR`). O `tools/apps.sh` (md5
`1d0cab31ebb649fa26a25fd9ed4b44ee`) agora grava `SDKLauncherSupported=1` no
attr vivo via `rawstr` e no attr JSON (apenas não-NDK; NDK mantém
`ndk_app_path`), e o `remove` ganhou fallback `rawstr` para restaurar chaves
SSO (`avisos=0`). O app Roku **1.2.7** (`build_version=7`) leva o script novo;
o Studio **1.0.9** (Android `versionCode 10`/`1.0.9`) acompanha.

**Miragem Privacy 1.0.1:** app separado em `apps/miragem-privacy/`
(`id=privacy`, BrightScript/SceneGraph puro, UI PT/EN/ES) que usa o endpoint
root existente `POST /api/tweaks/run` para aplicar `tools/privacy.sh`:
hosts/DNS local (16 domínios → `127.0.0.2`/`::1`, `/etc/hosts` + chroot do
dnsmasq), firewall iptables/ip6tables (cadeias `MIRAGEM_PRIVACY`/`6`,
SNI/Host/QUIC em texto claro, allowlist local/LAN), 11 chaves LinkDB
(`ACR/*=false`, `AdIdTrackingDisabled=true`, `IsOptOutVoice=true`, HbbTV DNT,
Bluetooth auto-update off) com backup/restore, e preferência/backup em
`/nvram/miragem/privacy/`. Auto-aplica ao abrir; validação TV em `709724`
(72 regras, 16 domínios, LinkDB 11/11; bloqueio DNS/firewall; +SBT/ECP/SSH/
listeners de casting ok). Tudo é sessão/RAM; sem flash/MTD/firmware. Ver
`docs/PRIVACY.md` e `brightscript-re/PRIVACY-APP.md`. **Atenção:** o restore
mexe em mounts de `/etc/hosts` e coincidiu com reboot na validação (recuperado
pelo Miragem; causa não determinada) — use em janela de manutenção.

**Testes/build:** **69/69** testes Windows/Node 24; build Windows 1.0.9 em
`release-v1.0.9/` (NSIS `126.038.504` B, portátil `163.643.871` B);
`miragem-roku.zip` **3.179.144 B**, md5 `975a95355df0e9de7b20bc606e61b916`, SHA256 `8c3754c20372fdd67140e80cfdef4c52de07dc89e353728d7aad1ab7aaee54fd`;
`miragem-privacy.zip` **337.930 B**, md5 `29fa309b906dea231dded4dfdbd1e142`, SHA256 `13028267384c3906643e6878aad5fe0ce422914dd52d31d51896185c86ba24f3`.

## Correção 1.2.6 / Studio 1.0.8 (histórico) — slot screensaver/tema ativo (5534) e migração segura

**Causa real do “Doom sai e o relógio volta”:** o slot `5534` (Relógio analógico)
é o **screensaver visível/ativo** (`m._c.has_screensaver=1`, sem `m.hidden=1`).
Na TV H536X, mesmo com root/superroot ativos, o Roku reescreveu
`/tmp/ipc/plugins/*.attr`/`repository.data` e `/nvram/plugins/5534.zip` com o
pacote/attr original do relógio (`md5 24ba32bf...`, `LastPluginRun=5534`), e o
`apps.sh status` voltou a `live:false`. Reaplicar no mesmo `5534` só repetia o
ciclo.

**Correção:**
- `tools/apps.sh` (md5 `92a6dc02d14291b92821615c83ed654b`): `attr_file_volatile`,
  `slot_attr_volatile`, `meta_slot_volatile` detectam theme/screensaver
  visível/ativo (sem `m.hidden=1`, via `backups/<id>/original.attr.json` ou attr
  vivo); `is_safe_slot`/`list-slots` só marcam theme/screensaver **oculto**
  (`m.hidden=1`) como seguro; `install` recusa retag em slot volátil
  (`MIRAGEM_ALLOW_VOLATILE_SLOT=1` como override); `reapply` **migra** apps de
  slot volátil para slot oculto seguro (Auto → `696778`), salvando o pacote em
  `/tmp/miragem/store/packages`, removendo (restaura original do slot antigo) e
  reinstalando no novo slot, sem duplicar registry/meta/LinkDB.
- App Roku **1.2.6** (`manifest build_version=6`, `apps.sh` novo no zip);
  Studio **1.0.8** (Android `versionCode 9`/`1.0.8`); testes
  `store-slot-regression` cobrem os helpers/migração/versão.
- **Validado na TV H536X:** `reapply` migrou `5534 -> 696778` (`remove` restaurou
  `Relógio analógico` em 5534; `install` retagou 696778); `/query/apps`
  `696778 Doom`; Home/ECP/`launch/696778` sobem `doom_ndk`; attr JSON
  `m.title=Doom`/`m.ndk_app_path=/bin/doom_ndk`; zip view md5
  `1f362d8604a447bcf786130a12ac7e0f`; registry/meta `slot=696778`; 5534 ficou com
  o zip original do relógio; ~7 min ocioso mantiveram 696778 Doom live; app
  1.2.6 instalado via portal Digest (`Install Success`, 3.178.090 B, md5
  `473939629f466740e1d0cb9273b4b8c4`); root/superroot ativos; input final `tvinput.hdmi1`.
- Windows: **65/65** testes; build 1.0.8 em `release-v1.0.8/` (NSIS `126.037.912`
  B; portátil `163.642.903` B; `app.asar` 9.594.703 B SHA256 `6a4d8eb96299adc64d2667ea4f8b67e765bfaa085bdb8d354b117d7afc8a56b2`).
  Relatório: `brightscript-re/STORE-SLOT-BUG3.md`.

## Correção 1.2.5 / Studio 1.0.7 (histórico) — reaplicação de apps após reboot/root e persistência

**Relato/causa:** após instalar o Doom em `5534` (relógio), ele rodava mas
"voltava ao original" algum tempo depois. Na TV H536X (uptime/boot ~07:10 UTC)
houve reboot/ciclo de energia da TV; overlays/retag são de sessão (RAM/tmpfs),
então o slot `5534` voltou ao relógio original. Às 17:03 o dono abriu o app
Miragem 1.2.4 e o root/superroot/manager subiram, mas o `after_root.sh` (1.2.4)
não reaplicava os apps do registro e o `apps.sh status` ainda dizia `live:true`
porque o ID `5534` existia de novo (era o relógio original). Resultado: Doom não
voltava após root/reboot; o `remove/install` podia confundir o slot homônimo.

**Correção:**
- `tools/apps.sh`: `app_is_applied` valida o attr vivo (título SSO, `has_ui`,
  `usingBytecodeURL`) para distinguir app instalado do slot original; usado em
  `install` (não pula retag quando só o ID homônimo existe), `status` (`live`
  real), `remove` (pula restore se não aplicado) e `reapply`. Novo comando
  `apps.sh reapply` reaplica `.meta` habilitados (miragem primeiro), idempotente
  e com saída JSON; `install` em meta existente não aplicado converge para o
  mesmo ID do slot (migra meta antigo `*mir`). `resolve_package`/reapply mantém
  pacote persistente.
- `tools/roku_after_root.sh` e `tools/legacy_h536x/roku_after_root.sh`:
  persistem `/nvram/miragem/apps.sh` e executam `apps.sh reapply` após
  superroot/manager/SSH; log em `/tmp/miragem/apps.log` e `after.log`
  (`APPS reapply start/rc=...`).
- `tools/miragemd.c` + `tools/miragemd.arm` (md5
  `59fc3c2c83e02a80705402b6845a4bca`): novo `POST /api/apps/reapply` (executa
  `apps.sh reapply`, timeout 180 s, retorna `{"ok", "rc", "output"}`).
- App Roku **1.2.5** (`manifest build_version=5`): ao receber `/api/status` com
  root online, chama `POST /api/apps/reapply` uma vez por execução (tag
  `reapply`), revalidando estado de apps sem travar UI; mantém `Abrir app`,
  filtro de slots seguros etc. da 1.2.4.
- `studio` **1.0.7** / Android `versionCode 8`/`1.0.7`; teste de regressão
  atualizado (`store-slot-regression.test.mjs` cobre reapply/after_root/
  endpoint/versão).

**Testes TV (H536X 15.0.4.5537, sem reboot/flash/MTD):**
- Estado pós-boot/root 17:03 (meta Doom existente, overlay off, relógio
  original): `POST /api/apps/reapply` → `{"ok":true,"reapplied":1,"failed":0,
  "apps":["doom"]}`; `/query/apps` `5534 Doom`; `HomeScreenVisibleTileOrder`
  com `5534`; attr JSON `"m.title":"Doom","m.has_ui":"1",
  "m._c.has_screensaver":"0"`; zip view md5 `1f362d8604a447bcf786130a12ac7e0f`;
  `live:true`; `/launch/5534` → `active-app 5534 Doom` + `doom_ndk`.
- Reapply repetido → `already=true` sem duplicar (meta/registry/LinkDB únicos).
- Abrir app `dev` 1.2.5 / Home: log `reapply doom slot=5534 ok already=true`;
  Doom continua em `/query/apps`/Home; `launch/5534` funciona; Home e input
  `tvinput.hdmi1` preservam estado; root/superroot ativos (`findtask=0`,
  `deny_mount=0`).
- `remove` com app live: `restore attr 5534 -> 5534 (avisos=0)`, attr JSON e
  memória voltam `Relógio analógico`, `/query/apps` sem `5534`, registry vazio;
  reinstalar `5534` restaura Doom/live.
- App Roku 1.2.5 instalado via portal Digest (`Install Success`, 3.177.376 B,
  md5 `ceb893453c6663132de32ed839c6e84b`), `/query/apps` `dev 1.2.5`, log
  `reapply doom ... already=true` ao abrir; manager/backend atualizados na TV.
- `npm test` Windows/Node 24: **65/65**; build Windows 1.0.7 em
  `release-v1.0.7/` (NSIS `126.036.522 B` SHA256 `7d7f0023...`; portátil
  `163.642.274 B` SHA256 `e1f61af0...`; `app.asar` 9.593.989 B SHA256
  `6cc140e9...` com zip md5 `ceb89345...`). Relatório:
  `brightscript-re/STORE-SLOT-BUG2.md`.

## Correção 1.2.4 / Studio 1.0.6 — instalação em slots (Home/ECP)

**Causa raiz (backend `tools/apps.sh`):** para escolher um slot, o `apps.sh`
retagava o `PluginAttributes` para um ID novo `<slot>mir` (ex.: `696778mir`,
`767936mir`) e mudava a chave do mapa `repository`/LinkDB. O `Application`
conhece o ID novo, mas o Home/ECP e a lista de canais de boot só conhecem os
IDs originais (`PluginOrder`/cache do `SdkLauncher`), então o tile original
sumia e o app novo não aparecia em `/query/apps`/Home até reboot. Além disso,
o `SdkLauncher` roda em chroot (`/tmp/plugin/AEAAAAedGbko`) com um bind
próprio de `/nvram`, fora dos overlays montados em `/nvram/plugins` e
`/nvram/system.conf.db`, e o awk de `id_order_ok` comparava IDs numericamente
(`'55545' > '5534'`), fazendo o slot `5534` cair no fallback de mesmo ID — por
isso só o relógio “funcionou”. O `remove` também falhava em restaurar
`description` longa (patch sobrescrevia o buffer heap original), não devolvia
o attr json `/tmp/ipc/plugins/<ptr>.attr` reescrito pelo launch e não recriava
o symlink original do zip/cache na `plugin_view` quando outro app mantinha o
overlay.

**Correção:**
- `runtime_id_for` prefere o **mesmo ID do slot** (sem sufixo `mir`); o
  Home/ECP/HomeScreenVisibleTileOrder reconhecem o ID existente e o tile
  escolhido fica acessível (tema/protetor/app de origem é substituído na
  sessão até o `remove`). `id_order_ok` corrigido para comparação
  lexicográfica (fallback legado).
- Overlays de `plugin_view` e `system.conf.db` são espelhados no `/nvram` do
  chroot do `SdkLauncher` (`sdk_chroot_roots`/`bind_into_sdk_chroot`), com
  limpeza no fim; o `Home`/ECP e o `HomeScreenVisibleTileOrder` recebem o
  token do slot.
- `write_patch_script` grava `title`/`description` em SSO (≤15 bytes) para
  não sobrescrever buffers longos do slot original; o `remove` restaura
  attr em memória, attr json original, symlinks zip/`.unloaded`, LinkDB e
  fecha o app (auto-heal de buffers legados via `ptraceput` quando o sufixo
  do buffer ainda confere).
- `miragemd.c`: buffers de `/api/apps` e `/api/apps/slots` ampliados
  (`out` 32 KiB, `sljs` 32 KiB, `body` 64 KiB) para listas com vários apps;
  `tools/miragemd.arm` recompilado (musl 11.2.1) e incluído no ZIP.
- App Roku 1.2.4: seletor oferece apenas `Automático` + slots ocultos
  `safe` (apps visíveis da Home/protegidos/em uso/`dev` não são oferecidos);
  linha **Abrir app** (ECP via manager) para instalados; textos PT/EN
  explicando o slot oculto e a restauração no Remover.

**Testes TV (H536X 15.0.4.5537, sem reboot/flash/MTD):**
- Slot `+SBT` (`767936`): instalar Doom → `/query/apps` `767936 Doom`,
  `active-app` `767936 Doom` e tile continua acessível; remover restaura
  `+SBT` (attr memória/json e `description` 171 B, `avisos=0`).
- Slot oculto `696778` (`Automático`): `/query/apps` `696778 Doom`, tile
  aparece na Home/`HomeScreenVisibleTileOrder` via espelho no chroot,
  `/launch/696778` sobe o `doom_ndk` (`doom_display_helper`/`doom_audio_helper`);
  remover restaura tema `Hora mágica: Inverno` (`description` 120 B, attr
  json original) e o linkdb base.
- Slot `5534` (relógio analógico, mesmo ID): instalar/lançar (`active-app
  5534 Doom`) e remover restaura `Relógio analógico` (`avisos=0`, attr json
  original); deixado Doom instalado em `5534` como o dono havia deixado.
- `65/65` testes Windows/Node 24 (`npm test`), build Windows Studio 1.0.6
  (NSIS `126.035.224 B` SHA256 `c1bc9e52...`; portátil `163.640.665 B` SHA256
  `0a7584a2...`), artefatos em `release-v1.0.6/`; ZIP Roku 3.175.926 B md5
  `860c3406780c6b6f1fcdb1bb7c1e48a4`. Relatório completo:
  `brightscript-re/STORE-SLOT-BUG.md`.

## O que mudou nesta entrega

- **Sem aba/tela/rotas de Tweaks no app**: navegação agora é
  `Início · Sistema · Controle · Loja · Ajustes` (`m.nav` com 5 itens,
  `nav5` removido do XML). Removidos `loadTweaks`, `renderTweaks`,
  `runTweak`, tags `twstatus/twrepos/tweakscript/tweakrun/tw_run`, textos
  PT/EN e contagens de tweaks; o código do instalador (ParseJSON UAF/Ginga/
  fallback) foi preservado.
- **Loja igual à do Ginga, puxando do GitHub**:
  - default `store` em `config.json` e `MiragemScene.brs`:
    `https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`
    (removido `http://192.168.18.150:8800` dos defaults; o valor antigo salvo
    no registry da TV é migrado no `loadConfig()` para o default novo);
  - lê `apps` do `index.json` (nome, `subtitle`, `description`, `warning`,
    `version`, `kind`, `experimental`, `requires_root`, `package`, `url`,
    `size`, `md5`, `target`, `target_hint`, `entry`, `author`), resolve
    `url`/`package` relativos contra a base do repo
    (`https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/`);
  - suporta `/api/store/repos` (enabled; outros repos), `/api/store`
    (fallback local do manager), estado instalado `/api/apps` e slots
    `/api/apps/slots`;
  - UI: lista + modal de detalhes (aviso, pacote, tamanho, md5, repo, requer
    root, status/slot) + seletor de slot (Automático/slot livre; `dev`,
    protegidos e `used_by` omitidos) + feedback (toast, linha na lista, modal
    de erro com saída do manager);
  - **instalar/remover de verdade**: `MiragemTask` usa
    `roUrlTransfer.AsyncGetToFile` (ZIP do GitHub → `tmp:/miragem_store_<id>.zip`),
    `AsyncPostFromFile` (upload binário cru com `Content-Type: text/plain` e
    `Content-Length` automático para `POST /api/store/package/<id>`),
    `POST /api/apps/install/<id>?slot=<slot>` (ou auto) e
    `POST /api/apps/remove/<id>`; limpa o temporário com
    `roFileSystem.Delete`; fallback de instalação direta se o transfer falhar.
    Não foi necessário endpoint base64 nem recompilar `miragemd.arm`.
  - Task ganhou `op` (`http`/`getfile`/`postfile`), `filePath`, `contentType`
    e `timeoutSec`; watchdog do Scene proporcional (download/upload 120 s,
    `/api/apps` 70 s, install/remove 210 s). Removido `SetMinimumTransferRate`
    do Task para não abortar respostas lentas do manager (`apps.sh`).
  - `tools/build_parsejson_app.py` valida que `store/index.json` empacotado é
    catálogo de apps (sem `tweaks` antigos) antes de gerar
    `bin/store-index.json`.
- **Idioma automático da TV**: `config.json` com `"lang": "auto"`; no boot
  `roDeviceInfo.GetCurrentLocale()` (OS 15.0.4) — locale iniciado por `pt`
  (`pt_BR`, `pt`, `pt-br` etc.) → **Português**, qualquer outro →
  **Inglês**. Em Ajustes › `Idioma / Language` o usuário alterna
  `AUTO → PT → EN → AUTO`; override manual salvo em `langMode` no
  `roRegistrySection("Miragem")`. A chave antiga `lang` do registry é
  ignorada para o default permanecer automático. A tela mostra
  `Automático · detectado pt_BR → PT`.
- **Logo/identidade**: `apps/miragem-roku/make_assets.py` foi refeito usando a
  identidade atual (`assets/logo.png` / Studio): fonte **Parisienne**
  (`fonts/Parisienne-Regular.ttf`, derivada de `assets/parisienne.woff2`),
  tinta `#4B3A55`, rosa `#A3505F`, gradiente pastel `#F0D7D1 → #E7D2D8 →
  #CDC4DC → #C7C6E0 → #DDD6E6`. Wordmark medido pelo bbox real dos glifos e
  escalado proporcionalmente (LANCZOS), sem esticar/cortar. Foram regenerados
  `logo.png` (640x200 RGBA), `bg_fhd/bg_hd`, `icon_focus_{fhd,hd,sd}` (sem o
  texto antigo de categorias) e `splash_{fhd,hd}`; `manifest` atualizado para
  versão 1.2.4 e subtítulo sem Tweaks.
- **Alvos GhostLock v1/v2:** o build gera `bin/target.env`/`bin/target.json`
  do alvo `default_target` (latest `h536x-15.3.4.2402`, `ghostlock_version=2`)
  e também `data/targets/<id>.env|json` de cada alvo (15.0.4.5537 v1 legacy
  sem os 5 campos v2; 15.3.4.2402 v2 com os 5 campos). O app sempre grava/
  instala o env do alvo selecionado por OS/build; `data/targets/` alimenta a
  persistência PC/TV, que escolhe pelo kernel/build real.
- **Build**: `python3 tools/build_parsejson_app.py --no-compile` (binários já
  presentes) gerou `apps/miragem-roku/dist/miragem-roku.zip` — **3.177.376
  bytes**, MD5 **ceb893453c6663132de32ed839c6e84b**, 58 arquivos — e cópia em
  `studio/www/resources/miragem-roku.zip` (mesmo md5).

## Estrutura

- `apps/miragem-roku/`
  - `manifest` (Miragem 1.2.8, ícones FHD/HD/SD, splash `#E7D2D8`)
  - `config.json` (manager `http://127.0.0.1:8090`, store GitHub, `lang=auto`,
    `launchId=dev`)
  - `source/main.brs` (entrypoint `roSGScreen` → `MiragemScene`; shims SGDEX)
  - `components/MiragemScene.xml/.brs` (UI completa, 1920x1080 escalado no
    design 1280x720; HD usa `images/bg_hd.png`)
  - `components/MiragemTask.xml/.brs` (Task HTTP com GET/POST string,
    AsyncGetToFile e AsyncPostFromFile, timeout configurável)
  - `components/MiragemRow.xml/.brs`, `components/MiragemTile.xml/.brs`
  - `images/` + `make_assets.py` + `fonts/Parisienne-Regular.ttf`
  - `dist/miragem-roku.zip` (pacote pronto; 58 arquivos)
  - `README.md` (instalação/teste/limitações)
- `docs/MIRAGEM-ROKU-APP.md` (este arquivo).

## Funcionalidades

1. **Início** (`/api/status`, `/api/sysinfo`, catálogo GitHub)
   - tiles Root, Superroot (`findtask`/`lock`), Shell 2222+devmode e Loja
     (online/offline, nº de apps e host);
   - atalhos Atualizar status / Manager / Sistema e diagnóstico / Controle
     remoto / Loja de apps; aviso quando manager está offline (a loja GitHub
     ainda pode ser consultada, mas instalar/remover exige o manager).
2. **Sistema / Logs** (`/api/sysinfo`, `/api/diag`, `/api/logs`)
   - firmware/modelo/uptime/IP, RAM/`/tmp`/NVRAM, root/superroot/DNS/update
     bloqueado; diagnóstico com semáforo ok/warn/fail; logs do miragemd,
     home-lite e dmesg em modal.
3. **Controle** (`POST /api/remote`)
   - teclas ECP (Home, Back, setas, OK, Play/Pause, volume, mute, power, info,
     replay, fwd/rev), recarregar Home, consultar `active-app`, abrir app por
     ID e editar ID (KeyboardDialog).
4. **Loja** (GitHub `miragem-apps/index.json` + manager)
   - lista de apps com subtítulo/tipo/status; detalhes/avisos; seleção de slot
     (Automático ou apenas slots ocultos seguros); instalar/remover real;
     linha **Abrir app** (ECP `/launch/<runtime_id>`); feedback de sucesso/
     falha e saída do `apps.sh`.
5. **Ajustes**
   - editar URL do manager, URL da loja (`index.json`), ID do app; alternar
     idioma AUTO/PT/EN; testar conexões; restaurar padrões; configuração
     exibida. Persistência em `roRegistrySection("Miragem")` com defaults de
     `pkg:/config.json`.

Tratamento de erro: fila serial de requisições com `reqId`, timeouts por
operação no Task e watchdog no Scene, todos os erros de HTTP/JSON/manager
offline viram aviso/modal/toast sem travar a UI.

## Testes executados na TV (2026-12-21, 192.168.18.76, 15.0.4.5537)

Método: backup do pacote antigo, instalação do novo ZIP no slot `dev` via
portal Digest (`brightscript-re/tvtest/install_dev_app.py`), `POST
/launch/dev` via ECP, captura de logs no 8085, ECP remoto e screenshots
(`brightscript-re/roku-app-store-fix-shots/`). O manager já estava no ar em
`0.0.0.0:8090` com root+superroot; os helpers `patchtool`/`pluglist`/
`procwrite`/`ptraceput` foram provisionados em `/tmp/miragem/bin` e
`/nvram/miragem/bin` (como o `tools/install_manager.sh` faz) para o teste de
instalação real.

| Teste | Resultado |
|---|---|
| Instalar ZIP novo via portal Digest | OK: `Install Success`, 3.175.926 bytes, md5 `860c3406780c6b6f1fcdb1bb7c1e48a4`; `/nvram/incoming/dev.zip` com o mesmo md5 |
| Compilar/carregar e lançar `dev` | OK, sem crash/debugger; `active-app=dev` "Miragem" 1.2.4 |
| Idioma automático | OK: log `MIRAGEM: lang auto locale='pt_BR' -> pt`; UI em PT; Ajustes mostra `Automático · detectado pt_BR → PT` / `AUTO` |
| Override manual de idioma | OK: cyclei `AUTO→PT→EN` (UI em inglês: Home/System/Control/Store/Settings) e voltei para `AUTO` (PT), persistindo em `langMode` |
| Migração do default antigo da loja | OK: registry antigo com `http://192.168.18.150:8800` foi ignorado/migrado; log `init ... store=https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json` |
| Catálogo GitHub | OK: `catalog ingest repo=https://raw.githubusercontent.com/.../miragem-apps/main/index.json added=5 total=5`; lista Doom NDK, Miragem NDK, Quake, Fruit Ninja, Half-Life (Xash3D) com `[EXPERIMENTAL]` |
| Estado instalado e slots | OK: `/api/apps` → `apps installed=0 slots=52`; depois de instalar → `installed=1 slots=53`; removeu → `installed=0 slots=52` |
| Detalhes/avisos | OK: modal mostra subtítulo, descrição, aviso, target_hint, ID, versão, tipo, autor, URL do pacote GitHub, tamanho, MD5, repo, requer root e status (`Disponível`/`Instalado · slot=... · runtime=...`) |
| Seletor de slot | OK: `Automático (slot seguro)` + slots livres de `/api/apps/slots` com nomes acentuados decodificados (`Hora mágica: Inverno`, `Relógio digital`...); `dev`, protegidos e `used_by` omitidos |
| Instalar app da loja pelo app | OK (Miragem NDK 2.293.189 bytes): download GitHub `status=200` → upload binário `bytes=2293189` → `POST /api/apps/install/miragem` → `store install ok id=miragem slot=291714`; registry com 1 app; UI `Instalado: Miragem NDK (291714)` e botão `Remover` |
| Remover app da loja pelo app | OK: `store remove ok id=miragem slot=291714`; `apps.sh` restaurou attr em memória (`restore attr 291714mir -> 291714 (avisos=0)`); registry `apps:[]`; slots de volta a 52 (`696778` Hora mágica), `dev` intacto |
| Slots 1.2.4 (TV) | OK: `+SBT (767936)` vira Doom e remove restaura +SBT; `696778` (Automático, mesmo ID) lista em `/query/apps`, aparece na Home/ECP e lança `doom_ndk`; `5534` instala/lança/remove com `avisos=0`; attr json `/tmp/ipc/plugins/*.attr`, symlinks e `description` longas restaurados |
| Reapply 1.2.5 (TV) | OK: pós-boot/root sem app aplicado, `POST /api/apps/reapply` reaplica Doom em `5534` (`live:true`, `/query/apps`, Home/ECP, attr JSON, zip view); repetido retorna `already=true`; app `dev 1.2.5` chama reapply ao abrir; remove/reinstalar ok |
| Logo/ícones | OK nos screenshots: wordmark Parisienne sem corte, 5 abas sem Tweaks, ícones/splash com identidade do Miragem |
| Sair com Home | OK: `keypress/Home` → `active-app` "Tela inicial" (Roku Home); manager `/api/status` continua respondendo `root:true`/`superroot:true`; sem travamento |

## Limitações/observações

- O `roUrlTransfer.AsyncPostFromFile` envia o corpo binário cru e o Roku
  calcula `Content-Length`; não foi necessário alterar o `miragemd`/ARM para
  upload base64. O `apps.sh` exige os helpers de análise `patchtool`/`pluglist`
  (e opcionalmente `procwrite`/`ptraceput`) na TV; sem eles o modal de erro
  mostra `helpers ausentes (rode install_manager.sh): ...` (o ZIP do canal não
  inclui esses helpers).
- `/api/apps` roda `apps.sh status`/`list-slots` e pode levar ~8–10 s na TV;
  por isso o timeout é 70 s e a atualização do estado instalado aparece alguns
  segundos após abrir a Loja ou concluir uma ação.
- Alguns textos de rodapé/rótulos técnicos do manager continuam em PT quando o
  idioma está em EN (telas/mensagens principais traduzidas).
- `KeyboardDialog` neste firmware não fecha com `Back` (use `Cancelar`).
- `studio/www/assets/logo-roku.png` é derivado de
  `apps/miragem-roku/images/logo.png` pelo `studio/scripts/prepare-web.mjs`;
  não foi alterado nesta entrega (fora do escopo pedido).
- Ao instalar sobre um slot oculto (tema/protetor), o tile aparece na Home
  com o ID/título novo; o ícone pode continuar o do tema cacheado pelo
  `SdkLauncher` até abrir o app/recarregar a Home (o lançamento e
  `/query/apps` já usam o app instalado). Remover restaura o slot original.
- Durante o teste, o primeiro pacote antes da correção do `SetMinimumTransferRate`
  abortou o POST de instalação com `HTTP -28 Operation too slow` embora o
  `apps.sh` tenha concluído; a correção removeu essa taxa mínima e o fluxo
  instalou/removeu com sucesso pelo app.

## Como instalar/testar/reverter (resumo)

```sh
cd /home/teogabriel/roku-2/miragem-repo
python3 tools/build_parsejson_app.py --no-compile
cp -f apps/miragem-roku/dist/miragem-roku.zip studio/www/resources/miragem-roku.zip
python3 ../brightscript-re/tvtest/install_dev_app.py apps/miragem-roku/dist/miragem-roku.zip
curl -X POST http://192.168.1.100:8060/launch/dev
# ECP/screenshot (exemplos)
curl -X POST http://192.168.1.100:8060/keypress/Down
ROKU_HOST=192.168.1.100 bash tools/screen.sh shot /tmp/tela.png
```
