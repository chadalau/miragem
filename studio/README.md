# Miragem Studio 1.0.2

App portátil (PC **Electron** + celular **Android/Capacitor**) com o **mesmo codebase** para instalar, gerenciar e portar o Miragem em TVs Roku — e enviar o resultado pro GitHub com segurança.

> Pesquisa na própria TV. O Studio **nunca** grava/flasha MTD/NVRAM/U-Boot, não faz update/reboot e não envia firmware/dumps/chaves. Só leitura + sideload pelo portal dev (quando o dono manda instalar).

## Recursos

- **Conectar/descobrir TV**: IP manual ou scan LAN (`8060`/`8090`), device-info ECP, portal dev `:80` Digest (`rokudev`), manager `8090` (`api/status`, `api/superroot`), SSH/legado/u501 e app Miragem no slot `dev`. O campo de senha do portal dev começa **vazio e é obrigatório** para conectar/instalar; o usuário digita a senha definida no dev mode da TV e ela fica salva apenas no `localStorage` dele (`miragem.digestPass`) — o app não tem senha padrão.
- **Instalar Miragem**:
  - **ParseJSON UAF / dev sideload** (TVs sem Ginga ou com dev mode): `POST /plugin_install` multipart (`mysubmit=Install` + `archive=@miragem-roku.zip`) com Digest MD5 em JS puro, parse da resposta (`Application Received`, `Invalid action`, `Compilation Failed`, `Check for Update`), verificação `/query/apps` (`id=dev`) e `POST /launch/dev`, acompanhando o manager até `root=true`. O ZIP padrão vai embutido (`www/resources/miragem-roku.zip`, md5 `00b380036951806a7f562541c56752c1`, app `Miragem 1.2.0`); dá para escolher outro ZIP ou baixar/atualizar do GitHub. Há botão **dry-run** que testa o Digest sem enviar o ZIP.
  - **Ginga / DTV Play** (fluxo existente preservado): guia com passos, cópia dos passos, e no app de PC: verificar repo local, iniciar `tools/start_servers.sh` e abrir `app/installer.html`. No celular fica o guia + botão de abrir a issue/URLs.
- **Assistente de primeira vez (6 passos)**: boas-vindas → ativar dev mode na TV (sequência do controle e senha definida pelo usuário, sem senha padrão) → conectar (IP + scan LAN + senha obrigatória) → instalar/atualizar app Miragem no slot dev (versão instalada vs embutida `1.2.0`, Digest, `/query/apps`, `/launch/dev`) → verificar suporte → concluir e entrar no **Manager**. No retorno (não é primeira vez) abre uma tela simples pedindo IP + senha (campo vazio/obrigatório) → conecta direto no Manager. Botão **Refazer passo a passo / Assistente** no Manager (com confirmação) reabre o wizard do início.
- **Suporte e port automático**: comparando OS/build/modelo com `kernels.json`/`brightscript_targets.json`, mostra “TV compatível · root direto suportado” com a instrução de abrir o app Miragem e aplicar o root (ParseJSON UAF), ou — quando o kernel ainda não está validado — explica que **o Miragem funciona nesta TV** (uid 501), coleta automaticamente via `u501sh` 2223 + dump MTD somente leitura, analisa kernel/ELF/uImage/gzip e prepara `kernels.generated.json` + `port-report.json`. **Nunca executa GhostLock com offsets errados**; só relança o app/retry quando o alvo é conhecido/validado em `kernels.json`; caso contrário mostra “port preparado; falta validar/gerar payload” e oferece exportar/enviar ao GitHub.
- **Atualizações**: o Manager (e o wizard) detecta app Miragem ausente/desatualizado no slot dev e oferece **Atualizar app Miragem** via portal Digest (com verificação de versão e lançamento opcional); o Studio consulta `releases/latest` do GitHub (silencioso offline/rate-limit) e mostra banner/aviso de nova versão com **Baixar atualização** (abre o asset adequado para Windows/Android/macOS/Linux via `openExternal`).
- **Tema e marca oficiais**: UI clara/aconchegante do Miragem (creme, rosa-lilás, azul acinzentado; `#372a40`, `#4b3a55`, `#2f7d5b`, `#a3505f`, `#8a6a2f`) em vez de roxo; wordmark oficial `miragem` em minúsculas (script) no header/sidebar/wizard, favicon/ícones/splash derivados de `assets/logo.png` (sem recorte que corte a palavra e sem “M” gerado).
- **Manager**: cards de root/superroot/grsec, abrir UI `http://TV:8090/`, sysinfo/diagnóstico, teclado ECP (`/keypress/<Key>`), launch de app e lista de apps (`/query/apps`).
- **Kernel/Offsets**:
  - Coleta via **u501sh TCP 2223** (`PING/ID/STAT/GET/HEAD/READCHUNK/EXEC/PUT/QUIT`): `/proc/kallsyms` (endereços completos/zero), `/proc/version`, `/etc/build-info`, `/etc/BUILD_PLID`, `/proc/cmdline`, `/proc/mtd`, `/proc/self/maps`, libs opcionais. `EXEC` tem allowlist somente-leitura e `PUT` só aceita `/tmp/` (nunca MTD/NVRAM/sistema).
  - **Dump MTD somente leitura** em chunks via `READCHUNK`, com progresso e cancelamento (nunca escreve/flasha).
  - **Análise de arquivo local** (`update.roku`, `vmlinux`, `uImage`, `zImage`, `gzip`, `xz`, `System.map`/kallsyms): ELF32/64 ARM (seções, symbol table, símbolos do exploit), uImage com validação de magic + **CRC do header e dos dados** + gzip interno, zImage ARM (`0x016f2818` + gzip interno com Linux banner/ELF), gzip via `fflate`, xz via ferramenta do PC, detecção de SquashFS/UBI/cramfs. Rejeita falsos positivos (magic sem CRC válido, gzip sem kernel). No PC usa opcionalmente `binwalk`/`unsquashfs`/`xz`.
  - **Rascunho `kernels.draft.json`** no schema de `kernels.json`: símbolos derivados viram offsets; o que não é derivável de kallsyms (símbolos de dados, offsets de struct e bloco `superroot`/grsec) fica `TODO` explícito. Valida contra alvos conhecidos (ex.: H536X 15.0.4.5537 → kernel 4.9.118 + `_stext=0x80100000`, `rb_erase=0x802ea430`, `current_chrooted=0x801e86c8`).
