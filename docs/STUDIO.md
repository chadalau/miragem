# Miragem Studio — arquitetura e uso

App portátil para PC (Electron) e celular (Android/Capacitor) com **um único codebase JavaScript** (ES modules puros no núcleo + UI) para instalar, gerenciar e portar o Miragem em TVs Roku.

## 1. Visão geral

| Camada | PC (Electron) | Celular (Android/Capacitor) | Testes Node |
|---|---|---|---|
| UI | `studio/www/*` (renderer isolado) | mesmo `www/*` no WebView | `linkedom` para i18n/DOM |
| Núcleo | `studio/www/core/*` | mesmo núcleo | mesmos módulos |
| Transporte | `electron/node-io.mjs` via `preload.cjs` + IPC (`MiragemNative.call`) | plugin Java `MiragemNativePlugin` (`@CapacitorPlugin(name="MiragemNative")`) | `node-io.mjs` direto |
| Recursos | `www/resources/*`, `www/assets/*`, `www/vendor/fflate.js` | mesmos arquivos copiados pelo `cap sync` | `www/resources/*` |

Contrato de transporte (`www/native.js`):
- `http({method,url,headers,bodyBase64,timeoutMs,maxBytes})` → `{status,headers,bodyBase64,url}` — Digest é montado em JS (`core/digest.js`) com MD5 puro (`core/bytes.js`); no Android `HttpURLConnection` (sem CORS); no PC `http/https` com redirects.
- `tcpOpen/tcpWrite/tcpRead/tcpClose` — socket persistente com buffer; usado pelo `u501sh` (2223), banners SSH e `probePort`.
- `scan({hosts,ports,timeoutMs})`, `probePort`, `localAddresses`.
- `readResource(name)`, `openFile`, `saveFile`, `openExternal`, `secretSet/Get/Del`, `appInfo`, `localInfo`.
- Extras PC: `xzDecompress`, `pcAnalyze` (binwalk/unsquashfs em diretório temporário), `startServers` (`tools/start_servers.sh`), `runFallbackKernel` (`tools/fallback_kernel.py` em tmp), `openGingaInstaller`.

Segurança: `contextIsolation: true`, `nodeIntegration: false`, CSP no HTML, `sandbox: false` só para o preload; IPC aceita métodos de uma allowlist; `openExternal` só http(s); senhas/tokens nunca aparecem em logs (redação `[REDACTED]`/`[REDACTED_TOKEN]`). **A senha do portal dev não tem valor padrão no app**: o campo inicia vazio, é obrigatório para conectar/instalar, fica salvo apenas no `localStorage` do usuário (`miragem.digestPass`) e não é preenchido automaticamente; `probePortal`/`discovery`/`installZipViaPortal` usam `password = ''` por default e exigem senha não-vazia (sem senha, o portal só é sondado sem Digest e indica `needsPassword`).

## 2. Funcionalidades

### 2.1 Conectar / descobrir
`core/discovery.js` chama em paralelo: ECP `/query/device-info` e `/query/apps` (8060); portal dev `GET /plugin_install` (80) sem e com Digest quando há senha informada (sem senha não tenta Digest, marca `needsPassword`/`needsAuth`, e `skipPortal` permite pular o portal no teste read-only); manager `GET /api/status` e `/api/superroot` (8090); teste TCP de 22/2222/2223/2323/8085 com leitura de banner. Cards de estado: TV/ECP, developer mode, portal Digest, manager, superroot (findtask/lock/target), SSH/shells e app Miragem no slot `dev`. Serial e device-id são exibidos mascarados. Scan LAN `/24` procura portas 8060/8090 com pool concorrente (Node/Android) e agrupa hosts (ECP primeiro).

