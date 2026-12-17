# Apps NDK da Loja Miragem — Miragem NDK (YouTube: usar Playlet)

Status: **Miragem NDK construído e empacotado localmente; sem escrita/
instalação na TV nesta etapa.** A TV foi apenas inspecionada em modo leitura
(2026-12-17, root+superroot ativos). Teste ao vivo fica para o dono após
revisão. Escopo: sem DRM/Widevine, sem assinatura/JWT, sem firmware/flash ou
reboot.

## 1. Miragem NDK (`apps/miragem-ndk/`)

App nativo ARMv7 (musl estático) no padrão provado do Doom NDK, com wrapper
BrightScript mínimo (`source/main.brs`: espera 8 s → `CreateObject("roNDK")`
→ `ndk.Start("pkg:/bin/miragem_ndk")`, sem SceneGraph no caminho normal; se
`roNDK` vier invalid mostra `MiragemErrorScene`).

- **Render:** `native/miragem_ndk.c` desenha 1280x720 ARGB nas duas páginas do
  `/dev/fb1`; `bin/miragem_display_helper` (cópia do `doom_display_helper`)
  apresenta pela camada **DirectFB 1.4 `system=roku`** com `libDfb/` do Ginga
  (`DFBARGS`/`LD_LIBRARY_PATH` iguais ao Doom).
- **Input:** `bin/roku_input_helper` (reaproveitado do doom-ndk, `libRokuNDK`
  `RokuInputContext_*`): Cima/Baixo/Esq/Dir navega, OK/Play confirma, Info
  mostra dica, Back encerra, Home é do sistema. No exit mata helpers, limpa
  fb1 (duas páginas) e solta o DirectFB.
- **UI:** tela nativa simples com 2 entradas — `Miragem NDK` (status do
  processo/fb/uid) e `Loja / Gerenciador` (portal :8090 / `tools/apps.sh`) +
  barra de status.
- **Manifest:** `id=miragem`, `title=Miragem`, ícones/splash de
  `apps/miragem-roku/images`, `ndk_app_path=/bin/miragem_ndk`.
- **Build/pacote (PC):**
  ```sh
  cd apps/miragem-ndk
  bash native/build_native.sh   # gcc musl ARM -> bin/miragem_ndk (~67 KB, ELF ARM static)
  python3 package.py            # dist/miragem-ndk.zip (~2.29 MB, 21 arquivos)
  ```
  `package.py` reusa `apps/doom-ndk/bin/{doom_display_helper,roku_input_helper}`,
  `apps/doom-ndk/libDfb/**` e imagens/config de `apps/miragem-roku`.
- **Instalação pela Loja/Apps:** `ROKU_HOST=<tv> bash tools/apps.sh install miragem [slot]`
  (o manager escolhe/atribui o slot e cuida do pacote/DB). Fallback de
  laboratório por sessão: `bash apps/miragem-ndk/apply.sh apply|restore|status [slot=dev]`
  (overlay `bind` em `pkg:` + patch GOT RAM-only no `SdkLauncher`
  `0x1f3820`→`0x0004808f`, `0x1f3bac`→`0x418b96b1`; não grava `/nvram`).
- **Slot e substituição:** o `roNDK` exige `Whitelist::allow(Feature::NDK)` e
  `m.ndk_app_path` no attr em memória; no `dev` isso depende do patch de
  sessão. Como o app NDK é adicionado via **multi-plugin** (sem substituir
  apps existentes), o slot/alvo pode ser escolhido no gerenciador (Loja/Apps)
  ou por `apps.sh install miragem <slot>` (substituição explícita só com
  backup; ex.: slot custom `696778mir` do PoC multi-plugin ou um slot NDK real
  como `282116`). O LinkDB/PluginOrder só recarrega no boot ou pelo fluxo de
  sessão do manager; o patch GOT é sempre de sessão (reaplique após reboot).

## 2. YouTube sem anúncios — descartado; usar **Playlet**

