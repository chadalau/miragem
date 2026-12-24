> **Nota local — app 1.2.11 / Privacy ELF:** o ZIP embutido `www/resources/miragem-roku.zip` agora é o app **1.2.11** (Ajustes → Miragem Privacy ELF integrado, `miragemd` com `/api/privacy`, bundle rootpersist 31 arquivos). O fluxo antigo do card/wizard que instala o app Roku `privacy` do catálogo está **legado/deprecado**; para Privacy use o toggle no app Miragem. Ver `docs/PRIVACY.md`.
>
# Miragem Studio 1.1.1

> **Novidades 1.1.1 (app Roku 1.2.10):** **74/74 testes** no Windows; build Windows 1.1.1 (release v1.1.1): NSIS 126.352.102 B SHA256 `F49721DA7A89146351059F9E75D1C3767E7E4163DD43DE3E8E5C9CCB54CB98AE`; portátil ZIP 163.967.927 B SHA256 `BB8CA5512487999521E10CDC2B6F4C748B31D0250E834A7DDD8362D2CF76ABE0`. **aba Loja** (catálogo GitHub `miragem-apps`, 6 apps incluindo Miragem Privacy 1.0.2, detalhes/avisos, slots seguros, baixar+validar MD5/tamanho, upload `/api/store/package/<id>`, instalar/remover via `/api/apps/*`, estados instalado/live/slot, log e tratamento de offline/403/manager offline); **wizard passo 6 pós-root** com root persistente V2 (diagnóstico de capacidade `validated`/`experimental`/`needs_port`/`unsupported`, H536X único validado, experimental com confirmação) e instalação do Miragem Privacy; **Manager** com cards de persistência/Privacy/Loja; `core/persistence.js`/`core/store.js`, `miragemd` `/api/persistence`; PT-BR/EN/ES **1437 chaves**. **Correção 1.1.1:** Ajustes carrega o root persistente em `rpTask` dedicada (não fica na fila do reapply); `POST /api/apps/reapply` deixou de rodar automaticamente no startup do app e virou botão manual **Reaplicar apps do registro**; app 1.2.10. Publicados na release v1.1.1 (app Roku 1.2.10 + Studio 1.1.1; APK debug Android via workflow `studio-android.yml`).

App portátil (PC **Electron** + celular **Android/Capacitor**) com o **mesmo codebase** para instalar, gerenciar e portar o Miragem em TVs Roku — e enviar o resultado pro GitHub com segurança.

> Pesquisa na própria TV. O Studio **nunca** grava/flasha MTD/NVRAM/U-Boot, não faz update/reboot e não envia firmware/dumps/chaves. Só leitura + sideload pelo portal dev (quando o dono manda instalar).

> **Antes de conectar — `Control by mobile apps = Enabled`:** na TV, ative **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (em versões/aparelhos antigos: **External control → Network access → Enabled/Default**; alguns modelos: **Mobile app control**; em português: Configurações → Sistema → Configurações avançadas do sistema → Controle por aplicativos móveis → Acesso à rede → Ativado). Em `Limited`/`Default`/`Disabled`, `GET /query/apps` pode responder **HTTP 403** e `keypress`/`launch`/`query/icon` ECP podem falhar, mesmo com `/query/device-info` respondendo. É **separado do dev mode e do portal Digest (porta 80, senha `rokudev`)**: `POST /plugin_install` pode continuar funcionando, mas listar/confirmar apps e usar controle remoto/launch ECP dependem dessa opção; se o launch ECP seguir bloqueado, abra o app Miragem manualmente na TV. O Studio mostra card/aviso acionável (PT-BR/EN/ES) quando `/query/apps` retorna 403.

## Recursos

- **Conectar/descobrir TV**: IP manual ou scan LAN (`8060`/`8090`), device-info ECP, portal dev `:80` Digest (`rokudev`), manager `8090` (`api/status`, `api/superroot`), SSH/legado/u501 e app Miragem no slot `dev`. O campo de senha do portal dev começa **vazio e é obrigatório** para conectar/instalar; o usuário digita a senha definida no dev mode da TV e ela fica salva apenas no `localStorage` dele (`miragem.digestPass`) — o app não tem senha padrão. **ECP/`/query/apps` 403:** cards `TV/ECP` e `Controle por apps móveis (ECP /query/apps)` (warn) + app Miragem "não verificado" mostram o caminho de `Control by mobile apps → Network access → Enabled`, deixando claro que é separado do dev mode/portal Digest e que `/plugin_install` pode funcionar; o resumo guarda `ecpAppsForbidden/ecpAppsStatus` e `rebuildChecks` traduz para PT/EN/ES.
- **Instalar Miragem**:
  - **ParseJSON UAF / dev sideload** (TVs sem Ginga ou com dev mode): `POST /plugin_install` multipart (`mysubmit=Install` + `archive=@miragem-roku.zip`) com Digest MD5 em JS puro, parse da resposta (`Application Received`, `Invalid action`, `Compilation Failed`, `Check for Update`), verificação `/query/apps` (`id=dev`) e `POST /launch/dev`, acompanhando o manager até `root=true`. O ZIP padrão vai embutido (`www/resources/miragem-roku.zip`, md5 `b4d4e68f995f111526a05cca1ef8adcc`, app `Miragem 1.2.10`); dá para escolher outro ZIP ou baixar/atualizar do GitHub. Há botão **dry-run** que testa o Digest sem enviar o ZIP. Se `/query/apps` responder **403**, a verificação para com log acionável (`result.appsForbidden: true`), o resultado do portal (`Application Received`) continua valendo e `/launch/dev`/keypress em 403 mostram a dica de **Control by mobile apps** (o portal pode instalar mesmo com 403; abra o app manualmente se o launch ECP falhar).
  - **Ginga / DTV Play** (fluxo existente preservado): guia com passos, cópia dos passos, e no app de PC: verificar repo local, iniciar `tools/start_servers.sh` e abrir `app/installer.html`. No celular fica o guia + botão de abrir a issue/URLs.