### 2.2 Instalar Miragem
- **ParseJSON UAF / dev sideload** (`core/portal.js` + `core/multipart.js`): a senha do portal (`rokudev`) é obrigatória e **não tem default**; `installZipViaPortal` valida senha não-vazia antes de montar/enviar o multipart ou fazer dry-run. A UI exige o campo preenchido ao conectar/instalar (toast de erro claro) e persiste a senha digitada apenas no `localStorage` do usuário.
  - multipart `mysubmit=Install` + `archive` (`miragem-roku.zip`, `Content-Type: application/zip`) com boundary aleatório;
  - sonda Digest (POST vazio → 401 `WWW-Authenticate`) e envia o multipart real com `Authorization: Digest ...` (`qop=auth`, MD5, `nc`, `cnonce`), retry se nonce expirar;
  - classifica a resposta HTML (`Application Received`/`success`, `Invalid action`, `Install Failure: Compilation Failed`, `Check for Update`, desconhecida) com dicas;
  - confirma `/query/apps` (`id=dev` ou nome Miragem), lança `POST /launch/dev` e consulta `/api/status`; a UI faz poll de `/api/status` até `root=true` (60 s, cancelável) e atualiza os cards.
  - **dry-run**: testa o Digest com GET autenticado e monta o multipart em memória, sem enviar o ZIP; nada muda na TV.
- **Ginga / DTV Play** (preservado): guia com os 6 passos de `docs/INSTALL.md`; no PC: cópia dos passos, checagem do repo local (`MIRAGEM_REPO` ou diretório pai), execução de `tools/start_servers.sh` com `ROKU_HOST/ROKU_TARGET/ROKU_STATE_DIR`, abertura de `app/installer.html` no navegador e poll do manager. No celular os botões de servidores ficam desabilitados com orientação para usar o PC da rede. Nenhum arquivo de `tools/`/`app/` foi alterado pelo Studio.

### 2.3 Manager
`/api/status`, `/api/superroot`, `/api/sysinfo`, `/api/diag`; abrir `http://TV:8090/` no navegador externo; teclado ECP (`POST /keypress/<Key>` validado), launch por ID (`POST /launch/<id>`), app ativo (`/query/active-app`), lista de apps com botão de launch; `/api/remote` também suportado no núcleo (`managerRemote`). O Android abre links externos via `Intent.ACTION_VIEW`.

### 2.4 Kernel / Offsets (`u501sh` + análise + draft)
- **Cliente u501sh** (`core/u501.js`): protocolo linha a linha `PING`, `ID`, `STAT`, `GET`, `HEAD`, `READCHUNK`, `EXEC`, `PUT`, `QUIT` sobre qualquer transporte TCP (Buffers com `DATA n\n<bytes>END\n`, `STAT ...`, `EXEC ... \n__U501SH_RC=<rc>__\n`).
  - **Política**: `EXEC` default `readonly` — allowlist de comandos (`id`, `uname`, `cat`, `ls`, `head`, `tail`, `md5sum`, `stat`, `df`, `uptime`, `free`, `ps`, `echo`), proíbe metacaracteres/redirecionamento/`tee`/`dd`/etc. e bloqueia acesso a MTD/NVRAM/boot via EXEC. `PUT` só em `/tmp/`, bloqueando sempre `/dev`, `/proc`, `/sys`, `/nvram`, `/boot`, `/etc`, `/var`, `/usr`, etc. O cliente nunca escreve em MTD; **dump MTD** usa apenas `READCHUNK` (≤8 MiB por chamada; UI em chunks de 1 MiB) em `/dev/mtdblock_<Nome>`, `/dev/mtdblockN` ou `/dev/mtdN`, com `AbortSignal`, progresso e md5.
  - Coleta: `uname -a`, `id`, `/proc/version`, `/etc/build-info`, `/etc/BUILD_PLID`, `/proc/cmdline`, `/proc/mtd`, `/proc/modules`, `/proc/self/maps`, `/proc/kallsyms` e libs opcionais; `STAT/HEAD` de `/dev/mtd*` e `/nvram`.
