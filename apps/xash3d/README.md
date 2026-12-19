# Half-Life (Xash3D FWGS + HLSDK-portable + SDL2 Roku) — app NDK

**Status: validado ao vivo na TV H536X `192.168.18.76` (Roku OS 15.0.4.5537) em
2026-12-19.** App instalado no slot oculto seguro `291714` (tema original
“Folhas tropicais”) com `runtime_id=291714mir`, título **Half-Life** v1.0.1.
Chegou ao menu principal, iniciou `New game` e rodou a intro 3D (`c0a0` →
`c0a0a` → `c0a0b` → `c0a0c`) com vídeo GLES 3.2 via SDL2 Roku/DirectFB,
áudio ALSA aberto e controle pelo celular (`/pad` e `/slice`). Ao final a TV
ficou em **HDMI1 (Xbox)**, sem processos do jogo/helper, app instalado e
listado em `/query/apps`.

Pacote: `dist/xash3d.zip` — 6.921.740 B, md5
`a44a23ea8dda89cfe3150a0b93f8a7ba`, 29 arquivos.
Instalado em `/nvram/miragem/apps/packages/xash3d.zip`; registro em
`/nvram/miragem/apps/xash3d.meta`; backup do slot em
`/nvram/miragem/apps/backups/xash3d/`.

## Abrir / usar

- **Home da TV:** tile **Half-Life** (o retag do slot `291714` →
  `291714mir` fica na memória do `Application` + overlay de sessão do
  `apps.sh`; ver “Sessão/root” abaixo). Alternativa ECP:
  `curl -X POST http://192.168.18.76:8060/launch/291714mir`.
- **Controle celular** (enquanto o jogo roda, mesma Wi-Fi):
  `http://192.168.18.76:8123/` → `/pad` (gamepad: stick esq. W/A/S/D,
  stick dir. mouse relativo, A=Espaço, B=Ctrl, X=R, Y=E, LB=Q, RB=F,
  Start/Back=Esc, LT/RT=clique direito/esquerdo) ou `/slice` (touchpad
  absoluto: toque move o mouse e clica com botão esquerdo; ótimo para o
  menu e atirar/usar). `GET /status` mostra FPS/contadores.
- **Sair:** botão Home do controle da TV ou Back do celular abre o menu do
  Half-Life (Quit). Ao sair, o helper DirectFB e o servidor 8123 encerram.
- **Slots/limpeza:** `ROKU_HOST=192.168.18.76 bash miragem-repo/tools/apps.sh remove xash3d`
  restaura o tema `291714` e remove o overlay/watcher; `Doom`/`dev`/`696778`
  não foram tocados.

## Arquitetura do pacote

```
manifest                      id=xash3d, title=Half-Life, ndk_app_path=/bin/xash3d_launcher
source/main.brs               roNDK: espera 8s -> CreateObject("roNDK") ->
                              ndk.Start("pkg:/bin/xash3d_launcher", [], [...])
components/XashErrorScene.*   tela de erro se root/superroot/roNDK ausentes
bin/xash3d_launcher           wrapper C softfp (soft-float ABI 0x5000200)
bin/xash3d                    launcher do engine Xash3D FWGS (stripped)
bin/libxash.so                engine (SDL2+GLES3compat, deps empacotadas, softfp)
bin/libref_gles3compat.so     renderer GLES 3.2 / gl2_shim
bin/libmenu.so                mainui_cpp (stb_truetype, sem freetype)
bin/filesystem_stdio.so       filesystem VFS
bin/roku_display_helper       helper DirectFB 1.4 system=roku (da SDL2 Roku)
lib/libSDL2-2.0.so.0          SDL2 Roku 2.32.11 softfp (áudio ALSA, input, remote)
libDfb/**                     DirectFB 1.4 + libdirect/fusion + system=roku
valve/cl_dlls/client_armv7l.so  HLSDK client (softfp)
valve/dlls/hl_armv7l.so         HLSDK server (softfp)
valve/extras.pk3              fontes/touch/controllerdb do engine
images/*                      ícone/splash Half-Life (Pillow)
LICENSE-hlsdk.txt             licença Valve do HLSDK
```

**Os dados do Half-Life NÃO estão neste repositório nem no ZIP/pacote**:
todos os arquivos proprietários (mapas, WADs, models, sounds, sprites, saves,
`hl-data`/`xash3d_home`) ficam fora do git e precisam estar na cópia própria
do usuário no pendrive em `/media/RW/ext1:/hl/valve` (4.246 arquivos,
516.884.662 B; `md5sum -c` validado 4246/4246 OK). O ZIP leva somente
engine/launcher/libs do HLSDK (`hl_armv7l.so`, `client_armv7l.so`),
`extras.pk3` (fontes/touch/gamecontrollerdb do engine), SDL2/DirectFB, ícones
e `LICENSE-hlsdk.txt`. Sem a cópia legal do usuário no pendrive o app falha ao
iniciar. O launcher roda o engine com:

```
xash3d -game valve -rodir /media/RW/ext1:/hl \
  -dll /pkg_/valve/dlls/hl_armv7l.so \
  -clientlib /pkg_/valve/cl_dlls/client_armv7l.so \
  -width 640 -height 480 -windowed -noavi -dev 1
```

Variáveis definidas pelo launcher: `LD_LIBRARY_PATH=/pkg_/bin:/pkg_/lib:/pkg_/libDfb:/lib:/usr/lib`,
`ROKU_DISPLAY_HELPER=/pkg_/bin/roku_display_helper`,
`ROKU_LIBDFB_DIR=/pkg_/libDfb`, `XASH3D_BASEDIR=<logdir>/xash3d_home`
(tmpfs gravável de sessão), `XASH3D_EXTRAS_PAK1=/media/RW/ext1:/hl/valve/extras.pk3`,
`ROKU_SDL_LOG_DIR=<logdir>`, `ROKU_REMOTE=1` (porta 8123).
`logdir` é `/media/miragem` quando o bind do host está ativo (ver abaixo),
senão `/tmp/miragem`.

### Por que os `.so` do HLSDK vêm do `/pkg_` e não do pendrive
O vfat do pendrive (`/media/RW/ext1:`) permite abrir/ler arquivos, mas o
`dlopen()` de `.so` a partir dele falha no kernel/Roku com
`failed to map segment from shared object` (mmap PROT_EXEC negado). Por isso
o ZIP leva `valve/dlls/hl_armv7l.so` e `valve/cl_dlls/client_armv7l.so`
(também softfp) e o launcher passa `-dll`/`-clientlib` apontando para
`/pkg_/valve/...` (tmpfs executável do overlay). Mapas, WADs, models, sons,
sprites e configs continuam sendo lidos do pendrive via `-rodir`.

### Sandbox/chroot NDK: pendrive e logs
O processo nativo roda em chroot `/tmp/plugin/<dir>` (uid 500). Nesse
chroot:
- `/media` não existe por padrão e `/tmp` é um tmpfs privado novo a cada
  launch (não é o `/tmp` do host).
- `/pkg_` é o pacote (`/tmp/miragem/ndk_exec/xash3d` via bind do
  `ndk_overlay_watch.sh` do `apps.sh`).
- `xash_mount_watch.sh` (daemon root de sessão, iniciado por `apply.sh`/à
  mão) localiza todo `/tmp/plugin/*` que contenha
  `pkg:/bin/xash3d_launcher` e faz bind mounts:
  - `/media/RW/ext1:` e `/media/ext1:` → `<dir>/media/RW/ext1:` e
    `<dir>/media/ext1:` (via symlink `/tmp/e1src`, pois `mount` busybox
    engasga com `:` no nome);
  - `/tmp/miragem` → `<dir>/media/miragem` (logs compartilhados: dentro do
    chroot o launcher escreve em `/media/miragem/xash3d.log`, que é o
    `/tmp/miragem/xash3d.log` do host; logs SDL também ficam lá);
  - `/tmp/miragem` → `<dir>/tmp/miragem` (redundância/compat).
- O daemon está rodando nesta sessão (PID atual (19206 após reaplicar apply.sh)), o que permite reabrir o
  app pelo Home mesmo que o plugin dir mude. Após **reboot** ou perda do
  root/superroot, rode (com root+superroot ativos):
  `ROKU_HOST=192.168.18.76 bash miragem-repo/apps/xash3d/apply.sh`
  — ele envia/inicia `xash_mount_watch.sh`, dá `chmod 1777 /tmp/miragem` e
  reaplica `tools/apps.sh install xash3d`.

### Sessão/root (por que precisa de `apply.sh` após reboot)
Como todo app NDK fora do canal `dev`, o `roNDK` exige root+superroot e o
retag em memória do slot (`apps.sh install`): `apps.sh` aplica o patch de
AuthToken no `Application`, cria o overlay `/nvram/plugins` (symlink para
`291714mir.zip`), o overlay de LinkDB (`PluginOrder`/`HomeScreenVisibleTileOrder`
da sessão) e o watcher de exec que extrai o ZIP em
`/tmp/miragem/ndk_exec/xash3d` e faz bind sobre `pkg:`. Isso é de sessão
(não persiste reboot); o `.meta` e o pacote em `/nvram/miragem/apps/` são
persistentes e reaplicáveis com `apps.sh install xash3d`.

