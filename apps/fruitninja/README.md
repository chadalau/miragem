# Fruit Ninja — Bada v1.6.1 port para Roku NDK (SDL2 Roku + GLES2/Mali)

Port do Fruit Ninja (Bada v1.6.1) para a Roku TV H536X (Roku OS 15.0.4,
ARMv7 soft-float), usando **SDL2 Roku** (`offscreen`/EGL + GLES2 em
`libmali.so.0`), apresentação lógica 480x320 via `roku_display_helper`
(DirectFB IPC Compositor layer), áudio ALSA e input pelo celular
(`/pad`/`/slice` na porta 8123).

O app está instalado e validado na TV:

| Campo | Valor |
|---|---|
| Registro | `/nvram/miragem/apps/fruitninja.meta` |
| Slot / runtime_id | `5533` / `5533` (base oculta segura; retag de sessão em RAM) |
| Título / kind | `Fruit Ninja` / `ndk` |
| Pacote persistente | `/nvram/miragem/apps/packages/fruitninja.zip` |
| ZIP da sessão | `/nvram/plugins/5533.zip` |
| Tamanho / MD5 do ZIP | `3367996` bytes / `601110fd6cda61b9273984bc5c95dab0` |
| Binário `bin/fruit-ninja` | MD5 `b9a00871ef29f0411efd328cd76f5f94` (softfp) |
| Lançar via ECP | `curl -s -X POST http://192.168.18.76:8060/launch/5533` |
| Encerrar | `curl -s -X POST http://192.168.18.76:8060/keypress/Home` |

> O runtime `5533` é um retag em memória (sessão); após reboot reative
> root+superroot e rode `ROKU_HOST=192.168.18.76 bash apps/fruitninja/apply.sh`.
> O estado persistente (`.meta`, `packages/fruitninja.zip`, backup do slot
> original em `/nvram/miragem/apps/backups/fruitninja/`) permanece.
> `/query/apps` não lista runtimes custom espelhados (mesma limitação do Quake);
> o ECP launch e a Home funcionam.

## Estrutura do app

```
apps/fruitninja/
├── manifest                     título/ícones/ndk_app_path=/bin/fruitninja_launcher
├── source/main.brs              wrapper NDK mínimo (roNDK.Start -> launcher)
├── components/FruitNinjaErrorScene.{xml,brs}  aviso se root/superroot ausentes
├── native/fruitninja_launcher.c launcher: env SDL2 Roku/ALSA/home, logs, exec
├── bin/fruitninja_launcher      launcher softfp compilado
├── bin/fruit-ninja              engine Fruit Ninja (softfp, SDL2 Roku/libmali)
├── bin/roku_display_helper      helper DirectFB system=roku
├── lib/libSDL2-2.0.so.0         runtime SDL2 Roku
├── libDfb/                      DirectFB 1.4 + libdirect/fusion/system=roku
├── fruitninja_mount_watch.sh    daemon root: bind de /media, /media/RW/ext1: e /tmp/miragem no chroot NDK
├── apply.sh                     instala/reaplica via tools/apps.sh + watcher
├── package.py                   gera dist/fruitninja.zip determinístico
├── dist/fruitninja.zip          pacote final (22 arquivos, 3367996 B)
├── source/
│   ├── main.brs                 wrapper NDK mínimo
│   ├── fruitninja-roku.patch    diff reproduzível contra o upstream (commit a77cd73)
│   ├── README.md                como aplicar o patch/buildar
│   └── tools/roku/              toolchain/build Roku (build.sh, toolchain CMake,
│                                check_abi.py, headers GLES2/EGL, README do port)
└── evidence/                    logs, screenshots e estado final
```

Fontes do port: o upstream é `https://github.com/mariotaku/FruitNinja`
(commit base `a77cd73d5ba3e2d4c45922252823f77b1b9aabc6`); as modificações
Roku estão em `source/fruitninja-roku.patch` (inclui `LicensingRoku.cpp` e
`tools/roku/**`) e em `source/tools/roku/`. O README do port em
`source/tools/roku/README.md` detalha toolchain, ABI softfp, build e smoke
headless. Nenhum dado do jogo (`FruitNinjaBada/Data`) é versionado.

Os dados do jogo **não** vão no pacote. O launcher procura
`/media/RW/ext1:/fruitninja/Data` no chroot NDK (bind mount feito pelo
`fruitninja_mount_watch.sh`), com override por `--data-dir` ou
`FN_DATA_DIR_OVERRIDE`. O dump usado é o **Bada v1.6.1 oficial** extraído em
`ports/fruitninja-data/fn161/Data` (956 arquivos/50 MB; `Bin/FruitNinja.exe`
MD5 `ab60ff54a272abed1cbd403c5dcb7c55`), copiado para o pendrive em
`/media/RW/ext1:/fruitninja/Data` (984 arquivos/26 MB em FAT32). O zip antigo
1.5.1 não é usado.