- **Validação** (`core/kernels.js`): parse de kallsyms (`addr tipo nome`, conta endereços zero), extração de `_stext`, `init_cred`, `tcp_wmem_data`, `__per_cpu_offset`, `runqueues`, `rb_erase`, `current_chrooted`; comparação de `kernel`, `arch`, `os` e `build` (sufixo ex. `04E05537A`) contra `kernels.json`; comparação dos offsets de símbolos encontrados (dados ausentes em kallsyms = `not-found`, esperado). H536X 15.0.4.5537 valida `4.9.118` e `_stext=0x80100000`, `rb_erase=0x802ea430`, `current_chrooted=0x801e86c8`.
- **Análise de binários** (`core/binary.js`, puro JS + `fflate`):
  - **uImage**: exige magic `0x27051956`, **header CRC** (campo hcrc zerado) e **data CRC** válidos, além de campos plausíveis (tamanho, load/ep, os/arch/type/comp, nome ASCII); payload `gzip` descomprimido. Magic sem CRC válido é reportado como falso positivo e ignorado.
  - **ELF32/64 ARM** (foco 32 little-endian): header, section headers, program headers, `.symtab`/`.dynsym` + string tables, extração de símbolos do exploit e `linux_banner`.
  - **zImage ARM**: magic `0x016f2818` em `+0x24`; procura gzip interno e só aceita com Linux banner/ELF após descompressão (evita falso positivo de header solto).
  - **gzip** (`fflate`): top-level ou embutido; só aceita como kernel se descomprimir para ELF/uImage/banner Linux.
  - **xz**: decompressão via `xz -dc --single-stream` no PC (hook `decompressXz`); no Android/Web fica como aviso. Detecta também **SquashFS/UBI/cramfs** (containers) e `System.map`/kallsyms em texto.
  - **Ferramentas do PC** (`pcAnalyze`): `binwalk` (relatório) e `unsquashfs` (extração em diretório temporário, até arquivos kernelish ≤24 MiB) com limites de tempo/tamanho; nunca grava no repo.
  - `update.roku` real testado (117 MiB) é container opaco/cifrado para estas ferramentas (resultado `raw`, sem inventar kernel); a fonte prática de kernel é dump MTD somente leitura ou o update oficial com extração específica.
- **Rascunho `kernels.draft.json`**: `schema: 1`, `_draft: true`, alvo com `id` `TODO-<modelo>-<kernel>`, `model`, `os`, `build`, `build_suffix`, `kernel`, `arch`, `kimage` (TODO), `verified: []`, `offsets` (símbolos encontrados em hex; resto `TODO`), `superroot` (method + `apply`/`left_enabled` default + `grsec_block`/`grsec_lock`/`flags` TODO), `_symbolEvidence`, `_todo` explícito e `_validation` contra `kernels.json`. `uname` e resumos mascaram o hostname (`<hostname>`). O rascunho **não** deve ser usado direto no GhostLock; falta DWARF/BTF/assinaturas e o bloco grsec (ver `docs/PORTING.md`/`docs/SUPERROOT.md`). Opcionalmente o PC executa `tools/fallback_kernel.py --host --port --out <tmp>` e carrega o draft retornado.

### 2.5 GitHub (`core/github.js`)
- `sanitizeForPublish`: filtra `_source` por allowlist (`collectedAt`, `kallsyms`, `files`, `mtd`, `kernelAnalysis`), remove recursivamente chaves sensíveis/binárias (`firmware`, `base64`, `rawBytes`, `token`, `password`, `secret`, `serial`...), strings >200k, e redige logs: token → `[REDACTED]`/`[REDACTED_TOKEN]`, MAC → `<mac>`, serial-like → `<serial>`, IPv4 → `<ip-tv>`; remove host/serial/device-id do summary. O relatório markdown e o pacote (`ports/<slug>/kernels.draft.json`, `report.md`, `collect.log`) são somente texto.
- **Issue**: `POST /repos/{repo}/issues` (`title`, `body`, labels `kernel-port`; retry sem labels em 422).
- **Pull Request**: Git Data API — `GET ref/heads/base` → `GET commit` → `POST blobs` (3 arquivos utf-8) → `POST trees` → `POST commits` → `POST refs` (branch `miragem-studio/port-<slug>-<data>`) → `POST pulls` (head branch, base main).
- **Dry-run** (padrão): não usa rede; mostra o plano de chamadas, arquivos, URL simulada. **Sem token**: botão abre issue pré-preenchida no GitHub (`issues/new?title&body&labels`, corpo truncado em ~6500 chars com nota) e baixa pacote JSON/markdown/draft.
- **Token**: nunca logado; no PC `safeStorage.encryptString` em `userData/secrets.json` (modo 600; fallback sem criptografia se indisponível, indicado no log); no Android `SharedPreferences` privado (`miragem_secure`); na web `localStorage` (aviso). O token só é usado no header `Authorization: Bearer` e erros são redigidos.