## Testes realizados na TV (2026-12-19)

1. **Install:** `ROKU_HOST=192.168.18.76 bash miragem-repo/tools/apps.sh install xash3d`
   → `{"ok":true,"id":"xash3d","slot":"291714","runtime_id":"291714mir",
   "title":"Half-Life","kind":"ndk","hidden":false}`.
2. **Launch/menu:** ECP `/launch/291714mir` → app ativo `Half-Life`; log
   `Dll loaded for game "Half-Life"`, `Loading renderer: gles3compat`,
   `GL_RENDERER: Mali-G31`, `OpenGL ES 3.2 v1.r43...`, `Time to first frame:
   1.68s`, `LoadBackground: found steam background`, `mainui.cfg`; screenshot
   `evidence/01-menu-*.png` mostra o menu principal Half-Life (logo, itens
   Console/New game/Hazard course/Configuration/Load game/Multiplayer/Custom
   game/Previews/Quit, `v4490.21 (linux-armv7l build 4279)`).
3. **Input celular /slice:** POST `/state` `{"t":"slice","x":0.19,"y":0.47,"d":1}`
   + release clicou **New game**; log `Spawn Server: c0a0`, `Game started`,
   `level loaded at 1.92 sec`. `/pad` com `ly=1, rx=0.8` girou a câmera
   (diferença de 91% dos pixels vs frame anterior; `applied=40` no
   `/status`). Páginas `/`, `/pad`, `/slice` responderam HTTP 200 (22.538 B).
   `ROKU_REMOTE` servidor WS/HTTP ativo na 8123.
4. **Gameplay/transições:** intro trem `c0a0` → `c0a0a` (`c0a0toa`) →
   `c0a0b` (`c0a0tob`) → `c0a0c` (`c0a0btoc`), créditos rolando na tela
   (John Cook, Mike Harrington, Steve Theodore) e `LOADING...`; screenshots
   `evidence/02..05-*.png`. O mapa carrega em 0,3–0,7 s por transição.
5. **FPS (640×480 lógico → rect 960×720 letterbox em 1280×720):**
   SDL loop ~30–38 fps (`read_ms` glReadPixels ~9–12 ms, `convert_ms` ~3,2
   ms); helper DirectFB estável **30,4–32,0 fps** (`copy_ms` ~4,5 ms,
   `flip_ms` ~26 ms, limite `surf->Flip()` do `system=roku`); picos de queda
   para 15–18 fps durante carga de mapa/modelos.
6. **Áudio:** SDL abriu ALSA `@ 44100 Hz` (driver `alsa`) sem erro no log;
   não houve captura/escuta de áudio nesta sessão.
7. **Reabertura/Saída:** Home encerrou o jogo (porta 8123 fechou, sem
   processos `xash3d`/`roku_display_helper`; `/query/apps` manteve
   `291714mir Half-Life`); relaunch ECP abriu de novo no menu; novo Home;
   `POST /launch/tvinput.hdmi1` devolveu a TV ao Xbox (HDMI1). Estado final
   em `evidence/tv_final_state.txt`.

### Avisos não fatais observados
- `Error: game directory "valve" not exist` no primeiro init (rootdir
  gravável não tem `valve`; em seguida `-rodir` acha `/media/.../valve` e
  carrega normalmente).
- `OpenGL Error: GL_INVALID_ENUM while uploading *default [2D]` (gl2_shim),
  `Unknown command`/`hpk_maxsize is deprecated` (config.cfg antigo do HL25),
  `Localize_AddToDict(resource/mainui_english.txt)` ausente,
  `Couldn't open save/c0a0*.HL1` nas transições (autosave de sessão em
  tmpfs; o mapa seguinte carrega), `overviews/c0a0.txt` ausente (default),
  `Found walker1/2, but can't play!`.
- `-dev 1` imprime mensagens de debug/transição na tela (ex.: `CHANGE LEVEL`);
  remova `-dev`, `1` do array de args do launcher se quiser uma tela limpa.

## Limitações / pendências

- **Saves/config não persistem entre boots:** `XASH3D_BASEDIR` aponta para
  `/media/miragem/xash3d_home` (bind do `/tmp/miragem/xash3d_home` do host,
  tmpfs de sessão). O pendrive é montado para o app uid 500 como somente
  leitura (vfat uid=501 fmask=0022) e `/media/RW/ext1:` não é gravável pelo
  sandbox; `config.cfg`/`SAVE` ficam em RAM (somem no reboot).