- **Assistente de primeira vez (6 passos)**: boas-vindas → ativar dev mode na TV (sequência do controle, senha definida pelo usuário sem senha padrão **e** `Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled`, separado do dev mode/portal, com aviso de 403) → conectar (IP + scan LAN + senha obrigatória + hint de controle por apps móveis) → instalar/atualizar app Miragem no slot dev (versão instalada vs embutida `1.2.10`, Digest, `/query/apps`, `/launch/dev`; se `/query/apps` der 403, mostra estado `forbidden` com aviso localizado, preserva o sucesso do portal (`portalOk`) e **não bloqueia o próximo passo**, permitindo seguir com aviso e abrir o app manualmente se necessário) → verificar suporte → concluir e entrar no **Manager**. No retorno (não é primeira vez) abre uma tela simples pedindo IP + senha (campo vazio/obrigatório) → conecta direto no Manager. Botão **Refazer passo a passo / Assistente** no Manager (com confirmação) reabre o wizard do início.
- **Suporte e port automático**: comparando OS/build/modelo com `kernels.json`/`brightscript_targets.json`, mostra “TV compatível · root direto suportado” com a instrução de abrir o app Miragem e aplicar o root (ParseJSON UAF), ou — quando o kernel ainda não está validado — explica que **o Miragem funciona nesta TV** (uid 501), coleta automaticamente via `u501sh` 2223 + **scan MTD inteligente somente leitura** (`READCHUNK` só cabeçalhos/seção uImage, sem dump inteiro), analisa o kernel pelo **porte JS completo de `tools/fallback_kernel.py`** (`core/kernel_engine.js`: kallsyms embutido/ELF32, uImage+CRC, AImage, AES/TAR de `update.roku`, Capstone WASM Thumb-2 + `ctl_table`) e deriva **todos os offsets de struct e o bloco superroot/grsec/flags** gerando `kernels.generated.json` + `port-report.json` no schema do Python. **Nunca executa GhostLock com offsets incompletos/TODO**; com um alvo derivado completo na TV, o botão **Gerar payload e tentar root** monta um `miragem-roku.zip` em memória com `bin/kernels.json` + `bin/target.env` runtime + `config.json autoApplyRoot=true`, instala via portal Digest (senha obrigatória), lança o app dev, e acompanha root/superroot/manager/SSH; o app Roku 1.2.8 inicia o ParseJSON UAF/GhostLock automaticamente. Se falhar/timeout, salva `test-result.json` e abre issue de teste no GitHub (redigida). Aviso claro de risco: offset errado pode causar panic/reboot na própria TV; sem flash/MTD write/update/reboot e sem reiniciar a TV pelo Studio. O payload GhostLock continua sendo executado **na TV**, nunca no PC.
- **Testadores de TVs diferentes (kernel novo)**: no Manager (`#autoport-apply-tile`) ou no passo 5 do wizard, depois do autoport derivar offsets/superroot (paridade JS), o botão **Gerar payload e tentar root** gera `miragem-roku.zip` em memória (sem Python), instala no slot `dev`, lança e acompanha root/superroot/manager/SSH; botões **Salvar test-result.json** e **Enviar teste ao GitHub** abrem issue com labels `teste-de-tv,kernel-port` (sem token/senha/serial/IP). O payload contém `bin/target.json`/`target.env`, `bin/kernels.json` e app Roku 1.2.8 com `autoApplyRoot=true`.
- **Atualizações**: o Manager (e o wizard) detecta app Miragem ausente/desatualizado no slot dev e oferece **Atualizar app Miragem** via portal Digest (com verificação de versão e lançamento opcional); o Studio consulta `releases/latest` do GitHub (silencioso offline/rate-limit) e mostra banner/aviso de nova versão com **Baixar atualização** (abre o asset adequado para Windows/Android/macOS/Linux via `openExternal`).
- **Tema e marca oficiais**: UI clara/aconchegante do Miragem (creme, rosa-lilás, azul acinzentado; `#372a40`, `#4b3a55`, `#2f7d5b`, `#a3505f`, `#8a6a2f`) em vez de roxo; wordmark oficial `miragem` em minúsculas (script) no header/sidebar/wizard, favicon/ícones/splash derivados de `assets/logo.png` (sem recorte que corte a palavra e sem “M” gerado).
- **Manager**: cards de root/superroot/grsec, abrir UI `http://TV:8090/`, sysinfo/diagnóstico, teclado ECP (`/keypress/<Key>`), launch de app e lista de apps (`/query/apps`). Se `/query/apps` responder 403, a lista mostra o aviso acionável de **Control by mobile apps** e keypress/launch/active-app logam a dica `HTTP 403` em vez de um erro genérico.
- **Kernel/Offsets**:
  - Coleta via **u501sh TCP 2223** (`PING/ID/STAT/GET/HEAD/READCHUNK/EXEC/PUT/QUIT`): `/proc/kallsyms` (endereços completos/zero), `/proc/version`, `/etc/build-info`, `/etc/BUILD_PLID`, `/proc/cmdline`, `/proc/mtd`, `/proc/self/maps`, libs opcionais. `EXEC` tem allowlist somente-leitura e `PUT` só aceita `/tmp/` (nunca MTD/NVRAM/sistema).
  - **Dump MTD somente leitura** em chunks via `READCHUNK`, com progresso e cancelamento (nunca escreve/flasha). No modo automático/scan, lê apenas os cabeçalhos AImage (256 B) e o payload da seção `kind=0x18` (uImage) — no H536X ~4,36 MB em vez da partição inteira de 96 MB — validando CRC32 de header+dados; sem AImage faz varredura streaming com CRC.
  - **Análise de arquivo local e port completo** (`core/kernel_engine.js`, JS puro compartilhado PC/Android/WebView): porte do `tools/fallback_kernel.py` sem depender de Python — `extractKallsyms` embutido Linux 4.9 ARM, ELF32, uImage com **CRC32 de header e dados**, AImage, gzip (`fflate`), LZMA (`vendor/lzma.js`), XZ (`vendor/xz-decompress.js`), zImage, TAR/manifest, AES-128-CBC IV zero/PKCS7 (`update.roku`) e **Capstone 5 WASM Thumb-2** (`www/vendor/capstone.js` + `www/resources/capstone.wasm`, CSP `'wasm-unsafe-eval'`) com leitura de `ctl_table`/literais PC-relativos. Deriva os 18 offsets (`_stext`, `init_cred`, `tcp_wmem_data`, `__per_cpu_offset`, `runqueues`, `rq_curr`, `rq_idle`, `task_fs`, `task_nsproxy`, `task_real_cred`, `task_cred`, `fs_root`, `mnt_namespace_root`, `rb_erase`, `current_chrooted`, `page_offset`, `task_size`, `thread_size`) e o superroot (`grsec_block`, `grsec_lock`, flags, `apply`/`left_enabled`, evidências) iguais ao Python para H536X e Semp S42R (main/rescue). `update.roku` local gera `update_roku_analysis.json` (TAR + manifest + AImage + kernels/roles main/rescue + hashes). SquashFS é best-effort/aviso no núcleo (extração via `binwalk`/`unsquashfs` do PC em `pcAnalyze`). Rejeita falsos positivos (magic sem CRC válido, gzip/lzma sem kernel).
  - **`kernels.generated.json` + `port-report.json`** no schema/estrutura do Python (`makeTargetEntry`, `compareWithKnown`, `writePortOutputs`, `scanMtdKernel`, `inspectUpdateRoku`): offsets e superroot completos (sem `TODO` nos campos derivados), `_todos` só quando a derivação realmente falhar, `known_compare`, evidências e papeis main/rescue. Valida contra `kernels.json`; H536X 15.0.4.5537 → kernel 4.9.118 + `_stext=0x80100000`, `rb_erase=0x802ea430`, `current_chrooted=0x801e86c8`, `grsec_block=0x8091e518`, `grsec_lock=0x8091e574`; Semp S42R → offsets/superroot derivados iguais aos outputs de referência. **Runtime-config (1.0.5):** `gx_bind_soft`, `srpatch` e `sroot_tool` leem `/tmp/appx/target.env` (`target_config.h` – offsets, `grsec_block/grsec_lock`, flags, `apply`), com fallback H536X quando o arquivo não existe e bloqueio seguro se estiver incompleto/inválido; o app Roku 1.2.8 aceita `kernels.json` dinâmico e `autoApplyRoot`. Para o alvo H536X o app 1.2.10 usa os binários legacy 1.2.0 (`bin/legacy_h536x/`), preservando a sequência validada; os binários runtime-config ficam para alvos novos/testadores. O Studio valida faixas/coerência (grsec_lock = grsec_block + flag, thread_size power-of-two, arch ARM, sem TODO), gera o app com alvo novo e aplica; **não há validação em hardware automática** — o primeiro teste em TV nova ainda tem risco de panic (avisado no confirm e no relatório), e o Studio nunca usa offsets `TODO`/incompletos.
