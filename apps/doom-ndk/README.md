# Doom NDK — canal dev (Roku TV H536X, OS 15.0.4.5537)

Doom de verdade (`doomgeneric` + `DOOM1.WAD` shareware 1.9, md5
`f0cefca49926d00903cf57551d901abe`) rodando como app nativo no canal **dev**
(título **Doom**, ícones/splash próprios), com:

- **Vídeo**: processo nativo renderiza 320x200 (`CMAP256`) e escreve em
  `/dev/fb1` (1280x720, 32bpp); o helper `doom_display_helper` lê a página
  visível e apresenta pela **camada DirectFB 1.4 `system=roku`** (IPC
  Compositor, `libDfb` do Ginga), que é o caminho que aparece na TV. A UI
  BrightScript/SceneGraph foi removida (`source/main.brs` só chama `roNDK`),
  pois ela cobria a camada DirectFB (causa da tela preta).
- **Controle**: `roku_input_helper` dinâmico via `libRokuNDK.so`
  (`RokuInputContext_*`): D-pad ↑/↓ anda, ←/→ gira; OK atira/confirma; Play
  usa/abre; Rewind = strafe; Forward = corre; Info = automap; Back = menu;
  Home sai e encerra tudo.
- **Áudio**: `doom_audio_helper` dinâmico toca PCM S16_LE 44.1 kHz estéreo no
  ALSA `hw:0,1` com period 2048 / buffer 8192 (`libasound.so.2`). SFX do WAD
  são mixados no Doom; **música** usa o sintetizador **Nuked OPL3** com
  `GENMIDI`/MUS do WAD (port do player OPL do Chocolate Doom; sem SDL).
- **Banner/canal**: `manifest` com título `Doom`, `images/icon_focus_*.png` e
  `images/splash_*.png`. `install_dev_channel.sh` instala o pacote como
  `/nvram/incoming/dev.zip` (com backup do dev original em
  `/nvram/miragem/backup/dev-original` e hash em `.metadata.json`).

## Uso (root ativo na 2222)

```bash
cd /home/teogabriel/roku-2
# atalho automatico: checa root (sem root -> erro claro), aplica patch se
# precisar e lanca; se ja estiver rodando apenas informa:
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/run.sh

# equivalente detalhado / reversao do overlay+patch de sessao:
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh apply dev
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh restore dev
```

Sem root/patch o `roNDK` fica invalid e o app mostra a cena
`DoomErrorScene` ("root + patch ausentes") em vez de ficar em tela preta.
`run.sh` também pode ser usado no lugar do `apply.sh` no dia a dia.
Guia geral de NDK: `docs/NDK.md`.

`apply.sh` funciona nos dois modos: com overlay de sessão (quando o slot dev
ainda é o original) ou com o Doom já instalado no slot (só reaplica o patch
GOT RAM-only do `SdkLauncher` e lança). O patch é de sessão: após reboot,
com root ativo, rode `apply.sh apply dev` para relançar; o canal dev já estará
com o pacote Doom persistido.

Instalar/restaurar o canal dev persistente:

```bash
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/install_dev_channel.sh
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/revert_dev_channel.sh
```

## Arquivos

- `manifest`, `source/main.brs` — pacote dev mínimo (sem SceneGraph).
- `bin/doom_ndk` — engine estática ARMv7 musl (doomgeneric + SFX mixer).
- `bin/doom_display_helper` — helper DirectFB (glibc ARM).
- `bin/roku_input_helper` — input NDK (glibc ARM, `libRokuNDK.so`).
- `bin/doom_audio_helper` — helper ALSA hw:0,1 (glibc ARM, libasound).
- `libDfb/` — DirectFB 1.4/direct/fusion + `systems/libdirectfb_roku.so` +
  wm (copiado do pacote Ginga da TV; uso local).
- `native/doomgeneric_roku.c` — render/HTTP debug/controle de helpers.
- `native/sound_roku.c` — mixer de SFX + pump PCM.
- `native/doomopl/` — OPL3 (`opl3.c` Nuked), fila de callbacks, parser
  MIDI/MUS e player OPL (Chocolate Doom GPLv2), com backend single-thread
  `opl_roku.c`.
- `native/roku_input_helper.c`, `native/doom_audio_helper.c`,
  `native/doom_display_helper.c`, scripts `native/build_*.sh`.
- `assets/doom1.wad` — shareware 1.9 (Uso local; não redistribuir).
- `images/`, `make_assets.py` — banner/ícones/splash.
- `apply.sh`, `install_dev_channel.sh`, `revert_dev_channel.sh`,
  `build_app.py`, `build_native.sh`; `doom_dev.zip` (pacote pronto);
  `evidence/` (screenshots/logs).

## Build

```bash
bash build_native.sh arm          # bin/doom_ndk (musl estático)
bash native/build_display_helper.sh   # requer headers DirectFB (DFB_SRC)
bash native/build_input_helper.sh     # sysroot glibc-arm
bash native/build_audio_helper.sh
python3 build_app.py              # doom_dev.zip
```

## Limitações

- Lançar pelo Home exige root ativo + patch GOT RAM-only de sessão
  (`apply.sh apply dev`); não persiste sem root.
- `/nvram/incoming/dev.zip` já está com o pacote Doom (md5 atual
  `80d03bd5fe06c4e71d2f6851023bb434`); o efeito no slot base vale após reboot
  (não testado com reboot nesta sessão). Na sessão atual o overlay de sessão
  do `apply.sh` mantém o Doom ativo; o título "Doom" foi aplicado também em
  memória no `PluginAttributes`.
- Sem save persistente entre boots (`/tmp` do plugin é tmpfs); música usa o
  OPL emulado (sem voz PCM amostrada); áudio em `hw:0,1` (period 2048/buffer
  8192).
- `evidence/` contém capturas da fase anterior (fb1 cru); a validação atual é
  via status `opl_ready=1`, `music_notes>0`, `music_peak>0`, `fps ~50-68` e
  confirmação visual na TV.