- **Reabertura sem root/superroot:** não funciona (limitação comum dos apps
  NDK fora do `dev`). Após reboot, reative root+superroot e rode
  `apps/xash3d/apply.sh`.
- **Resolução/aspecto:** 640×480 4:3 letterboxed em 960×720 (barras pretas
  laterais de 160 px); legível e ~30 fps. 480×320/1280×720 podem ser
  testados ajustando `-width/-height` no launcher (1280×720 é mais pesado).
- **Som:** driver ALSA abre em 44,1 kHz; não foi feita verificação auditiva
  nem de sincronia; música de fundo MP3 não foi testada.
- **Português/localização:** `resource/mainui_english.txt` não existe no
  `valve/` copiado; strings do menu ficam em inglês (padrão do jogo).
- **Dados no pendrive:** se o USB for removido, o app falha ao achar
  `/media/RW/ext1:/hl/valve`. `valve/media` (61 MB) e `overviews` (21 MB)
  foram copiados integralmente; não são necessários para boot, mas o teste
  usou o conjunto completo.
- **`-dev 1`** e logs em `/tmp/miragem` (tmpfs) ocupam ~4 MB (frame) + logs;
  `sdl_roku_frame` é 640×480×4 = 3,6 MB.

## Fontes, commits e build reproduzível

Fontes usadas (clones **não** versionados neste repo nem dados do jogo):

| Projeto | Repositório | Commit |
|---|---|---|
| Xash3D FWGS | https://github.com/FWGS/xash3d-fwgs | `8bf7e770d8ca5d78392c5f7543dfbbd4a390ad3c` |
| HLSDK-portable | https://github.com/FWGS/hlsdk-portable | `b562490665c48d273f352d62228577cd003c4d92` |
| SDL2 Roku (base) | `apps/roku-sdl2` | patch `apps/roku-sdl2/patches/sdl2-roku.patch` |

Build reproduzível em `build/`:
- `build/build_arm.sh` — gera wrappers softfp/CMake toolchain e compila
  hlsdk-portable + xash3d-fwgs (`./build_arm.sh hlsdk|xash|all`);
- `build/toolchain/` — `arm-linux-gnueabihf-roku-glibc.cmake`, wrappers
  `arm-roku-*`, shims `gnu/stubs-soft.h`/`lib-names-soft.h` e linker scripts
  para a glibc 2.38 da TV em `/tmp/opencode/glibc-arm`;
- `build/check_abi.py` — valida `e_flags` soft-float (`0x5000200`),
  `GLIBC <= 2.38` e símbolos;
- `build/README.md` — notas completas de ABI, opções do waf e artefatos.

O build espera os clones `xash3d-fwgs/` e `hlsdk-portable/` nos commits acima
ao lado do script (e `SDL2_PREFIX=apps/roku-sdl2`). Licenças: HLSDK em
`LICENSE-hlsdk.txt` (Valve); Xash3D FWGS GPLv3-or-later e dependências de
terceiros conforme `build/README.md` (mbedtls, opus, vorbis, mpg123, bzip2,
freevgui etc.). Nenhum dado proprietário do Half-Life é baixado ou incluído.

## Rebuild / empacotar

```bash
# engine/HLSDK (SDL2 Roku real no prefixo):
# use um diretório de trabalho com os clones xash3d-fwgs/hlsdk-portable e
# build/ deste repo (ou /home/teogabriel/roku-2/ports/xash3d)
SDL2_PREFIX=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2 ./build_arm.sh xash

# app:
cd /home/teogabriel/roku-2/miragem-repo/apps/xash3d
# 1) copie engine/libs (stripped) para bin/, SDL2 para lib/, roku_display_helper
#    para bin/, HLSDK para valve/... (ver package.py / histórico do README)
# 2) recompile o launcher:
/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/tools/roku-cc -O2 -Wall \
    -o bin/xash3d_launcher native/xash3d_launcher.c
# 3) recrie o zip:
python3 package.py   # dist/xash3d.zip
# 4) instale/reaplique na TV (root+superroot ativos):
ROKU_HOST=192.168.18.76 bash apply.sh
```

Evidências completas em `evidence/` (`xash3d.log`, `sdl_roku.log`,
`sdl_helper.log`, `sdl_remote.log`, `status_8123.json`, frames PNG
640×480 e composições 1280×720, `tv_md5check_final.txt`, `package.txt`,
`abi_check.txt`, `tv_final_state.txt`).
