# Site — landing, instalador HTTPS, API e gerador USB

O site é servido **pelo próprio repositório** no Vercel: qualquer merge na
`main` roda `node tools/build.mjs` e publica. Não há backend próprio — só
funções serverless em `api/` para o catálogo de kernels e os payloads.

Atualizado na **v1.0.11** para refletir os dois métodos de entrada (Ginga
preservado + ParseJSON UAF sem Ginga), o **Miragem Studio** (PC Electron +
Android Capacitor), o autoport de kernel via uid 501 e os downloads da release
`v1.0.11`.

## 1. Rotas publicadas

| Rota | Arquivo | O que é |
|---|---|---|
| `/` | `site/landing.html` → `dist/index.html` | landing PT/EN/ES (o que é, dois métodos, Studio, autoport, compatibilidade, downloads v1.0.11, aviso) |
| `/installer` | `app/installer.html` → `dist/installer.html` | instalador do fluxo **Ginga** com o estágio V8 embutido (servido por **HTTPS**) |
| `/manager` | `app/manager.html` → `dist/manager.html` | gerenciador (fala com `127.0.0.1:8090` na TV) |
| `/gerador` | `site/index.html` → `dist/gerador.html` | gerador do pacote USB do fluxo **Ginga** (offline, um arquivo) |
| `/kernels.json` | `kernels.json` | catálogo cru |
| `/api/targets` | `api/targets.js` | catálogo + estado do payload por alvo |
| `/api/payload` | `api/payload.js` | metadados do alvo / binário do alvo |
| `/api/manager` | `api/manager.js` | `miragemd.arm`, `tvsh`, `tvcmd.py`… por HTTPS |

O build é a única fonte de `dist/`. Nada é editado à mão lá.

## 2. Build e validação (`tools/build_site.mjs`, `tools/build.mjs`, `tools/check_site.mjs`)

O gerador USB (`site/index.html`) é **gerado** a partir de
`site/template.html` + `app/` + `tools/` (fonte Parisienne, manager,
instalador com `__TARGETS__` embutido, `tvsh`, `tvcmd.py`, `tvtransport.py` em
base64). Não edite o base64 de `site/index.html` à mão:

```sh
node tools/build_site.mjs --check   # confere se site/index.html está em dia
node tools/build_site.mjs           # regenera site/index.html a partir do template
```

`tools/build.mjs` monta o `dist/`:

1. lê `kernels.json` e varre `payload/<id>/` (tamanho + sha256);
2. injeta no `installer.html` um `<script>window.__TARGETS__={...}</script>`
   para a escolha de alvo funcionar **offline** (USB) e atualiza por
   `/api/targets` quando há rede;
3. injeta no landing a fonte Parisienne (reaproveitada de `site/index.html`),
   o catálogo e, se `MIRAGEM_REPO_URL` estiver definido, o link do GitHub;
   os links de download da release v1.0.11 no landing são diretos para
   `github.com/teogabrielofc/miragem` (não dependem da variável);
4. copia `assets/`, `kernels.json`, e escreve `robots.txt`.

```sh
node tools/build_site.mjs --check
node tools/build.mjs
node tools/check_site.mjs
```

`dist/` é ignorado pelo git, mas o `check_site.mjs` valida os quatro HTMLs
gerados (scripts inline compilam, `__TARGETS__` válido, marcador de IP do
estágio 1, tags balanceadas), o i18n PT/EN/ES do landing e links internos/
relativos da documentação.

## 3. Conteúdo da v1.0.11 no site

### 3.1 Dois métodos (não é mais só Brasil/Ginga)

- **Ginga preservado**: TVs com Ginga/ISDB-Tb (Brasil); app HTML5 em
  `/ginga/installed/`, Chromium 104 → uid 500 → GhostLock; o `gx_bind.rld` é
  compilado com o IP do PC e conecta de volta (47190/47192) com o
  `tools/start_servers.sh` rodando. Continua no pacote USB (`/gerador`) e no
  instalador (`/installer`).