- **Sem senha padrão**: nenhuma senha de portal/TV é embutida no código, docs ou testes; testes usam senha fictícia de fixture.
- **Enviar pro GitHub**: issue ou PR via REST API com `kernels.draft.json`, `report.md` e `collect.log` redigidos (sem firmware/dumps/chaves/serial/MAC/IP/token). **Dry-run** simula sem rede; sem token gera URL de issue pré-preenchida e pacote para baixar. Token fica no `safeStorage` (PC) / SharedPreferences privado (Android) e nunca é logado.
- **Idiomas**: **PT-BR, EN, ES** em toda a UI (seletor no rodapé da sidebar, persistido em `miragem.lang`, detecção inicial por `navigator.language`/sistema com fallback PT-BR; 1437 chaves consistentes nos 3 idiomas, plural com `tn()` e interpolação `{vars}`).

## Arquitetura (mesmo codebase)

```
studio/
  www/                     frontend + núcleo compartilhado (roda em Electron e WebView Android)
    index.html, styles.css, app.js, native.js
    core/                  ES modules puros (sem APIs Node/DOM): bytes/MD5/CRC32, digest, multipart, http, ecp,
                           portal, discovery, manager, u501, kernels, binary, kernel_engine (porte fallback_kernel.py),
                           github, guides, i18n, updates (releases/update app/suporte), onboarding (wizard),
                           autoport (plano/retry/status estático), payload (zip runtime + test-result/GitHub)
    core/locales/          pt-BR.js, en.js, es.js (1437 chaves consistentes)
    resources/             miragem-roku.zip (embutido), kernels.json, brightscript_targets.json, capstone.wasm
    vendor/                fflate.js (importmap), capstone.js (ESM), lzma.js, xz-decompress.js
  electron/                PC: main.mjs, preload.cjs, node-io.mjs (HTTP(S), TCP, scan, arquivos, xz/PC tools)
  android/                 projeto Capacitor Android + plugin Java MiragemNativePlugin
  scripts/                 prepare-web.mjs, run-tests.mjs (runner cross-platform), test-tv.mjs, make-icons.py
  tests/                   node scripts/run-tests.mjs (tests/*.test.mjs; 65 testes; test-tv e' manual)
  capacitor.config.json, package.json
```