Decisão do dono (2026-12-17): **não** fazer app próprio de YouTube / não
substituir o YouTube 837 nem usar patch GOT/ELF. A TV já tem **Playlet**
(`693751`, versão `0.47.2`, via Roku Store), cliente alternativo de YouTube;
basta usar o Playlet na Home. O esqueleto `apps/youtube/` e a entrada
`youtube-adfree` do catálogo foram removidos.

Achados mantidos como referência (leitura apenas, sem copiar segredos):

| Item | Evidência |
|---|---|
| App YouTube | plugin **`837`**, versão **2.25.335** (`/nvram/plugins/837.zip`, 57 344 B, md5 `e808c47d3a3d44b6443250682e1f20bb`), `ndk_app_path=pkgevergreenlitelib:/loader_app`, `requires_widevine_drm=1` |
| Cobalt | plugin **`557456`** (`evergreenlitelib` **2.25.54**, 18 571 264 B, md5 `886fdb81cb8ba0f8f3ed718077eee239`), `ndk_app_path=/loader_app`, `no_source=1` |
| Estrutura NDK | `loader_app` (ET_EXEC não-PIE) + `libcobalt.lz4` (~33,5 MB); importa `SbPlayer*`/`SbDrm*`/`SbMedia*` |
| Ad-block | TizenTube/youtube-webos usam JS injetado no DOM do Cobalt; hooks GOT/PLT só veem TLS/player (sem URL de anúncio), o binário não tem CDP/debugger; ad-block real exigiria injeção JS/rebuild Cobalt ou MITM com CA — fora do escopo permitido (DRM/assinatura não são tocados) |

- `store/index.json` não lista app de YouTube; `notes` aponta para o Playlet
  instalado.
- Nada em `/nvram/plugins/837.zip` ou `557456.zip` foi modificado.

## 3. Catálogo da loja (`store/index.json`, modelo de repositório)

A loja segue o modelo de repositórios do Tweaks: a UI do gerenciador busca o
`index.json` de cada repo habilitado (default
`https://raw.githubusercontent.com/teogabrielofc/miragem/main/store/index.json`,
ou um `http://PC:porta/index.json` local), baixa o pacote pelo Chromium e envia
para `POST /api/store/package/<id>` antes de chamar `apps.sh install`. A lista
de repos fica em `/nvram/miragem/store/repos.conf` (`GET/POST /api/store/repos`).

- **`miragem`** (`kind:"ndk"`, `package:"miragem-ndk.zip"`,
  `url:"packages/miragem-ndk.zip"`, `target:"auto"`): o zip fica em
  `store/packages/miragem-ndk.zip` (cópia de `apps/miragem-ndk/dist/`) e é
  auto-instalado pelo `miragem_bootstrap.sh` ao iniciar o Miragem
  (`apps.sh install miragem`, slot seguro `696778`→`696778mir` ou outro
  disponível, sem substituir apps; `remove` restaura o slot original).
- Nenhum pacote proprietário (837/557456) é copiado para o repo/loja.

## 4. Teste seguro recomendado (somente quando o dono autorizar)

1. PC: `bash apps/miragem-ndk/native/build_native.sh` e `python3 apps/miragem-ndk/package.py`;
   conferir zip (`manifest`, `bin/miragem_ndk`, helpers, `libDfb`, imagens).
2. Sessão de laboratório (sem `/nvram`): `apply.sh apply dev`; aguardar ~8 s;
   conferir `miragem_ndk` (uid do app, `/pkg_/bin/miragem_ndk`), UI na TV
   (`tools/screen.sh`), navegação/OK/Back e Home limpa; `apply.sh restore dev`.
3. Persistente/loja (multi-plugin): `tools/apps.sh install miragem <slot>` com
   backup do slot escolhido; validar Home/lista/launch e restore do manager.

## 5. Follow-ups

- Validação ao vivo do Miragem NDK e do `apply.sh` genérico (hoje só há
  validação do caminho Doom/PoC e build local do binário).
- Se o dono quiser ad-block real no YouTube futuramente: escopo próprio
  (injeção JS/rebuild Cobalt) — hoje descartado em favor do Playlet.
- Opcional: logo PNG/ícones na UI nativa (hoje fonte 5x7 embutida) e áudio.
