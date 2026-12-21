# Miragem — app/canal Roku (SceneGraph + BrightScript) — instalador + manager

**Status (atualizado 2026-12-21):** app unificado **instalador + manager** em
BrightScript/SceneGraph, com dois métodos de root (**ParseJSON UAF** no app dev
e **Ginga** preservado), manager com cinco abas (**Início, Sistema, Controle,
Loja, Ajustes**), **Loja de apps puxando do GitHub** (`miragem-apps/index.json`)
com instalação/remoção real pelo manager, **idioma automático da TV** e
identidade visual corrigida (fonte Parisienne/logo do Miragem). O fluxo Ginga
do repositório (`app/manager.html`, `tools/miragemd.c` etc.) não foi alterado.

Validado na TV Philco 24" (H536X, Roku OS 15.0.4.5537, `192.168.18.76`,
root+superroot ativos, manager em `0.0.0.0:8090`), sem flash/MTD/update/reboot.
Detalhes técnicos completos, evidências e limitações:
`brightscript-re/ROKU-APP-STORE-FIX.md` e `apps/miragem-roku/README.md`.

**Download (release v1.0.4):**
<https://github.com/teogabrielofc/miragem/releases/download/v1.0.4/miragem-roku.zip>
(2.536.890 B, md5 `f57d7389d30ec3e8bde63eae78fd9f77`). O **Miragem Studio
1.0.4** (PC Windows `.exe`/portátil; APK Android e builds desktop pelos
workflows) instala esse ZIP pelo portal dev Digest e tem o mesmo ZIP embutido
— links em `docs/QUICKSTART.md` §1, `docs/INSTALL.md` §1 e `docs/STUDIO.md` §4.
i18n PT-BR/EN/ES no Studio; no app Roku o idioma é automático pela TV
(`GetCurrentLocale`: `pt*` → PT, outro → EN).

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
  versão 1.2.1 e subtítulo sem Tweaks.
- **Build**: `python3 tools/build_parsejson_app.py --no-compile` (binários já
  presentes) gerou `apps/miragem-roku/dist/miragem-roku.zip` — **2.536.890
  bytes**, MD5 **f57d7389d30ec3e8bde63eae78fd9f77**, 53 arquivos — e cópia em
  `studio/www/resources/miragem-roku.zip` (mesmo md5).

## Estrutura

- `apps/miragem-roku/`
  - `manifest` (Miragem 1.2.1, ícones FHD/HD/SD, splash `#E7D2D8`)
  - `config.json` (manager `http://127.0.0.1:8090`, store GitHub, `lang=auto`,
    `launchId=dev`)
  - `source/main.brs` (entrypoint `roSGScreen` → `MiragemScene`; shims SGDEX)
  - `components/MiragemScene.xml/.brs` (UI completa, 1920x1080 escalado no
    design 1280x720; HD usa `images/bg_hd.png`)
  - `components/MiragemTask.xml/.brs` (Task HTTP com GET/POST string,
    AsyncGetToFile e AsyncPostFromFile, timeout configurável)
  - `components/MiragemRow.xml/.brs`, `components/MiragemTile.xml/.brs`
  - `images/` + `make_assets.py` + `fonts/Parisienne-Regular.ttf`
  - `dist/miragem-roku.zip` (pacote pronto; 53 arquivos)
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
   - lista de apps com subtítulo/tipo/status; detalhes/avisos; seleção de slot;
     instalar/remover real; feedback de sucesso/falha e saída do `apps.sh`.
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
| Instalar ZIP novo via portal Digest | OK: `Install Success`, 2.536.890 bytes, md5 `f57d7389d30ec3e8bde63eae78fd9f77`; `/nvram/incoming/dev.zip` com o mesmo md5 |
| Compilar/carregar e lançar `dev` | OK, sem crash/debugger; `active-app=dev` "Miragem" 1.2.1 |
| Idioma automático | OK: log `MIRAGEM: lang auto locale='pt_BR' -> pt`; UI em PT; Ajustes mostra `Automático · detectado pt_BR → PT` / `AUTO` |
| Override manual de idioma | OK: cyclei `AUTO→PT→EN` (UI em inglês: Home/System/Control/Store/Settings) e voltei para `AUTO` (PT), persistindo em `langMode` |
| Migração do default antigo da loja | OK: registry antigo com `http://192.168.18.150:8800` foi ignorado/migrado; log `init ... store=https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json` |
| Catálogo GitHub | OK: `catalog ingest repo=https://raw.githubusercontent.com/.../miragem-apps/main/index.json added=5 total=5`; lista Doom NDK, Miragem NDK, Quake, Fruit Ninja, Half-Life (Xash3D) com `[EXPERIMENTAL]` |
| Estado instalado e slots | OK: `/api/apps` → `apps installed=0 slots=52`; depois de instalar → `installed=1 slots=53`; removeu → `installed=0 slots=52` |
| Detalhes/avisos | OK: modal mostra subtítulo, descrição, aviso, target_hint, ID, versão, tipo, autor, URL do pacote GitHub, tamanho, MD5, repo, requer root e status (`Disponível`/`Instalado · slot=... · runtime=...`) |
| Seletor de slot | OK: `Automático (slot seguro)` + slots livres de `/api/apps/slots` com nomes acentuados decodificados (`Hora mágica: Inverno`, `Relógio digital`...); `dev`, protegidos e `used_by` omitidos |
| Instalar app da loja pelo app | OK (Miragem NDK 2.293.189 bytes): download GitHub `status=200` → upload binário `bytes=2293189` → `POST /api/apps/install/miragem` → `store install ok id=miragem slot=291714`; registry com 1 app; UI `Instalado: Miragem NDK (291714)` e botão `Remover` |
| Remover app da loja pelo app | OK: `store remove ok id=miragem slot=291714`; `apps.sh` restaurou attr em memória (`restore attr 291714mir -> 291714 (avisos=0)`); registry `apps:[]`; slots de volta a 52 (`696778` Hora mágica), `dev` intacto |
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