Saves e configurações ficam em `/tmp/miragem/fruitninja-home` (tmpfs de
sessão; `FruitySave.xml` e `ItemSave.xml` foram gravados no teste de
gameplay clássico — `highscore` clássico `1`). Para persistência entre boots,
use `--save-dir`/`FN_SAVE_DIR_OVERRIDE` apontando para armazenamento
persistente.

## Instalar / reaplicar

Requer root (2222) + superroot ativos:

```bash
cd /home/teogabriel/roku-2/miragem-repo
ROKU_HOST=192.168.18.76 bash apps/fruitninja/apply.sh
```

O `apply.sh` envia/inicia o watcher de mounts e chama
`tools/apps.sh install fruitninja` usando `dist/fruitninja.zip`. A instalação
é idempotente: meta, backup, ZIP persistente, plugin view e watcher de
overlay NDK são mantidos/atualizados.

**Rebuild do engine e do pacote:**

```bash
# clone limpo do upstream + patch/fontes versionadas neste repo (ver source/README.md)
git clone https://github.com/mariotaku/FruitNinja.git
cd FruitNinja && git checkout a77cd73d5ba3e2d4c45922252823f77b1b9aabc6
git apply /home/teogabriel/roku-2/miragem-repo/apps/fruitninja/source/fruitninja-roku.patch

PATH=/tmp/opencode/roku-venv/bin:$PATH Python3_EXECUTABLE=/usr/bin/python3 \
    ROKU_SDL2_PREFIX=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2 \
    bash tools/roku/build.sh
# ABI check softfp + smoke headless embutidos no build.sh
md5sum build/roku/fruit-ninja

cd /home/teogabriel/roku-2/miragem-repo/apps/fruitninja
cp -f <clone>/build/roku/fruit-ninja bin/fruit-ninja
python3 package.py        # dist/fruitninja.zip
```

## Controle e uso

- Abra `http://192.168.18.76:8123/` no celular (ou aguarde o jogo iniciar).
- `/slice` — touchpad absoluto para cortar/menu (`POST /state` com
  `{"t":"slice","x":0..1,"y":0..1,"d":0|1}`); foi assim que foram abertos
  New Game → Classic, o corte de frutas (HUD score 1) e o Retry.
- `/pad` — gamepad/teclado virtual; `b=64`/`b=1024` (Start/Back → Esc) ou
  `POST /state {"t":"key","k":"esc","d":1|0}` pausa/retoma e volta menus.
- No gameplay **ESC/Back pausa** (`PauseScreen` 0→2→3; resume 3→4→0); no
  game over ESC volta ao menu; na raiz o Back encerra pelo quit canônico.
- Para fechar com segurança use o botão **Home** do ECP; o helper DirectFB
  termina junto e a porta **8123** fecha.
- `GET /status` mostra `fps`, `frames`, `msgs`, `applied`, `slice` etc.

## Causa raiz do gargalo e o que foi corrigido

### 1) `read_ms` ~118–130 ms → 5–6 fps (config EGL/RGBA8)

O jogo não pedia explicitamente um canal alfa no contexto GL. No SDL2 Roku
(offscreen/EGL + `libmali`), a escolha de config caía em um formato
**alpha=0 / stencil=8**; nesse config o `glReadPixels(RGBA)` do
framebuffer default do `libmali` (usado pelo SDL2 Roku para apresentar o
frame lógico) levava **~118–130 ms por frame** a 480x320. Em sonda, o mesmo
readback em RGBA8 caiu para **2,85–3,55 ms**.

**Correção (no port, não no backend SDL2 Roku):**
`ports/FruitNinja/src/mainSDL.cpp`, bloco `#if defined(FRUIT_PLATFORM_ROKU)`
antes de `SDL_CreateWindow`/contexto GL:

```cpp
SDL_GL_SetAttribute(SDL_GL_RED_SIZE, 8);
SDL_GL_SetAttribute(SDL_GL_GREEN_SIZE, 8);
SDL_GL_SetAttribute(SDL_GL_BLUE_SIZE, 8);
SDL_GL_SetAttribute(SDL_GL_ALPHA_SIZE, 8);
SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 0);
```

Isso força config RGBA8888/stencil=0. O `SDL2 Roku` foi usado como está
(não foi necessário alterar o backend SDL2).

### 2) draw ~50 ms/frame → ~5–6 ms (pool de VBOs 2D)