- **ParseJSON UAF sem Ginga**: app Roku unificado `miragem-roku.zip` no slot
  `dev` (dev mode/sideload via portal Digest); funciona fora do Brasil/TVs sem
  Ginga. Descoberta dinâmica de endereços em runtime (`F4/split-UAF` →
  `roString`/`roByteArray`/ELF base do `libBrightScript` → GOT `strtod` →
  libc `system` via ELF32/`DT_GNU_HASH`); `brightscript_targets.json` virou
  **opcional/fallback**. Kernel desconhecido não roda GhostLock: sobe o shell
  seguro `u501sh` (uid 501, porta 2223). O app **`Miragem 1.2.8`** tem 5 abas
  (`Início, Sistema, Controle, Loja, Ajustes`, sem Tweaks), Loja que puxa do
  GitHub (`miragem-apps/index.json`) e instala/remove pelo manager, **idioma
  automático** pela TV (`GetCurrentLocale`: `pt*` → PT, outro → EN; override
  AUTO/PT/EN em Ajustes) e logo/ícones novos (Parisienne).

### 3.2 Miragem Studio (PC Electron + Android Capacitor)

O landing tem a seção `#studio` e os downloads do Studio. Pontos
comunicados (PT/EN/ES):

- app portátil com **mesmo codebase** para PC (Electron) e celular
  (Android/Capacitor), i18n **PT-BR / EN / ES**;
- descoberta LAN/ECP e instalação do `miragem-roku.zip` por
  `POST /plugin_install` com **Digest** (multipart);
- **pré-requisito `Control by mobile apps = Enabled`** (também no `#aviso` do
  landing): `Settings → System → Advanced system settings → Control by mobile
  apps → Network access → Enabled` (versões antigas: `External control →
  Network access`; alguns modelos: `Mobile app control`), separado do dev
  mode/portal Digest; sem isso `/query/apps` pode responder **HTTP 403** e
  keypress/launch ECP podem falhar, enquanto `/query/device-info` segue
  respondendo e o `POST /plugin_install` pode continuar funcionando;
- **senha do portal dev não é hardcoded/padrão**: campo inicia vazio, é
  obrigatório para conectar/instalar, fica só no aparelho do usuário
  (`localStorage` no Studio; `--password`/`ROKU_PORTAL_PASS` no teste
  read-only); dry-run testa o Digest sem enviar o ZIP;
- manager 8090/ECP, coleta/dump MTD **somente leitura** via `u501sh` (2223),
  análise de kernel (`uImage`/ELF/gzip/xz) e `kernels.draft.json`;
- autoport de kernel no PC (`tools/fallback_kernel.py`) e publicação de
  issue/PR no GitHub via API com **dry-run** e redação de
  token/IP/serial/MAC (nunca firmware/dumps);
- validado com **67/67 testes Node no Windows** e build PC Windows
  (instalador NSIS + ZIP portátil); APK Android e builds Linux/macOS saem
  pelos workflows do GitHub Actions.

### 3.3 Kernel só com uid 501 + autoport

Seção `#kernel` do landing:

- **H536X / Firmware (validado)**: AImage `imgARMcCprod` → uImage gzip
  (~4,36 MB lidos em ~7,2 s via `READCHUNK` read-only, `--scan-mtd Firmware`)
  → Linux 4.9.118; os 18 offsets e o bloco `superroot` batem exato com
  `kernels.json` (`h536x-15.0.4.5537`).
- **Semp S42R / `update.roku.tcl.roku` (offline, não validado em TV)**:
  AES-128-CBC → TAR com imagens `main` e `rescue` (kernels Linux 4.9.118 de
  2026-08-05); offsets/superroot derivados estaticamente. O site deixa claro
  que **ainda não há validação em TV** e que alguns campos ficam `TODO`.

### 3.4 Downloads / Release v1.0.11

Seção `#downloads` do landing com links diretos para a release
`https://github.com/teogabrielofc/miragem/releases/tag/v1.0.11` e assets:

| Item | Link | Observação |
|---|---|---|
| App Roku (ParseJSON UAF / dev sideload) | `https://github.com/teogabrielofc/miragem/releases/download/v1.0.11/miragem-roku.zip` | app Roku unificado `Miragem 1.2.8` (instalador + manager + Loja GitHub + idioma auto; sem Tweaks); **não** é o Studio nem o pacote USB Ginga |
| Miragem Studio Windows x64 (instalador) | `https://github.com/teogabrielofc/miragem/releases/download/v1.0.11/Miragem-Studio-1.0.11-win-x64.exe` | instalador NSIS (PC) |
| Miragem Studio Windows x64 (portátil) | `https://github.com/teogabrielofc/miragem/releases/download/v1.0.11/Miragem-Studio-1.0.11-win-x64-portable.zip` | ZIP portátil (PC) |
| Android APK / builds desktop (Linux/macOS) | `https://github.com/teogabrielofc/miragem/releases/latest` e `https://github.com/teogabrielofc/miragem/releases/tag/v1.0.11` (fallback) | nomes de artefato do Actions podem variar; links também para os workflows `studio-android.yml` e `studio-desktop.yml` |
| Fluxo Ginga (USB/instalador) | `/gerador` e `/installer` | preservado: TVs com Ginga/ISDB-Tb + PC na mesma rede |