## 3. Internacionalização (PT-BR / EN / ES)

- `www/core/i18n.js` + `www/core/locales/{pt-BR,en,es}.js`: **1046 chaves** idênticas nos três idiomas (teste garante ausência de faltantes/sobrando/vazias e placeholders `{var}` iguais).
- `t(key, vars)` com interpolação e fallback `locale atual → pt-BR → chave`; `tn(sing, plur, n, vars)` para plural; `setLocale`, `getLocale`, `detectLocale({stored, navigatorLang, fallback})` (storage válido > `navigator.language` > fallback pt-BR); `applyStaticTranslations` aplica `data-i18n`, `data-i18n-html`, `data-i18n-ph`, `data-i18n-title`, `data-i18n-aria`, `data-i18n-option` e `documentElement.lang`.
- Seletor visível `#lang-select` no rodapé da sidebar (mobile também), persistido em `localStorage['miragem.lang']`. Ao trocar: re-renderiza textos estáticos, checks (via `rebuildChecks`), cards, guias Ginga/ParseJSON, teclado ECP, ajuda de formatos, MTD, análise, draft e relatório GitHub. Logs históricos permanecem no idioma em que foram gerados.
- Mensagens do núcleo (`portal`, `discovery`, `kernels`, `binary`, `u501`, `github`, `http`, `ecp`, `digest`, `bytes`, `manager`) usam `t()`; o processo main do Electron recebe `__locale` no IPC para traduzir erros de diálogo/ferramentas.
- Testes: `tests/i18n.test.mjs` (consistência, placeholders, plural/fallback, cobertura de todas as chaves usadas em `t()/tn()/data-i18n`, ausência de PT hardcoded no HTML fora de `data-i18n`, aplicação estática em pt/en/es, e teste ao vivo com `linkedom` importando `app.js` e alternando o seletor).

## 4. Build e CI

- **PC local (Windows validado)**: `npm ci`, `node node_modules/electron/install.js` (se npm bloquear install-scripts), `node scripts/prepare-web.mjs`, `npm test` (**43/43** no Windows/Node 24), `npm run build:win` (`electron-builder --win dir`) e `npx electron-builder --win nsis` (instalador; no pacote final `--win nsis portable` gera também o ZIP portátil). Saída em `studio/dist/` (ignorado).
- **Release v1.0.1 (Studio 1.0.1 + app Roku 1.2.0)** — links diretos:
  - App Roku: <https://github.com/teogabrielofc/miragem/releases/download/v1.0.1/miragem-roku.zip> (`Miragem 1.2.0`, 2.514.963 B, md5 `00b380036951806a7f562541c56752c1`; cópia embutida em `www/resources/miragem-roku.zip`).
  - Studio Windows instalador: <https://github.com/teogabrielofc/miragem/releases/download/v1.0.1/Miragem-Studio-1.0.1-win-x64.exe> (NSIS).
  - Studio Windows portátil: <https://github.com/teogabrielofc/miragem/releases/download/v1.0.1/Miragem-Studio-1.0.1-win-x64-portable.zip> (ZIP).
  - Página da release/tag: <https://github.com/teogabrielofc/miragem/releases/tag/v1.0.1> (fallback `releases/latest`); APK Android e builds Linux/macOS saem dos workflows `studio-android.yml`/`studio-desktop.yml` do GitHub Actions.
  - O app Roku embutido no Studio já é o `Miragem 1.2.0` (5 abas sem Tweaks, Loja GitHub `miragem-apps/index.json`, idioma automático da TV PT/EN, logo novo Parisienne).