O `native.js` escolhe o transporte: **Electron** (`window.MiragemNative` via IPC/preload) → **Android** (`window.Capacitor.Plugins.MiragemNative`, plugin Java) → **Web fallback** (fetch/download; sem TCP/scan nativo). O plugin Android oferece HTTP sem CORS, TCP persistente, scan LAN, salvar arquivos em Downloads (MediaStore) e segredos; no PC o `node-io` implementa o mesmo contrato.

## Rodar / testar

```sh
cd studio
npm ci
node scripts/prepare-web.mjs     # sincroniza www/resources, assets e vendor/fflate.js
npm test                         # node scripts/run-tests.mjs (tests/*.test.mjs; 65 testes; nunca roda test-tv)
npm start                        # Electron em dev (PC)
```

> Em npm 11 (Windows) o binário do Electron pode não ser baixado automaticamente por `install-scripts`: rode `node node_modules/electron/install.js` (ou `npm run ensure:electron`) antes de `npm start`/build.

### Build PC

```sh
# Windows (na máquina de build):
npm run build:win                # electron-builder --win dir -> dist/win-unpacked
npm run dist:win                 # instalador NSIS -> dist/Miragem-Studio-1.1.1-win-x64.exe
# portátil: Compress-Archive de dist/win-unpacked -> Miragem-Studio-1.1.1-win-x64-portable.zip
# Linux:
npm run build:pc                 # electron-builder --linux dir
npm run dist:linux               # AppImage + dir (workflow usa --linux AppImage dir)
npm run dist:deb
# macOS (em macOS/CI): npm run dist:mac  (unsigned: identity null, hardenedRuntime/gatekeeperAssess/notarize false)
```

Os workflows `.github/workflows/studio-desktop.yml` (Linux AppImage+dir, Windows NSIS+ZIP portátil, macOS dmg+zip **unsigned**; `npm test` via `scripts/run-tests.mjs`, sem `test-tv`) e `.github/workflows/studio-android.yml` (APK debug com Node 22 + Java 21 + Android SDK) cobrem CI.

### Android (sem build local)

