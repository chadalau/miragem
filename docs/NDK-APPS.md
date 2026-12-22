# Apps NDK da Loja Miragem — Miragem NDK (YouTube: usar Playlet)

Status: **Miragem NDK validado ao vivo na TV** (H536X `192.168.18.76`,
Roku OS 15.0.4.5537, root+superroot `F=0 L=0 M=0`, 2026-12-17), sem
DRM/Widevine, assinatura/JWT, firmware/flash ou reboot. Pacote
`store/packages/miragem-ndk.zip`: 2 293 189 B, 21 arquivos, md5
`19a58726c1b02faa8fc70fd2e07d49f7`. **Decisão do dono (2026-12-17):** o
Miragem NDK não é mais auto-instalado pelo bootstrap — a instalação é manual
pela Loja/Apps ou `tools/apps.sh install miragem` (se houver `.meta`, o
bootstrap reaplica no próximo start); sem isso ele não entra no boot.

## 0. Método completo (NDK sem `dev`)

O passo a passo técnico do que fez o NDK rodar em slot oculto — retag em
memória, vtable fake do AuthToken (`hasPerm` → `0x4113c7b3`), `ndk_app_path`
pelo merge do manifesto, watcher de overlay exec e helper DirectFB com
`mmap64` — está em [`NDK-SEM-DEV.md`](NDK-SEM-DEV.md).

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
- **UI:** tela nativa com 2 entradas — `Miragem NDK` (status do
  processo/fb/uid) e `Loja / Gerenciador` (portal :8090 / `tools/apps.sh`) +
  barra de status. Textos em fonte 5x7 ampliada (escalas 3–6, sem textos de
  7/14 px), alto contraste, bordas 2–3 px e glifo `|` correto (a versão
  anterior tinha texto minúsculo que parecia borrado na TV e `?` no lugar de
  `|`).
- **Helper de vídeo (DirectFB):** `bin/miragem_display_helper` (cópia do
  `doom_display_helper`) lê o fb1 visível e copia para uma surface DirectFB 1.4
  `system=roku` (IPC Compositor layer). O binário é compilado com headers musl
  (`off_t` 64 bits) e linkado à glibc ARM; `mmap` da glibc espera `off_t`
  32 bits e retornava `EINVAL` (helper morria zumbi; a TV ficava preta mesmo
  com fb1 desenhado). A fonte/binary usam o símbolo `mmap64` da glibc;
  validado ao vivo com helper vivo e `DOOM_DISPLAY_HELPER_READY`/surface e
  layer 1280×720.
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
  (o manager escolhe/atribui o slot e cuida do pacote/DB; `remove` restaura).
  O `apps.sh` aplica o patch de **AuthToken local** (vptr → cópia da vtable
  real no buffer antigo de `bytecodeURL`, slot 2 `hasPerm` → gadget
  `0x4113c7b3`), sem GOT global nem app de sistema; `ndk_app_path` entra pelo
  merge do `manifest` no launch (`SDKLauncherSupported=0`). O campo
  `ndk_app_path` em `attr` não é mais injetado renomeando chaves.
- **Overlay de execução (sessão):** o `pkg:` FUSE é `noexec` e o diretório do
  plugin nasce `777` (grsec bloqueia exec untrusted). O `install` inicia o
  watcher root `/tmp/miragem/apps/ndk_overlay_watch.sh`, que extrai o ZIP em
  `/tmp/miragem/ndk_exec/<id>` (dirs 755), faz bind sobre `pkg:` (propaga ao
  SdkLauncher) e mantém o diretório do plugin em `775`; o `main.brs` espera
  8 s para a janela. `remove` para o watcher/desmonta/limpa. Validado ao vivo:
  `roNDK` válido, `miragem_ndk` (uid 500, ppid Application) + display/input
  helpers, UI fb1, D-pad/OK/Back/Home limpos.
- **Slot e substituição:** o app NDK é adicionado via **multi-plugin** sem
  substituir apps existentes; o slot/alvo pode ser escolhido no gerenciador
  (Loja/Apps) ou por `apps.sh install miragem <slot>` (backup/restore em
  memória). O teste do dono usou `696684`→`696684mir` (tema oculto “Hora
  mágica: Outono”); como o `.meta` persistente guarda `slot=696684`, o
  bootstrap pós-reboot reinstala nesse mesmo slot; numa instalação nova sem
  `.meta` o alvo `auto` escolhe `696778` (mesmo ID, sem sufixo `mir`); o
  `PluginAttributes`/attr json/`HomeScreenVisibleTileOrder` são restaurados no
  `remove` (incluindo o espelho dos overlays no chroot do `SdkLauncher`). O
  retag é de sessão: `after_root.sh` chama `apps.sh reapply` ao subir root e o
  app 1.2.8 chama `POST /api/apps/reapply` ao abrir no manager, reaplicando o
  registro após reboot/root novo; `app_is_applied` evita confundir o slot
  original homônimo (ex. `5534` relógio) com o app instalado.
  `PluginOrder`/`HomeScreenVisibleTileOrder` são de sessão via LinkDB (o
  bind do `plugin_view` e do `system.conf.db` é espelhado no `/nvram` do
  chroot do `SdkLauncher` para o Home/ECP enxergarem o app na hora)
  overlay; nada disso persiste no `/nvram` real.