- **Desktop CI** (`.github/workflows/studio-desktop.yml`): matriz Ubuntu (AppImage+dir), Windows (NSIS+portable), macOS (dmg+zip); `npm ci`, `node node_modules/electron/install.js`, `prepare-web`, `npm test`, `electron-builder`, upload de artifacts.
- **Android CI** (`.github/workflows/studio-android.yml`): Node 22, Java 21 Temurin, `android-actions/setup-android@v3`; `npm ci --ignore-scripts`, `prepare-web`, `npx cap sync android`, `./gradlew assembleDebug --no-daemon`, upload `app-debug.apk`. Nenhum Gradle/SDK roda localmente; caches Android nunca são versionados.
- **Clean clone**: `www/resources/miragem-roku.zip` precisa ser versionado (exceção no `.gitignore` raiz). `prepare-web.mjs` atualiza a partir de `apps/miragem-roku/dist` quando presente e mantém a cópia versionada quando ausente; exige que ao menos uma exista para o zip e assets. `.gitignore` raiz ignora `studio/node_modules`, `studio/dist` e caches/artefatos gerados de Android/Gradle (`android/.gradle`, `android/build`, `android/app/build`, `.cxx`, `local.properties`, `.idea`, além de `app/src/main/assets/public`, `capacitor.config.json`/`capacitor.plugins.json` gerados e `res/xml/config.xml`, e `capacitor-cordova-android-plugins`, que o `npx cap sync android` recria — verificado no Windows removendo a pasta antes do sync). `android/app/capacitor.build.gradle` e `android/capacitor.settings.gradle` ficam versionados e são atualizados pelo `cap sync`.

## 4.1 Teste read-only da TV (`scripts/test-tv.mjs`)

Uso: `node scripts/test-tv.mjs --host <ip> --password '<senha-do-portal-dev>'` ou `ROKU_PORTAL_PASS=...`. A senha **não tem default**; sem `--password`/`ROKU_PORTAL_PASS` o teste pula o Digest/portal, informa no relatório/uso e segue somente leitura em ECP/manager/portas. Nunca instala, não envia `/launch`/teclas/root/reboot.

## 5. Limitações honestas

- Android APK/Java não foi compilado neste ambiente (sem Android SDK/Gradle/Java local); o workflow foi criado e o `cap sync` validado no Windows; a compilação Java fica para o GitHub Actions.
- Em `npm 11` o postinstall do Electron pode ser bloqueado; rode `npm run ensure:electron`.
- O `update.roku` real analisado é container cifrado/opaco: o analisador puro reporta `raw` sem kernel; use dump MTD read-only ou ferramentas específicas de extração.
- Offsets de struct e bloco `superroot`/grsec não são deriváveis só de kallsyms/coleta: ficam `TODO` no rascunho; é obrigatório completar e validar na TV antes do GhostLock (ver `docs/PORTING.md`, `docs/KERNELS.md`, `docs/SUPERROOT.md`).
- `fallback_kernel.py` e `start_servers.sh` no PC dependem do repo local (`MIRAGEM_REPO` ou pai do `studio/`); no app empacotado fora do repo esses botões avisam e pedem o caminho/repo.
- Segredos no Android usam SharedPreferences privado (sem Android Keystore/EncryptedSharedPreferences); no PC usa `safeStorage` quando disponível.
- Root/manager são por boot na TV; se a TV reiniciar, ficam offline até novo root pelo fluxo Miragem.
- Nada de firmware/dumps/chaves/serial/MAC são versionados ou enviados ao GitHub; o Studio não executa GhostLock/root/reboot nem flash/MTD write.