- **Sem senha padrão**: nenhuma senha de portal/TV é embutida no código, docs ou testes; testes usam senha fictícia de fixture.
- **Enviar pro GitHub**: issue ou PR via REST API com `kernels.draft.json`, `report.md` e `collect.log` redigidos (sem firmware/dumps/chaves/serial/MAC/IP/token). **Dry-run** simula sem rede; sem token gera URL de issue pré-preenchida e pacote para baixar. Token fica no `safeStorage` (PC) / SharedPreferences privado (Android) e nunca é logado.
- **Idiomas**: **PT-BR, EN, ES** em toda a UI (seletor no rodapé da sidebar, persistido em `miragem.lang`, detecção inicial por `navigator.language`/sistema com fallback PT-BR; 1040 chaves consistentes nos 3 idiomas, plural com `tn()` e interpolação `{vars}`).

## Arquitetura (mesmo codebase)

```
studio/
  www/                     frontend + núcleo compartilhado (roda em Electron e WebView Android)
    index.html, styles.css, app.js, native.js
    core/                  ES modules puros (sem APIs Node/DOM): bytes/MD5/CRC32, digest, multipart, http, ecp,
                           portal, discovery, manager, u501, kernels, binary, github, guides, i18n,
                           updates (releases/update app/suporte), onboarding (wizard), autoport (plano/retry seguro)
    core/locales/          pt-BR.js, en.js, es.js
    resources/             miragem-roku.zip (embutido), kernels.json, brightscript_targets.json
    vendor/fflate.js       vendor ESM do fflate (importmap)
  electron/                PC: main.mjs, preload.cjs, node-io.mjs (HTTP(S), TCP, scan, arquivos, xz/PC tools)
  android/                 projeto Capacitor Android + plugin Java MiragemNativePlugin
  scripts/                 prepare-web.mjs, run-tests.mjs (runner cross-platform), test-tv.mjs, make-icons.py
  tests/                   node scripts/run-tests.mjs (tests/*.test.mjs; 50 testes; test-tv e' manual)
  capacitor.config.json, package.json
```