Mesmo com o readback corrigido, a instrumentação mostrou o draw 2D/GL
custando ~50 ms/frame (o HUD `MenuButton::Draw` dominava). O `Flush2D` do
engine usava um ring VBO único com `glBufferSubData`; no Mali/Roku cada
flush (≈415/s) ficava ~1,8 ms no driver (stall de buffer ainda em uso),
somando ~0,7 s/s só de upload.

**Correção:** habilitado para Roku o caminho de **pool round-robin de VBOs
2D** que o port já tinha para webOS (`FRUIT_PLATFORM_WEBOS` →
`FRUIT_PLATFORM_WEBOS || FRUIT_PLATFORM_ROKU`), em:

- `ports/FruitNinja/src/engine/render/Renderer.cpp` (construtor do pool)
- `ports/FruitNinja/src/engine/render/Renderer.h` (`m_PoolVBO`/`kPoolVBOCount`)
- `ports/FruitNinja/src/engine/render/RendererGL.cpp` (shutdown e `Flush2D`)

Cada flush usa seu próprio VBO do pool, sem reutilizar/orfanar um buffer
que draws anteriores ainda referenciam. A instrumentação temporária de perf
foi removida.

### Por que o OSD da Roku aparece por cima

A apresentação usa o caminho normal do SDL2 Roku em modo **lógico**
(`ROKU_SDL_PRESENT_MODE=logical`): o jogo renderiza 480x320, o frame vai para
o tmpfs compartilhado e o `roku_display_helper` o escala para 1080x720
(letterbox em 1280x720) numa **camada de app do compositor DirectFB
IPC** (`system=roku`). Essa camada é uma camada de aplicativo comum; o OSD
nativo da Roku (volume/Home/avisos do sistema) é uma camada superior do
compositor da TV e portanto é desenhado **por cima** do jogo. Não é um
overlay do jogo nem corrupção: é o comportamento esperado de rodar como
app composto em vez de desenhar por cima de tudo no framebuffer.

## Desempenho medido (TV H536X)

| Etapa | Loop SDL (`sdl_roku.log`/`status`) | Apresentação helper | `read_ms` | `convert_ms` |
|---|---:|---:|---:|---:|
| Antes (config alpha=0/stencil=8) | **~5–6 fps** (≈130 ms só de readback) | ~5–6 fps | ~118–130 ms | ~2 ms |
| Só correção RGBA8 (stencil=0) | ~11,4 fps com helper (~14,9 sem helper) | ~11 fps | ~9 ms | ~2 ms |
| Final (+ pool de VBOs 2D) | **~68–76 fps** típico (mediana 70,0; picos ~100; faixa 64,7–100,9 em 90 amostras) | **~32–33 fps** (mediana 32,7; `copy_ms≈3,9`, `flip_ms≈26,5`) | **~5,5–6,2 ms** (mediana 5,91) | **~1,8 ms** (mediana 1,86) |

A sessão final relançada no slot `5533` confirmou `fps=68,5–75,9` no loop
SDL (`status /8123` `75,4`) e helper `33,1–33,3 fps`, `mode=logical`,
`480x320` → `rect=(100,0 1080x720)`, com `glReadPixels RGBA` e
`read_ms≈5,5 ms`. O teto da apresentação é o `surf->Flip()` do DirectFB
`system=roku` (~26 ms/frame), já conhecido no SDL2 Roku; o jogo em si roda
folgado acima de 60 fps.

## Testes realizados na TV

- **Boot/menu:** ECP `/launch/5533` → `active-app` `<app id="5533" ...>Fruit Ninja</app>`;
  `MainScreen 0 -> 1`, título/menu principal renderizado (`evidence/menu.png`);
  `Fruit::LoadInfo: loaded 28 fruit types from 'xml/fruitlist.xml'`.
- **Navegação `/slice`:** swipe no botão New Game abriu Mode Select
  (`evidence/mode_select.jpg`); swipe em Classic abriu o gameplay
  (`MainScreen 14 -> 17`, música `background`, `evidence/classic_slice_score.png`
  com HUD SCORE 1 e fruta na tela).
- **Corte/HUD:** lote de swipes em movimento durante o spawn acertou uma
  melancia (`Impact-Watermelon`, `Clean-Slice-1`, `Splatter-Medium-1`) e o HUD
  subiu para **1**; ao fim, `New-best-score` e tela de game over com score 1
  (`evidence/classic_slice_score.png`; `app_fruitninja.log`).
- **Pause/ESC:** `{"t":"key","k":"esc","d":1}` + release durante gameplay
  abriu `PauseScreen 0 -> 2 -> 3` com overlay `PAUSED` (`evidence/pause.png`);
  novo ESC fez `3 -> 4 -> 0 (RESUME_EXIT)` e voltou a lançar frutas. ESC na
  tela de game over voltou ao menu principal (`17 -> 0 -> 1`).
