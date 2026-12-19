# Quake 1 (TyrQuake + SDL2 Roku GLES2) — app NDK

**Status: instalado, executado e validado ao vivo na TV H536X
`192.168.18.76` (Roku OS 15.0.4.5537) em 2026-12-19.** Slot oculto seguro
**`696684`** (tema “Hora mágica: Outono”, restaurado no remove) retagado para
**`runtime_id=696684mir`**, título **Quake** v1.0.1. O jogo abriu o menu
principal, iniciou `New Game` e renderizou o mapa **`start`** em 3D (640x480
lógico → 960x720 letterbox em 1280x720 na TV) via GLES 3.2 Mali-G31, com
áudio ALSA aberto, input `/pad` (menu, andar, olhar, atirar) e ~31–32 fps no
helper DirectFB / ~41–65 fps no loop SDL. Ao final a TV foi restaurada para
**`tvinput.hdmi1` (Xbox)**, sem processos Quake/helper e com a porta 8123
fechada. Nenhum reboot/flash foi feito; Doom (`dev`/696778) e Xash3D
(`291714mir`) foram preservados.

> **Observação sobre `/query/apps` / Home:** o app está registrado em
> `/nvram/miragem/apps/quake.meta`, presente no vetor `Plugins` da
> `Application` (`pluglist`: `696684mir`) e responde em
> `/query/active-app` (`id="696684mir" ... >Quake`), e
> `POST /launch/696684mir` funciona. Porém o endpoint `/query/apps` desta TV
> continuou retornando **10 entradas** (8 nativas + `291714mir Half-Life` +
> `dev Doom`) sem incluir `696684mir`, e a grade “Apps e entradas” da Home
> mostra **9 de 9 itens** (terminando no tile `Doom (dev)`). O `HomeScreenVisibleTileOrder`
> do LinkDB foi limpo de entradas antigas e contém
> `...,291714mir,696684mir,dev,...`, mas a Home/ECP não passou a listar o
> terceiro app custom nesta sessão. Não removemos/alteramos Doom nem Xash
> para forçar espaço. **Abrir o Quake por ECP/gerenciador:**
> `curl -X POST http://192.168.18.76:8060/launch/696684mir` (ou
> `tools/apps.sh`/gerenciador). O pacote e o registro estão persistentes em
> `/nvram/miragem/apps/`; após reboot, reative root+superroot e rode
> `apply.sh` (o retag/overlay são de sessão).

Pacote: `dist/quake.zip` — **11.887.736 B**, md5
`1f549df8228c45bcc88770f2f345e282`, 37 arquivos. Persistido em
`/nvram/miragem/apps/packages/quake.zip`; `/nvram/plugins/696684mir.zip`
(cópia na view da sessão) restaurado ao final. Backup do slot original em
`/nvram/miragem/apps/backups/quake/`.

## Arquitetura do pacote

```
manifest                      id=quake, title=Quake, ndk_app_path=/bin/quake_launcher
source/main.brs               espera 8s -> roNDK -> ndk.Start("pkg:/bin/quake_launcher", ...)
components/QuakeErrorScene.*  tela de erro se roNDK inválido (sem root/superroot)
bin/quake_launcher            wrapper C softfp (e_flags 0x5000200)
bin/quake                     TyrQuake 0.71 software renderer + presenter GLES2 (542 KB)
bin/roku_display_helper       helper DirectFB 1.4 system=roku (SDL2 Roku)
lib/libSDL2-2.0.so.0          SDL2 Roku softfp (ALSA/input/remote/EGL offscreen)
libDfb/**                     DirectFB 1.4 + libdirect/fusion + system=roku
images/{icon_focus_*,splash_*}.png  ícones/splash (PIL, screenshot shareware)
data/id1/pak0.pak             Quake Shareware v1.06 (id Software, 18.689.235 B)
data/id1/autoexec.cfg         binds /pad, m_freelook 1, 640x480/scale 2
data/ID-SHAREWARE-LICENSE/**  licenças originais + SOURCE/SHA256
data/LICENSES/**              GPLv2 (TyrQuake) + zlib (SDL2) + README
data/tyrquake-roku.patch      diff contra sezero/tyrquake e3a1675
LICENSES.md
```

`package.py` recria `dist/quake.zip` de forma determinística; `native/quake_launcher.c`
compila com `/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/tools/roku-cc`
(softfp). O launcher:

1. resolve `bindir=/pkg_/bin` e `appdir=/pkg_` (ou o pai de `bin/` fora do NDK);
2. procura `/media/miragem` (bind do `/tmp/miragem` do host via
   `quake_mount_watch.sh`), esperando até ~3s no chroot NDK; fallback
   `/tmp/miragem`/`/tmp`; abre `<logdir>/quake.log` (stdout+stderr line-buffered);
3. cria `userdir=<logdir>/quake-home/id1` e exporta `HOME`,
   `TYRQUAKE_USERDIR`, `TYRQUAKE_BASEDIR` (default `<appdir>/data`),
   `LD_LIBRARY_PATH`, `ROKU_DISPLAY_HELPER`, `ROKU_LIBDFB_DIR`,
   `ROKU_SDL_LOG_DIR`, `ROKU_SDL_PRESENT_MODE=logical`, `ROKU_SDL_SCALE=fit`,
   `ROKU_SDL_READ_BGRA=0`, `ROKU_SDL_HELPER=1`, `ROKU_REMOTE=1`,
   `ROKU_REMOTE_PORT=8123`, `ROKU_ALSA_DEVICE=hw:0,1`, `AUDIODEV=hw:0,1`;
4. executa `/pkg_/bin/quake -basedir /pkg_/data -condebug` (o `-condebug`
   grava `qconsole.log` no `userdir/id1`).

`quake_mount_watch.sh` (daemon root de sessão, iniciado por `apply.sh`) faz
bind de `/tmp/miragem` do host em `<plugin_dir>/media/miragem` (e
`<plugin_dir>/tmp/miragem`). O overlay watcher do `apps.sh` reseta
`/tmp/miragem` para 755; por isso `apply.sh` refaz `chmod 1777 /tmp/miragem`
e `chmod 777 /tmp/miragem/quake-home` **depois** do `apps.sh install`.

### Fontes/build versionados

`build_arm.sh` e `tools/` (wrappers `roku-cc`/`roku-strip`, `check_abi.py`,
`pack_ndk.sh`, `test_host.sh`, templates em `tools/tv/`) estão neste app;
o patch Roku contra o upstream `sezero/tyrquake` commit `e3a1675` está em
`data/tyrquake-roku.patch` e as licenças em `data/LICENSES/` e
`data/ID-SHAREWARE-LICENSE/`. Para rebuildar, clone o TyrQuake no commit
`e3a1675` em `tyrquake/` e rode `./build_arm.sh` (o pacote final usa
`package.py`). O Quake shareware v1.06 (`data/id1/pak0.pak`, Episódio 1
completo) é redistribuível sob a licença id Software incluída em
`data/ID-SHAREWARE-LICENSE/`.

## Instalar / aplicar / empacotar (reprodução)

```bash
cd /home/teogabriel/roku-2/miragem-repo/apps/quake
# (se mudar fontes do launcher)
/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/tools/roku-cc -O2 -Wall \
    -o bin/quake_launcher native/quake_launcher.c
python3 package.py                      # gera dist/quake.zip

# instala/reaplica: inicia watcher de mounts + apps.sh install quake 696684
ROKU_HOST=192.168.18.76 bash apply.sh 696684

# remover (restaura o tema 696684 e o registro):
ROKU_HOST=192.168.18.76 bash tools/apps.sh remove quake
```

Resultado do install: `{"ok":true,"id":"quake","slot":"696684",
"runtime_id":"696684mir","title":"Quake","kind":"ndk","hidden":false}`;
meta em `/nvram/miragem/apps/quake.meta` com `md5=1f549df8228c45bcc88770f2f345e282`.

### Executar / abrir

```bash
# ECP (única via que abriu Quake nesta sessão; ver observação /query/apps)
curl -s -X POST http://192.168.18.76:8060/launch/696684mir

# logs/estado enquanto roda:
curl -s http://192.168.18.76:8123/status
# http://192.168.18.76:8123/  -> /pad (gamepad) ou /slice
```

Para encerrar: botão Home do ECP (`POST /keypress/Home`) ou Back/Start do
`/pad` → menu → Quit (o menu Quit pede a tecla `Y`, que o `/pad` não tem;
use Home). Ao sair, o helper DirectFB encerra e a 8123 fecha; os logs ficam
em `/tmp/miragem/quake*.log`, `/tmp/miragem/quake-home/id1/qconsole.log`,
`sdl_roku.log`, `sdl_remote.log`, `sdl_helper.log` e `sdl_roku_frame`.