O `native.js` escolhe o transporte: **Electron** (`window.MiragemNative` via IPC/preload) → **Android** (`window.Capacitor.Plugins.MiragemNative`, plugin Java) → **Web fallback** (fetch/download; sem TCP/scan nativo). O plugin Android oferece HTTP sem CORS, TCP persistente, scan LAN, salvar arquivos em Downloads (MediaStore) e segredos; no PC o `node-io` implementa o mesmo contrato.

## Rodar / testar

```sh
cd studio
npm ci
node scripts/prepare-web.mjs     # sincroniza www/resources, assets e vendor/fflate.js
npm test                         # node scripts/run-tests.mjs (tests/*.test.mjs; 50 testes; nunca roda test-tv)
npm start                        # Electron em dev (PC)
```

> Em npm 11 (Windows) o binário do Electron pode não ser baixado automaticamente por `install-scripts`: rode `node node_modules/electron/install.js` (ou `npm run ensure:electron`) antes de `npm start`/build.

### Build PC

```sh
# Windows (na máquina de build):
npm run build:win                # electron-builder --win dir -> dist/win-unpacked
npm run dist:win                 # instalador NSIS -> dist/Miragem-Studio-1.0.2-win-x64.exe
# portátil: Compress-Archive de dist/win-unpacked -> Miragem-Studio-1.0.2-win-x64-portable.zip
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

`apps/miragem-roku/dist/miragem-roku.zip` é ignorado pelo `.gitignore` raiz (`*.zip`), então **`studio/www/resources/miragem-roku.zip` (≈2.4 MB / 2.514.963 bytes, app Miragem 1.2.0, md5 `00b380036951806a7f562541c56752c1`) precisa ser versionado** — o `.gitignore` raiz tem a exceção `!studio/www/resources/miragem-roku.zip`. Em clone limpo, `prepare-web.mjs` mantém essa cópia versionada se a origem em `apps/` não existir; quando a origem existe, atualiza a cópia. O mesmo vale para `kernels.json`, `brightscript_targets.json`, assets e `vendor/fflate.js` (todos versionados em `www/`). Nunca versione `node_modules`, `dist`, caches Gradle/Android ou `.gradle`/`build`.

### Release 1.0.2 (build Windows validado)
- `E:\MiragemStudio\studio\dist\Miragem-Studio-1.0.2-win-x64.exe` — 124.646.812 B, SHA256 `bf96f61ed46612a7d08bba13d0097eec1377d4310a884b63d64c17ea47adc072`
- `E:\MiragemStudio\dist-export\Miragem-Studio-1.0.2-win-x64-portable.zip` — 161.883.047 B, SHA256 `26ac707bae99b06709a570782235555e7ea99b4471cb0599e1514b1512674b10`
- Cópias no Linux: `/home/teogabriel/roku-2/release-v1.0.2/` (mesmos nomes/SHA256).
- `app.asar` confere: versão 1.0.2, `miragem-roku.zip` md5 `00b380...`, logos oficiais, tema claro, wizard, i18n e sem senha hardcoded.

## Teste read-only na TV

```sh
node scripts/test-tv.mjs --host 192.168.18.76 --password '<senha-do-portal-dev>' [--lang pt-BR|en|es] [--json]
# ou: ROKU_PORTAL_PASS='<senha-do-portal-dev>' node scripts/test-tv.mjs --host 192.168.18.76
```

Só faz leituras/GETs (ECP, portal com Digest, manager se ativo) e teste de portas; nunca instala, não envia `/launch`, teclas, root ou reboot. A senha do portal dev é definida pelo usuário no dev mode da TV e **não tem valor padrão no app**: informe em `--password` ou `ROKU_PORTAL_PASS` (sem ela o teste pula o Digest/portal e avisa no relatório). TV de referência: H536X / Philco PTV24G5YR2CP, Roku OS 15.0.4.5537 (build `G1G.04E05537A`), kernel 4.9.118, manager 8090/root/superroot ativos (por boot).

## Documentação

- [`docs/STUDIO.md`](../docs/STUDIO.md) — arquitetura, protocolos, análise de kernel, i18n, build, limitações.
- [`docs/PORTING.md`](../docs/PORTING.md), [`docs/KERNELS.md`](../docs/KERNELS.md), [`docs/INSTALL.md`](../docs/INSTALL.md) — port e instalação do Miragem.
- Relatório de desenvolvimento: `brightscript-re/STUDIO-APP-CONT.md`.