- **Fallback de laboratório (não usado pela loja):**
  `bash apps/miragem-ndk/apply.sh apply|restore|status [slot=dev]` mantém o
  caminho antigo de overlay + GOT RAM-only no `SdkLauncher` para `dev`.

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

## 3. Catálogo da loja (`store/index.json` + `miragem-apps/index.json`)

A loja usa o modelo de catálogo de repositórios `index.json` (projeto
**miragem-apps**, sem IP local): o app Roku `Miragem 1.2.3` (aba **Loja**,
GitHub `https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`)
e a UI do gerenciador Ginga buscam o `index.json` de cada repo habilitado,
baixam o pacote e enviam para o `miragemd` antes de chamar `apps.sh install`.
No Ginga, a UI busca pelo Chromium; no app Roku, `AsyncGetToFile` →
`AsyncPostFromFile` para `POST /api/store/package/<id>`. A lista de repos fica
em `/nvram/miragem/store/repos.conf` (`GET/POST /api/store/repos`). O
`store/index.json` local do repo é o fallback offline (`/api/store`). Não há
Tweaks: o app/menu atual tem 5 abas (`Início, Sistema, Controle, Loja,
Ajustes`) e idioma automático da TV (PT/EN).

- **`miragem`** (`kind:"ndk"`, `package:"miragem-ndk.zip"`,
  `url:"packages/miragem-ndk.zip"`, `target:"auto"`): o zip fica em
  `store/packages/miragem-ndk.zip` (cópia de `apps/miragem-ndk/dist/`,
  md5 `19a58726c1b02faa8fc70fd2e07d49f7`). A instalação é **manual** pela
  Loja/Apps ou `apps.sh install miragem` (slot seguro `696778` com o mesmo ID ou
  outro disponível, sem substituir apps; `remove` restaura o slot original).
  O `miragem_bootstrap.sh` **não instala NDK automaticamente**: ele só reaplica
  apps que já tenham `/nvram/miragem/apps/<id>.meta`. O fluxo validado ao vivo
  incluiu install/remove/reinstalação + launch automático pelo watcher.
- Nenhum pacote proprietário (837/557456) é copiado para o repo/loja.

## 4. Revalidação / reprodução

1. PC: `bash apps/miragem-ndk/native/build_native.sh` e `python3 apps/miragem-ndk/package.py`;
   conferir zip (`manifest`, `bin/miragem_ndk`, helpers, `libDfb`, imagens) e
   copiar para `store/packages/miragem-ndk.zip`.
2. Com root+superroot ativos na TV:
   `ROKU_HOST=<tv> bash tools/apps.sh install miragem 696684` (ou outro slot
   oculto livre). Conferir no `/tmp/miragem/apps.log` o retag + patch do
   AuthToken + `watcher de overlay exec iniciado`.
3. Launch pela Home/ECP (`POST /launch/696684mir`) e aguardar ~8 s: conferir
   `/tmp/miragem/apps/ndk_overlay_watch.log`, processos `miragem_ndk` (uid
   500, ppid Application), `miragem_display`, `roku_input_helper`; UI fb1 via
   `tools/screen.sh shot`; D-pad muda seleção, OK atualiza toast/contador,
   Back mostra `MIRAGEM_NDK_EXIT_OK`/`EXIT_USER_NAV` e volta à Home limpa.
4. `ROKU_HOST=<tv> bash tools/apps.sh remove miragem` restaura slot/watcher e
   limpa overlays; repetir `install` + launch comprova o ciclo completo.

## 5. Follow-ups / limitações

- O ciclo pós-reboot (bootstrap automático recriando root/superroot, app,
  watcher e launch) não foi testado com reboot nesta sessão (por segurança);
  o teste ao vivo cobriu install/remove/install e launch automático com o
  watcher ativo. O fallback antigo `apply.sh` (dev/GOT) não foi reexecutado
  nesta validação.
- Se o dono quiser ad-block real no YouTube futuramente: escopo próprio
  (injeção JS/rebuild Cobalt) — hoje descartado em favor do Playlet.
- Opcional: logo PNG/ícones na UI nativa (hoje fonte 5x7 embutida) e áudio.