O landing e o gerador deixam explícito que `miragem-roku.zip` é o app Roku
(ParseJSON/dev sideload), o Studio é PC + celular e o fluxo Ginga continua no
pacote USB/instalador.

## 4. API

### `GET /api/targets`

```json
{
  "schema": 1,
  "updated": "2026-11-15",
  "targets": [{
    "id": "h536x-15.0.4.5537",
    "model": "H536X / PTV24G5YR2CP",
    "os": "15.0.4.5537", "kernel": "4.9.118", "arch": "armv7",
    "verified": ["read", "root", "chroot-escape"],
    "offsets": { "...": "..." },
    "payload": { "available": false, "files": [] }
  }]
}
```

`CORS: *` (a página pode rodar na TV, em `file://`, ou no domínio).

### `GET /api/payload?target=<id>`

Metadados do alvo + `usage` (`ROKU_TARGET=<id> bash tools/start_servers.sh`).

### `GET /api/payload?target=<id>&file=<nome>[&ip=<IPv4>]`

Stream do binário em `payload/<id>/<nome>` (quando publicado). Nome validado
contra `[A-Za-z0-9._-]+` e contra path traversal.

Com `ip` (IPv4 válido), se o arquivo trouxer o placeholder
`255.255.255.255`, a resposta sai **personalizada** — o `gx_bind.rld` é
compilado com o IP do PC e conecta de volta nele. Headers: `X-Miragem-IP` e
`X-Miragem-Sha256`; `400` para IP inválido, `409` para arquivo sem placeholder.
A troca é só de string (mesmo tamanho), então o resto do binário é idêntico.

### `GET /api/manager?file=<nome>`

Serve `tools/miragemd.arm`, `tools/tvsh`, `tools/tvcmd.py`, `tools/tvget.py`,
`tools/tvput.py`, `tools/tvtransport.py` por HTTPS (allowlist fechada).

## 5. Instalador em etapas (fluxo Ginga)

1. **Idioma** (PT/EN/ES) e checagem de Chrome (espera 104, aceita 100–109) e
   firmware (`TV-...-15.0.4`); "tentar mesmo assim" libera.
2. **Payload V8** (`#payload`, embutido) → `uid=500` e shells de apoio.
3. **Kernel** — o estágio 3 tem três desfechos:

| Situação | UI |
|---|---|
| `GET /status` do host diz `supported:true` | segue direto |
| `supported:false` | modal "Kernel não suportado" + **lista de alvos** |
| endpoint ausente/offline | modal "Kernel não confirmado" + lista |
| `?target=<id>` ou `?pick=1` | abre a lista já com o alvo pré-selecionado |

Antes disso, a tela principal pede o **IP do PC**: o `gx_bind.rld` é
compilado com esse IP e conecta de volta no PC (47190/47192) para buscar o
agente root. Sem um IPv4 válido o botão não inicia a instalação; o valor fica
em `localStorage['miragem.pc']` e pode vir por `?pc=`. O lede do instalador
deixa claro que este é o **fluxo Ginga** (TV com Ginga + PC na mesma rede);
TVs sem Ginga usam o `miragem-roku.zip` (ParseJSON UAF) ou o Miragem Studio.

Na lista, cada item vem de `/api/targets` (ou do `window.__TARGETS__`
injetado): modelo, OS, kernel, arch e se há payload publicado — e, para
payloads com placeholder de IP, "payload pronto para <IP do PC>". Botões:

- **Usar este payload** — grava `miragem.target`, marca o kernel como ok e
  continua a instalação;
- **Tentar mesmo assim** — segue sem confirmar (usa o build do PC);
- **Cancelar**.

O contrato do endpoint de status do host continua pendente (ver
`docs/KERNELS.md`): `GET http://HOST:PORT/status` →
`{uid500, os, kernel, supported}`. Sem ele a lista cobre o caso.