- **Áudio:** `Audio opened: freq=16000 ch=1 fmt=32784 samples=256`;
  `SongPlay('music-menu')`, `SongPlay('background')` e SFX/`Sword-swipe`/
  `Impact-*`; `/proc/asound/card0/pcm0p/sub0/status` = `state: RUNNING`
  (`owner_pid 5822`, `hw_ptr`/`appl_ptr` avançando). Não houve verificação
  auditiva subjetiva.
- **Saves:** `FruitySave.xml` (1545 B, `CLASSIChighscore="1"`,
  `version="1.6.1"`) e `ItemSave.xml` (297 B) criados no home do app.
- **Finalização:** Home fechou jogo+helper; `fruitninja_processes=0`, porta
  **8123 CLOSED**; `POST /launch/tvinput.hdmi1` devolveu a TV ao Xbox
  (`active-app` `tvinput.hdmi1` tipo `tvin`).
- **Integridade:** root `uid=0`, superroot `chroot_findtask=0`,
  `grsec_lock=0`; `fruitninja.meta` e ZIPs presentes; metas/MD5s de
  `doom` (`696778`/`696778mir`, `1f362d86…`), `xash3d`
  (`291714`/`291714mir`, `a44a23ea…`) e `quake`
  (`696684`/`696684mir`, `1f549df8…`) inalterados; `/nvram/plugins` com a
  view restaurada (98 entradas + `.miragem_view`) e os zips `5533.zip`,
  `696684mir.zip`, `696778mir.zip`, `291714mir.zip` com MD5 conferido.
  Sem reboot, sem flash, sem commit/push.

## Limitações / observações

- **Sessão:** retag do slot (`5533`), watcher de mounts, `/tmp/miragem` e
  saves são de sessão (RAM). Após reboot, reative root+superroot e rode
  `apps/fruitninja/apply.sh`.
- **Dados no USB:** o jogo exige `/media/RW/ext1:/fruitninja/Data` com o Data
  do Bada v1.6.1; sem o pendrive/mount o launcher falha com mensagem clara.
- **Slot `5533`:** slot oculto seguro originalmente de um screensaver
  (“Relógio digital”), cujo ZIP original está preservado no backup
  `/nvram/miragem/apps/backups/fruitninja/`; o retag é só em memória, como
  nos demais apps NDK do gerenciador.
- **`/query/apps`:** não lista o runtime custom espelhado (mesma limitação do
  Quake); launch por ECP `/launch/5533` e tile na Home funcionam.
- **Teto de apresentação:** o helper DirectFB `system=roku` limita o flip a
  ~32–33 fps (~26 ms), embora o loop do jogo rode 65–100 fps.
- **OSD Roku:** aparece por cima por ser camada do compositor do sistema
  acima da camada do app (modo lógico + helper), ver seção acima.
- **Logs antigos:** as evidências de gameplay em `evidence/app_*`,
  `classic_slice_score.*`, `pause.*`, `menu.png` e `mode_select.jpg` foram
  coletadas com o mesmo ZIP (`md5 601110…`) na primeira instalação de sessão
  (`679856mir`); depois o bootstrap externo restaurou o plugin view, o app
  foi reinstalado no slot seguro `5533` com o mesmo pacote e revalidado em
  `evidence/final_runtime_check.txt` (`fps=75,4`, helper `33,3 fps`).

## Evidências (`evidence/`)

- `SUMMARY.md` — resumo limpo de causa raiz, FPS, instalação e estado final.
- `menu.png`, `mode_select.jpg`, `classic_slice_score.png/.jpg`,
  `pause.png/.jpg` — capturas do frame lógico 480x320 do app instalado.
- `app_fruitninja.log`, `app_sdl_roku.log`, `app_sdl_helper.log`,
  `app_sdl_remote.log` — logs da sessão de gameplay/ESC/áudio/FPS.
- `final_runtime_check.txt`, `status_8123_final.json` — checagem do runtime
  final (`5533`), estatísticas SDL/helper/áudio e status 8123.
- `final_state.txt` — estado final da TV (HDMI1, 8123 fechada, root/superroot,
  metas/MD5s, view de plugins).
- `install_apply.log`, `install_update.log`, `install_final_reapply.log`,
  `post_install_status.json` — histórico de instalação/reaplicação.
- `direct/` — evidências históricas da validação direta **antes** da
  otimização (menu, Mode Select, Classic, game over, pause, logs SDL do
  período 4–6 fps; mantidas apenas como referência de regressão funcional).