## Resultados reais na TV (2026-12-19)

1. **Install/registro:** meta criado em `/nvram/miragem/apps/quake.meta`
   (`slot=696684`, `runtime_id=696684mir`, `title=Quake`, `kind=ndk`,
   `md5=1f549df8228c45bcc88770f2f345e282`). `active-app` durante o jogo:
   `<app id="696684mir" type="appl" version="1.0.1" ui-location="696684mir">Quake</app>`.
   `/query/apps` ficou sem `696684mir` (ver quadro no topo); Doom `dev` e
   Half-Life `291714mir` continuam listados e intactos.
2. **Boot/menu:** ECP `/launch/696684mir`; log `QUAKE_LAUNCHER_START pid=24956
   uid=500 appdir=/pkg_ basedir=/pkg_/data userdir=/media/miragem/quake-home
   logdir=/media/miragem`; `GL vendor=ARM renderer=Mali-G31 version=OpenGL ES
   3.2 v1.r43p0-01eac0...`; `window logical=640x480 render_scale=2`; helper
   `ROKU_DISPLAY_HELPER_READY`; remote `PHONE_REMOTE_LISTEN port=8123`.
   Capturas: `evidence/tv_final_menu_1280x720.png` (TV), `final_frame_menu_640x480.png`;
   o menu principal Quake (logo/versão 0.71, Single Player/Multiplayer/Options/Help/Quit)
   renderiza no centro 960x720 com barras pretas laterais.
3. **Input `/pad` (HTTP `POST /state` na porta 8123):**
   - `b=64` (Start→Esc) abriu o menu; `b=1` (A→Space, remapeado para Enter no
     menu) abriu Single Player e depois New Game (o jogo inicia direto em
     `start`, skill médio).
   - `ly=-1` (stick esquerdo para baixo → S → DownArrow no menu) 4 vezes
     levou o cursor de Single Player até Quit; `b=1` abriu a confirmação
     “UM, ASMODEUS DISLIKES HIS CHILDREN TRYING TO QUIT... PRESS Y...” (o
     `/pad` não tem Y; saída pelo Home).
   - `qconsole.log`: `DEBUG: SpawnServer: start`, `Programs occupy 403K`,
     `Server spawned.`, `Client LOCAL connected`, `Introduction`,
     `CL_SignonReply: 1..4`. `status` cresceu `applied` conforme eventos.
   - **Olhar (stick direito):** `rx=1` por 800 ms → 41 eventos aplicados;
     frame antes/depois diferiu em **79,9% dos pixels** (mean_abs_diff 11,12).
     Capturas `evidence/frame_06_after_look_640x480.png` etc.
   - **Andar (stick esquerdo):** `ly=1` por 600 ms → 72,6% dos pixels mudaram
     (mean 9,35).
   - **Atirar (RT):** `b=512` (bit9 → mouse esquerdo → `+attack`) por 250 ms
     → munição do HUD **25 → 24**.
4. **Áudio:** `qconsole.log`: `Sound Initialized: 16 bits @ 44100Hz`;
   `quake.log`: `[sndpcm.pl.set.period.cb] SetPeiodCallback in use`; ALSA
   `/proc/asound/card0/pcm0p/sub0`: `state: RUNNING`, `format: S16_LE`,
   `channels: 2`, `period_size: 1536`, `buffer_size: 3840` (hw rate 48000
   via serviço de áudio Roku, owner_pid 5822). Não houve escuta/captura
   subjetiva; é evidência de abertura/streaming ALSA.
5. **Desempenho:** `sdl_roku.log` 41–65 fps (típico 41–53 fps com
   `read_ms≈6,8–7,2`, `convert_ms≈3,2–3,4`, lógica 640x480);
   `sdl_helper.log` estável **31,5–32,5 fps** (`copy_ms≈4,6–4,9`,
   `flip_ms≈25,7–26,4`, rect `(160,0 960x720)`); `status /8123` ~41,3 fps em
   81 s de sessão (`frames=3465`). Memória: `quake` RSS ~51,7 MB (VmSize
   118 MB, 12 threads), `roku_display_helper` RSS ~14,3 MB. Menos que o teto
   conservador de ~20 fps estimado antes — o compositor entregou ~32 fps.