## 6. Gerador do pacote USB (`/gerador`, fluxo Ginga)

Continua igual: um arquivo só, sem backend. Lê o `MANIFEST` da TV no navegador,
monta o zip com `MANIFEST`, `_carousel_metadata.json`, `index.html` dos apps e
`ferramentas/` (zip writer próprio, CRC32, UTF-8, modo 0755 nas ferramentas).
O template ganhou um aviso (PT/EN/ES) de que este é o **fluxo Ginga** e
aponta para `miragem-roku.zip` (ParseJSON UAF, dev sideload) e o Miragem
Studio na release v1.0.11; o LEIA-ME gerado também cita o caminho sem Ginga.

| Variável | Conteúdo |
|---|---|
| `MANAGER_B64` | `app/manager.html` |
| `INSTALLER_B64` | `app/installer.html` (com `__TARGETS__` injetado pelo `build_site.mjs`) |
| `TVSH_B64` | `tools/tvsh` |
| `TVCMD_B64` | `tools/tvcmd.py` |
| `TVTRANSPORT_B64` | `tools/tvtransport.py` |

## 7. Deploy no Vercel (a partir do repo)

1. **Add New → Project → Import** o repositório.
2. Framework preset: **Other**. Build e output vêm do `vercel.json` da raiz:
   `node tools/build.mjs` → `dist/`.
3. **Settings → Environment Variables**: `MIRAGEM_REPO_URL`
   (ex.: `https://github.com/<org>/miragem`) para os links do GitHub
   aparecerem; sem ela, os links ficam ocultos (os links diretos da release
   v1.0.11 no landing continuam fixos).
4. **Settings → Domains**: adicione o domínio (`miragem.facil.wtf` ou outro);
   TLS é automático.
5. PRs: a Vercel gera um **preview** por branch/PR; ao dar merge, produção
   atualiza sozinha. O workflow `.github/workflows/check.yml` roda build +
   `check_site` + teste de fluxo do instalador em cada PR.

Pela CLI, na raiz do repo:

```sh
npm i -g vercel
vercel --prod
```

## 8. Teste local

```sh
node tools/dev_server.mjs 3000
# http://localhost:3000/  /installer  /manager  /gerador  /api/targets
```

O `dev_server.mjs` roda o build e serve `dist/` com `cleanUrls`, chamando as
mesmas funções de `api/` (não precisa de Vercel CLI).

## 9. HTTPS: o que já é e o que falta

- landing, instalador, gerenciador, gerador, catálogo e binários do
  gerenciador: **tudo por HTTPS**, mesma origem, sem dependência de HTTP
  (exceto o `127.0.0.1:8090` da própria TV, que é loopback e não sai do
  aparelho).
- O payload V8 já vai **embutido** no instalador: nada é buscado em HTTP.
- **ParseJSON UAF (dev sideload)**: o app Roku é self-contained depois de
  instalado (descobre endereços em runtime; não precisa dos servidores 471xx
  no instante do root).
- **Limite atual (fluxo Ginga):** o estágio nativo (`gx_bind.rld`) ainda
  conecta em **TCP** para o PC (portas 471xx) e é compilado com `HOST_IP` da
  sua LAN — por isso `payload/<id>/` começa vazio e cada pessoa compila o
  seu. Servir um `gx_bind` pronto pelo site exige tirar o IP do binário
  (argumento/descoberta na LAN) — é o próximo passo para uma instalação 100%
  remota pelo Ginga.
- O endpoint `/status` do kernel continua sendo HTTP no host e não existe
  ainda; a lista de alvos em `/installer` cobre esse caso.

## 10. Observações

- O zip do USB é montado localmente; o servidor não recebe `MANIFEST` nenhum.
- Conteúdo de pesquisa no próprio aparelho. Não redistribua firmware da Roku
  nem use em TV de terceiros (veja `docs/LEGAL.md`).
- Blobs `TVSH_B64`/`TVCMD_B64`/`TVTRANSPORT_B64` são gerados das versões
  sanitizadas de `tools/tvsh`, `tools/tvcmd.py` e `tools/tvtransport.py`
  (transporte SSH/SCP com fallback legado; ver `docs/SSH.md`).
- Para detalhes do Studio e do autoport, veja `docs/STUDIO.md`,
  `docs/PORTING.md` e `docs/KERNELS.md`.