O projeto em `studio/android/` já inclui `MainActivity.java` registrando `MiragemNativePlugin` e permissões (`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `WRITE_EXTERNAL_STORAGE` maxSdk 28, `usesCleartextTraffic=true`). O APK é gerado **somente no GitHub Actions**:

```sh
node scripts/prepare-web.mjs
npx cap sync android
# no Actions: cd android && ./gradlew assembleDebug
```

### Recurso embutido e clone limpo

`apps/miragem-roku/dist/miragem-roku.zip` é ignorado pelo `.gitignore` raiz (`*.zip`), então **`studio/www/resources/miragem-roku.zip` (3.472.635 bytes, app Miragem 1.2.10, md5 `aeb6d1dac24385f7469560eab2583996`, SHA256 `51a14e9d1a2724fef673e02d74d76374bc14165cfecf15b543895c32b0ca539c`) precisa ser versionado** (o `.gitignore` raiz tem exceção para ele; o ZIP em `apps/miragem-roku/dist/` é saída de build).

### Release 1.0.11 (histórico — issue #2: HTTP 403 `/query/apps`/Control by mobile apps; app Roku 1.2.8 inalterado; Studio 1.0.11)
- **Issue #2 corrigida:** documentação (README/QUICKSTART/INSTALL §3.3/STUDIO §0/TESTERS/SITE/site landing/este README) explica ativar **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (variantes `External control`/`Mobile app control`; PT: Controle por aplicativos móveis), separado do dev mode/portal Digest; 403 em `/query/apps` pode ocorrer com `/query/device-info` ok e `POST /plugin_install` ainda funcionando.
- **Studio 1.0.11:** `ecp.js` (`forbidden` em 403), `discovery.js` (card Controle por apps móveis + aviso, `ecpAppsForbidden/Status`), `portal.js` (preserva `ok` do portal, `appsForbidden`/`launchForbidden`), `onboarding.js` (`canContinueAppStep` em 403), `app.js`/`index.html` (badges/logs/toasts/wizard), `scripts/test-tv.mjs` (`apps.forbidden`); i18n **1437 chaves** PT/EN/ES; testes `portal-discovery`/`i18n`/`updates-onboarding`.
- `apps/miragem-roku/dist/miragem-roku.zip` / `www/resources/miragem-roku.zip` — **3.178.802 B**, md5 `b4d4e68f995f111526a05cca1ef8adcc`, SHA256 `8124adb74dc913ee3a3b1bada4c0b88fc240b5e82aeec975afe25ea21aa7b750` (app Roku 1.2.8 inalterado)
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.11-win-x64.exe` — **126.042.147 B**, SHA256 `6e72b868a2cf67e2724d69251dd3153e1e36c4cb431b8a3a4074d9c726a352cc`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.11-win-x64-portable.zip` — **163.649.587 B**, SHA256 `5dc349dc6502b11a24edb8181015dcf5b733238758e6c9b438ebc2b7b94ba7f0`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.11/`. `win-unpacked` 384.745.207 B; `Miragem Studio.exe` 250.951.680 B SHA256 `3251a6bec6d1e7c92fb688d3f11f4e93c506e4469367b90caf4b736753936add`; `resources/app.asar` 9.622.652 B SHA256 `e32ddb04723b97707a36f09271bf74b8660a5a1e10109d2e62c61885b78152ab` (versão 1.0.11, ZIP embutido md5 `b4d4e68f...`, app 1.2.8).
- Testes Windows: **67/67** (`node scripts/run-tests.mjs`; Linux 66 pass + 1 skip sem fixture Semp). Android `versionCode 12`/`versionName 1.0.11` (APK via workflow). TV não alterada nesta correção. Issue não comentada (o dono comenta).

### Release 1.0.10 (histórico — build Windows validado — Miragem Privacy 1.0.2 em repo próprio/LinkDB persistente; app Roku 1.2.8 + Studio 1.0.10)
- **Privacy em repo próprio:** `teogabrielofc/miragem-privacy` (release v1.0.2, `miragem-privacy.zip` 339.865 B md5 `8da7fbccab5254f98c8d0b543b83d425`; LinkDB persistente no NVRAM real via bind alias, firewall/hosts de sessão, backup/restore); removidos do repo principal `apps/miragem-privacy/`, `tools/privacy.sh`, `tools/build_privacy_app.py`, teste, pacote local e entrada do `store/index.json`; `docs/PRIVACY.md` vira ponteiro. Catálogo `miragem-apps` commit `736c93e` com `privacy` 1.0.2.
- **`tools/apps.sh`** (md5 `f59b543935f8ed10837a27442501c18f`): hook `privacy_remove_linkdb` em `cmd_remove` executa `linkdb-restore` do `/nvram/miragem/privacy/privacy.sh` (ou `data/privacy.sh` do ZIP) antes de apagar meta/pacote, sem tocar hosts/overlay. App Roku **1.2.8** (`build_version=8`) + Studio **1.0.10** (Android `versionCode 11`/`1.0.10`).
- `apps/miragem-roku/dist/miragem-roku.zip` / `www/resources/miragem-roku.zip` — **3.178.802 B**, md5 `b4d4e68f995f111526a05cca1ef8adcc`, SHA256 `8124adb74dc913ee3a3b1bada4c0b88fc240b5e82aeec975afe25ea21aa7b750` (app Miragem **1.2.8**).
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.10-win-x64.exe` — **126.039.339 B**, SHA256 `aaa53e58043ba4257225cfcd3dfa9cf03d077a9b6cf7a397d472c10d745c60c4`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.10-win-x64-portable.zip` — **163.643.601 B**, SHA256 `1aed58096a14bb3268698db9c0ab644735dbe3bcd38ad1162b73a9614c14d0af`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.10/`. `win-unpacked` 384.717.974 B; `Miragem Studio.exe` 250.951.680 B SHA256 `6ff1b10ec28579a414baa01bf1280ea642cdd1d9fb98904276362bb174e7d1a4`; `resources/app.asar` 9.595.419 B SHA256 `268e507d94b2cc349514a6c9478d299f2e82beacfd49362798da5ef15aeae8a0` (versão 1.0.10, ZIP embutido md5 `b4d4e68f...`, app 1.2.10).
- Testes Windows: **65/65** (`node scripts/run-tests.mjs`). Android `versionCode 11`/`versionName 1.0.10` (APK via workflow). Validação TV H536X: LinkDB real/overlay 11/11 persistido e restore idempotente (`linkdb-apply`/`linkdb-restore`), proteção ativa, Doom 696778, app Miragem 1.2.10 via portal; root/superroot ativos. Relatórios: `brightscript-re/PRIVACY-LINKDB-PERSIST.md` e `PRIVACY-APP.md`.

### Release 1.0.9 (histórico — build Windows validado — Miragem Privacy 1.0.1 + app Roku 1.2.7/`apps.sh` SDK em slot oculto; Studio 1.0.9)
- **Miragem Privacy 1.0.1:** app BrightScript/SceneGraph separado (`apps/miragem-privacy/`, `id=privacy`) + agente root `tools/privacy.sh` (`data/privacy.sh` no ZIP) via `/api/tweaks/run`: hosts/DNS local (16 domínios), firewall iptables/ip6tables (72 regras; SNI/Host/QUIC), 11 chaves LinkDB com backup/restore e preferência em `/nvram/miragem/privacy/`. UI PT/EN/ES; auto-aplica ao abrir; slot oculto seguro validado em `709724`. Validado na H536X: bloqueio DNS/firewall/LinkDB, +SBT/ECP/SSH/casting listeners ok, remove/restore `avisos=0`. Ver `docs/PRIVACY.md` e `brightscript-re/PRIVACY-APP.md`.
- **`tools/apps.sh`** (md5 `1d0cab31ebb649fa26a25fd9ed4b44ee`): app SDK/SceneGraph em slot de tema/screensaver recebe `SDKLauncherSupported=1` (attr vivo via `rawstr` + attr JSON, só não-NDK); restore com fallback `rawstr` (`avisos=0`). App Roku **1.2.7** (`build_version=7`) com o script novo; Studio **1.0.9** (Android `versionCode 10`/`1.0.9`).
- `apps/miragem-roku/dist/miragem-roku.zip` / `www/resources/miragem-roku.zip` — **3.179.144 B**, md5 `975a95355df0e9de7b20bc606e61b916`, SHA256 `8c3754c20372fdd67140e80cfdef4c52de07dc89e353728d7aad1ab7aaee54fd` (app Miragem **1.2.7**).
- `apps/miragem-privacy/dist/miragem-privacy.zip` / `store/packages/miragem-privacy.zip` — **337.930 B**, md5 `29fa309b906dea231dded4dfdbd1e142`, SHA256 `13028267384c3906643e6878aad5fe0ce422914dd52d31d51896185c86ba24f3` (app Miragem Privacy **1.0.1**).
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.9-win-x64.exe` — **126.038.504 B**, SHA256 `bf0bc1dfe937b614a9907693b0b2d20d11e0521c80b8e24c9a9846c9b1205799`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.9-win-x64-portable.zip` — **163.643.871 B**, SHA256 `3c11b539cf4065cace49f773df9f53c52cfc576b14d152319c9982e8f13c5e52`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.9/`. `win-unpacked` 384.718.312 B; `Miragem Studio.exe` 250.951.680 B SHA256 `111b9776003c81d9dcbf9a82f881056d0a4d2d4b3e01376b37903b3e62a718c9`; `resources/app.asar` 9.595.757 B SHA256 `d82dc994b6b63862bbc2705cc9e8b57a4b401395e6044e7d15be8c41396bb0ce` (versão 1.0.9, ZIP embutido md5 `975a9535...`, app 1.2.7).
- Testes Windows: **69/69** (`node scripts/run-tests.mjs`). Android `versionCode 10`/`versionName 1.0.9` (APK via workflow). Validação TV H536X: Privacy ativo em `709724` (proteção ativa), Doom em `696778` live, app 1.2.7 instalado via portal; root/superroot ativos. Relatório: `brightscript-re/PRIVACY-APP.md`.

### Release 1.0.8 (histórico — build Windows validado — migração de slot screensaver/tema ativo; app Roku 1.2.6)
- **Causa:** o slot `5534` é o screensaver visível/ativo (`m._c.has_screensaver=1`, sem `m.hidden=1`); o Roku restaura o zip/attr original do Relógio analógico nele, mesmo com root/overlay. Reaplicar no mesmo slot só repetia o ciclo.
- **Fix:** `tools/apps.sh` (md5 `92a6dc02d14291b92821615c83ed654b`) com `attr_file_volatile`/`meta_slot_volatile`; `is_safe_slot`/`list-slots` só marcam theme/screensaver oculto (`m.hidden=1`) como seguro; `install` recusa novo retag em slot volátil; `reapply` migra para slot oculto seguro (Auto → `696778`) preservando pacote/registro/LinkDB e restaurando o original do slot antigo. App Roku **1.2.6** (`build_version=6`), Studio **1.0.8** (Android `versionCode 9`/`versionName 1.0.8`).
- `apps/miragem-roku/dist/miragem-roku.zip` / `www/resources/miragem-roku.zip` — **3.178.090 B**, md5 `473939629f466740e1d0cb9273b4b8c4`, SHA256 `3ef7d21b00238859f890f92fabc2232108bcaaa5c62a1b5c9d6dec31040520c9` (app Miragem **1.2.6**).
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.8-win-x64.exe` — **126.037.912 B**, SHA256 `d51b40a383a2c6d472a150414e6f6d6d65f66cb6b842becb6405543fa57ca5a3`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.8-win-x64-portable.zip` — **163.642.903 B**, SHA256 `20a23cc6556add6d7d361848ace15298fdcc655b62864d5f678c34e9544eaaaf`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.8/`. `win-unpacked` 384.717.258 B; `Miragem Studio.exe` 250.951.680 B SHA256 `5937ec54c290b1ae00cb7aafcdf39dea8bf894f881c9ab5af7a91dff5e02168a`; `resources/app.asar` 9.594.703 B SHA256 `6a4d8eb96299adc64d2667ea4f8b67e765bfaa085bdb8d354b117d7afc8a56b2` (versão 1.0.8, ZIP embutido md5 `47393962...`, app 1.2.6).
- Testes Windows: **67/67** (`node scripts/run-tests.mjs`). Android `versionCode 9`/`versionName 1.0.8` (APK via workflow). Validação TV H536X: Doom migrado `5534 -> 696778` (`live:true`, `/query/apps`, Home/ECP/launch `doom_ndk`), 5534 restaurado ao Relógio analógico, estável após ocioso; app 1.2.6 via portal Digest; root/superroot ativos.
- Relatório: `brightscript-re/STORE-SLOT-BUG3.md`.

### Release 1.0.7 (histórico — build Windows validado — reaplicação de apps após reboot/root e persistência; app Roku 1.2.5)
- **Reaplicação pós-reboot/root:** `apps.sh` ganhou `app_is_applied` (valida attr vivo; pós-boot o ID `5534` é o relógio original, não o Doom), `reapply` idempotente dos `.meta` e `after_root.sh` (novo e legacy H536X) persiste `/nvram/miragem/apps.sh` e chama `apps.sh reapply` após superroot/manager/SSH. `miragemd.arm` (md5 `59fc3c2c83e02a80705402b6845a4bca`) expõe `POST /api/apps/reapply`; o app 1.2.5 chama esse endpoint ao abrir no manager com root online. `status/install/remove` agora distinguem app instalado do slot original homônimo (`live` real; remove não mexe no attr se não aplicado).
- `apps/miragem-roku/dist/miragem-roku.zip` / `www/resources/miragem-roku.zip` — **3.177.376 B**, md5 `ceb893453c6663132de32ed839c6e84b`, SHA256 `ee9b70a2ccb3ff71e93852a9f7f24c836b5edecfade28233d5babfcf904441fc` (app Miragem **1.2.5**).
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.7-win-x64.exe` — **126.036.522 B**, SHA256 `7d7f002331f48a9934b0eef51e6df767ce3b0e6bf39915359338bcd4a8262cb2`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.7-win-x64-portable.zip` — **163.642.274 B**, SHA256 `e1f61af03b409d0be1b9ded0c0432356d87a00ded5951fa5656d7c5c3831fd08`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.7/`. `win-unpacked` 384.716.544 B; `Miragem Studio.exe` 250.951.680 B SHA256 `56602c180c92c42348662076be1e1ec873548244a926fd0bdb2cbbba37c79968`; `resources/app.asar` 9.593.989 B SHA256 `6cc140e9c7924ccbbe520b3511d851be72972a899c831632e9eb0ded7edad598` (versão 1.0.7, ZIP embutido md5 `ceb89345...`, app 1.2.5).
- Testes Windows: **67/67** (`node scripts/run-tests.mjs`). Android `versionCode 8`/`versionName 1.0.7` (APK via workflow). Validação TV H536X: app 1.2.5 instalado via portal Digest, Doom reaplicado em `5534` (`live:true`, Home/ECP/launch), remove/reinstalar ok, root/superroot ativos.
- Relatório: `brightscript-re/STORE-SLOT-BUG2.md` (e `STORE-SLOT-BUG.md` da 1.2.4).

### Release 1.0.6 (histórico — build Windows validado — correção do bug de slots da Loja/Home; app Roku 1.2.4)
- **Correção de slots (backend `apps.sh`/`miragemd` + app 1.2.4):** retag com o **mesmo ID do slot** (sem `<slot>mir`), espelho dos overlays `/nvram/plugins` e `/nvram/system.conf.db` no chroot do `SdkLauncher` (Home/ECP), restauração de attr em memória + attr json `/tmp/ipc/plugins/*.attr` + symlinks zip/`.unloaded` + LinkDB no `remove`, patch de `title`/`description` em SSO (≤15 bytes) e buffers de `/api/apps*` ampliados no `miragemd.arm`. A Loja mostra só `Automático`/slots ocultos seguros e linha **Abrir app**. Detalhes/evidências: `brightscript-re/STORE-SLOT-BUG.md`.
- `apps/miragem-roku/dist/miragem-roku.zip` / `www/resources/miragem-roku.zip` — **3.175.926 B**, md5 `860c3406780c6b6f1fcdb1bb7c1e48a4`, SHA256 `f32ba7d63d0a3dc840f108908dd5d9a05a38aaa4852c54a2af99a5c076eb5c9d` (app Miragem **1.2.4**).
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.6-win-x64.exe` — **126.035.224 B**, SHA256 `c1bc9e52b6a6544d987c3d13a3b89af31da2dc6361859fa9deea5afb34c9c40a`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.6-win-x64-portable.zip` — **163.640.665 B**, SHA256 `0a7584a28fad36565bd3f46297996933670d9fbb595cdc39de2a9b90e2033bed`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.6/` (mesmos nomes/SHA256). `win-unpacked` 384.715.094 B; `Miragem Studio.exe` 250.951.680 B SHA256 `b97f925426488fd6da7bc7ced7c8e899d79399e400df87cfb37f39c72b2c375c`; `resources/app.asar` 9.592.539 B SHA256 `eab4bc62cef201100633d1bee413d699d09a5e9a1b9c11a655ea615898a0090f` (versão 1.0.6, ZIP embutido md5 `860c3406...`, app 1.2.4, i18n 1243 chaves, zero senha hardcoded).
- Testes Windows: **67/67** (`node scripts/run-tests.mjs`, inclui `store-slot-regression.test.mjs`). Android `versionCode 7`/`versionName 1.0.6` (APK via workflow).
- Relatório: `brightscript-re/STORE-SLOT-BUG.md`.

### Release 1.0.5 (histórico — build Windows validado — correção da regressão 1.0.4 no root H536X + runtime payload GhostLock + testadores)
- **Correção 1.0.5:** restaura `--no-prim --allow-lock` no `after_root.sh`, mantém o runtime-config para alvos novos e, **para o alvo H536X validado**, o app Roku **1.2.3** passa a usar os binários/script legacy 1.2.0 embutidos em `bin/legacy_h536x/` (`gx_bind_soft` 1.2.0 produção md5 `99f5bbc5...`; `srpatch` validado md5 `68fb42c4...`; `sroot_tool` md5 `8fe1ddc5...`; `after_root.sh` md5 `1ec741f2...`). O log na TV mostrou que o freeze residual parava no `srpatch` recompilado logo após `FUTEX_CMP_REQUEUE_PI` (`requeue=-1 e=35`), antes de `chain trigger`; com o binário validado o mesmo requeue completa `chain trigger=0 e=0`. **Validação em TV H536X passou** (root/superroot/manager 8090/SSH 22/2222, Home/relaunch sem travar, `/nvram/incoming/dev.zip` com o md5 novo); detalhes no relatório `STUDIO-1.0.5.md`.
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.5-win-x64.exe` — **126.031.591 B**, SHA256 `fe86c022a6c663a92ba72910a06e5e2f0901366c0fa0a9d7e91ead450dd60496`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.5-win-x64-portable.zip` — **163.637.611 B**, SHA256 `040ef28a6946f30555690fe15a043197b8704a640b89e8ba54960ed928a2fdf6`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.5/` (mesmos nomes/SHA256).
- `win-unpacked` total 384.711.702 B; `Miragem Studio.exe` 250.951.680 B SHA256 `c4219b719b2c53fcaa3ff7e891787c908a74b16d54ff81d531731aabe7307dac`; `resources/app.asar` 9.589.147 B SHA256 `8a058746e4534bdf014e6c6117148db150512829984fcb53a337596aa4acaa5f`.
- `app.asar` confere: versão **1.0.5**, `www/core/payload.js`, `www/core/kernel_engine.js`, `www/vendor/{capstone,lzma,xz-decompress}.js`, `www/resources/capstone.wasm` (3.299.566 B), `miragem-roku.zip` **3.172.534 B md5 `536bdfe819ec38f2334d8fda66ea48f8`** (app Roku 1.2.3 com `bin/target.env`/`bin/target.json` runtime e `autoApplyRoot`), logos oficiais, tema claro, wizard/apply, i18n (1243 chaves), zero senha hardcoded; smoke launch >6 s.
- Testes Windows: **62/62** (`node scripts/run-tests.mjs`; inclui paridade real H536X/Semp e testes de payload/runtime-config/test-result; sem fixtures reais os 2 testes de paridade pulam).

## Teste read-only na TV

```sh
node scripts/test-tv.mjs --host 192.168.18.76 --password '<senha-do-portal-dev>' [--lang pt-BR|en|es] [--json]
# ou: ROKU_PORTAL_PASS='<senha-do-portal-dev>' node scripts/test-tv.mjs --host 192.168.18.76
```

Só faz leituras/GETs (ECP, portal com Digest, manager se ativo) e teste de portas; nunca instala, não envia `/launch`, teclas, root ou reboot. A senha do portal dev é definida pelo usuário no dev mode da TV e **não tem valor padrão no app**: informe em `--password` ou `ROKU_PORTAL_PASS` (sem ela o teste pula o Digest/portal e avisa no relatório). TV de referência: H536X / Philco PTV24G5YR2CP, Roku OS 15.0.4.5537 (build `G1G.04E05537A`), kernel 4.9.118, manager 8090/root/superroot ativos (por boot no fluxo padrão; root persistente pós-boot V2 opcional na H536X — Miragem v1.1.1 / Studio 1.1.1 app Roku 1.2.10 — ver `docs/PERSISTENCE.md`).

## Documentação

- [`docs/STUDIO.md`](../docs/STUDIO.md) — arquitetura, protocolos, análise de kernel, i18n, build, limitações.
- [`docs/PORTING.md`](../docs/PORTING.md), [`docs/KERNELS.md`](../docs/KERNELS.md), [`docs/INSTALL.md`](../docs/INSTALL.md) — port e instalação do Miragem.
- Relatório de desenvolvimento 1.0.5: `brightscript-re/STUDIO-1.0.5.md` (e anteriores `STUDIO-1.0.4.md`/`STUDIO-1.0.3.md`/`STUDIO-1.0.2.md`/`STUDIO-APP-CONT.md`).