6. **Saída/limpeza:** `POST /keypress/Home` fechou Quake (sem processos
   `quake`/`roku_display_helper`, porta 8123 fechada); logs persistiram em
   `/tmp/miragem`. `POST /launch/tvinput.hdmi1` restaurou Xbox (`active-app`
   `tvinput.hdmi1`); root `uid=0`, `chroot_findtask=0`; `quake.meta` presente;
   metas/md5 de `xash3d` (`a44a...`) e `doom` (`1f36...`) inalterados;
   `/nvram/plugins` teve os symlinks originais repostos (99 entradas) +
   zips `291714mir.zip`/`696778mir.zip`/`696684mir.zip`.

### Avisos não fatais observados nos logs
- `couldn't exec video.cfg` / `couldn't exec config.cfg` na primeira execução
  (diretório de usuário novo; `autoexec.cfg` do pacote é executado).
- `DEBUG: Bad "cue " chunk length (...) in wav file ...` para vários WAVs do
  shareware (chunks `cue ` malformados; o engine segue tocando/mixando).
- `DEBUG: S_Update_: overflow` no `qconsole.log` (overflow de `known_sfx`,
  cosmético).
- O `qconsole` inclui linhas `DEBUG:` porque `-condebug` registra
  `Con_DPrintf` mesmo com `developer 0`.

## Limitações / pendências

- **`/query/apps` e tile na Home:** ver quadro no topo. O app está instalado,
  registrado, lançável por ECP e ativo; não aparece na lista ECP/Home nesta
  sessão (10 apps em `/query/apps`, 9 tiles na Home; Doom+Xash ocupam os
  slots custom). Não alteramos Doom/Xash para liberar espaço. Possível
  contorno futuro: revisar o limite/ordem de `PluginOrder`/`HomeScreenVisibleTileOrder`
  ou usar o gerenciador/Loja; abrir por ECP já funciona.
- **Persistência:** retag em memória, overlay de `pkg:`, watcher
  `quake_mount_watch.sh`, `/tmp/miragem/quake-home` (config/saves) e root são
  de sessão (tmpfs). Após reboot, reative root+superroot e rode `apply.sh
  696684`; `Game saves/config.cfg` em `/tmp/miragem/quake-home/id1`.
- **Saves:** `start`/`e1m1` não foram testados via `save`/`load`; o
  shareware tem Episódio 1 completo (`e1m1`..`e1m8`), validado no host em
  `ports/quake/evidence/host_e1m1.png`.
- **Quit pelo `/pad`:** a confirmação do Quake espera a tecla `Y`, ausente no
  `/pad` (use Home/ECP ou adicione bind/remap). O resto do menu funciona.
- **Input:** `/slice` (touchpad absoluto) não foi adaptado para mirar; `/pad`
  (sticks/botões) foi validado. Sem teclado numérico no `/pad`, troca de arma
  via R/Q/F (`impulse 10`).
- **Áudio:** só SFX (TyrQuake sem música CD/OGG); o ALSA da TV reamostra para
  48000 via serviço do sistema; não houve verificação auditiva.
- **`libDfb`/`roku_display_helper`:** binários de interop local derivados do
  firmware/SDL2 Roku; termos de redistribuição incertos (ver `LICENSES.md` e
  `ports/quake/LICENSES/README.md`).

## Evidências (`evidence/`)

- `tv_final_menu_1280x720.png`, `tv_final_start_1280x720.png`,
  `final_frame_menu_640x480.png`, `final_frame_start_640x480.png` — menu e
  mapa `start` na TV/frame lógico.
- `frame_02_after_esc_640x480.png` (menu), `frame_03_after_A_640x480.png`
  (Single Player), `frame_08_after_walk_640x480.png`,
  `frame_09_after_fire_640x480.png` (munição 24), `frame_11_menu_down4_640x480.png`
  (cursor em Quit), `frame_12_quit_confirm_640x480.png`.
- `tv_screen_01.png`, `tv_home_with_quake.png`, `tv_home_row3.png`,
  `tv_home_placeholder_focus.png`.
- `final_quake.log`, `final_qconsole.log`, `final_sdl_roku.log`,
  `final_sdl_helper.log`, `final_sdl_remote.log`, `final_audio_mem.txt`,
  `status_8123_final.json`, `final_query.xml`, `final_state.txt`,
  `install_apply_696684.log`, `reapply_idempotent.log`, `pre_state.txt`.
- Cópias em `ports/quake/evidence/tv/`.
