# Doom NDK no canal dev — Roku TV H536X 15.0.4.5537 (atualizado 2026-12-17)

## Resultado atual

**Doom real** (`doomgeneric` + `DOOM1.WAD` shareware 1.9) aparece em tela cheia
na TV como canal **dev** (título **Doom**, versão 1.0.6, ícone/splash próprios),
controlado pelo controle remoto, com **SFX + música OPL** e ~50–68 fps.

- Processo nativo: `/pkg_/bin/doom_ndk`, uid 501, WAD `/pkg_/doom1.wad`.
- Status (`http://<ip-da-tv>:45679/status`, ex. `192.168.1.100`): `frames`/`fps`,
  `audio_active=1`, `audio_bytes`, `opl_ready=1`, `music_notes>0`,
  `music_peak>0`, `last_key`.
- `/query/apps`: `<app id="dev" version="1.0.6">Doom</app>`.
- Estado do dev slot: overlay de sessão (ou pacote base se reiniciado) com
  `/nvram/incoming/dev.zip` = `doom_dev.zip` md5
  `80d03bd5fe06c4e71d2f6851023bb434` (backup original em
  `/nvram/miragem/backup/dev-original`).

## Causa da tela preta e correção do vídeo

O `/dev/fb1` sempre teve os frames do Doom, mas a **UI BrightScript/SceneGraph**
do wrapper cobria a camada visível; por isso a imagem só aparecia ao sair para
Home (resto de fb1). Apps NDK reais (Ginga/Antena TV) desenham via **DirectFB
1.4 com `system=roku`** (`libdirectfb_roku.so` → `Roku::CompositorIPC`), sem UI
SceneGraph.

Correção aplicada:
- `source/main.brs` mínimo, sem `roSGScreen`/SceneGraph: `Main` espera 8 s pelo
  patch GOT, cria `roNDK` e chama `ndk.Start("pkg:/bin/doom_ndk")`.
- `bin/doom_display_helper` (ELF ARM glibc, linkado a `libdirectfb`) lê a página
  visível de `/dev/fb1` (yoffset) e copia para uma surface DirectFB 1280x720
  ARGB (`Flip` a ~40 fps). O Doom o inicia junto com input/audio; ele sai com
  `PR_SET_PDEATHSIG=SIGTERM` (e `display_stop()` manda SIGTERM no exit).
- `libDfb/` no pacote: `libdirectfb-1.4.so.2`, `libdirect-*.so`,
  `libfusion-*.so`, `directfb-1.4-2/systems/libdirectfb_roku.so` e
  `wm/libdirectfbwm_default.so` (do pacote Ginga da TV).
- `DFBARGS="module-dir=/pkg_/libDfb/directfb-1.4-2,system=roku,mode=1280x720,bg-none"`,
  `LD_LIBRARY_PATH=/pkg_/libDfb:/pkg_/lib:/lib:/usr/lib`.
- Mantida a limpeza de `/dev/fb1` no exit; Home fica limpa.

## Controle (`roku_input_helper`)

`RokuInputContext_*` via `libRokuNDK.so`; keymasks: 0x1 up, 0x2 down, 0x4 left,
0x8 right, 0x10 OK, 0x20 play, 0x40 rev, 0x80 fwd, 0x100 back, 0x200 info.
Mapa: D-pad anda/gira; OK atira/confirma; Play usa/abre; Rewind = strafe;
Forward = corre; Info = automap; Back = menu/pausa; Home sai.

## Áudio

- SFX: `roku_start_sound` lê lumps `DS*` (PCM 8-bit ~11025 Hz) e mixa em
  S16_LE 44.1 kHz estéreo; `doom_audio_helper` toca no ALSA `hw:0,1`
  (`--period-size=2048 --buffer-size=8192`, equivalente ao aplay validado pelo
  dono), via `libasound.so.2`; `LD_PRELOAD` não é usado.
- Música: `native/doomopl/` — Nuked OPL3 (`opl3.c`), fila de callbacks,
  `midifile`/`mus2mid` (MUS do WAD → MIDI temporário) e `i_oplmusic.c` do
  Chocolate Doom (GENMIDI). Backend single-thread `opl_roku.c` renderiza dentro
  de `roku_audio_pump` (sem SDL/thread), com `OPL_Init/WriteRegister/Callbacks`.
  `OPL_InitRegisters`, `GENMIDI` carregado do WAD; `opl_ready=1` observado.

## Canal dev persistente / banner

- `manifest`: `title=Doom`, `subtitle=DOOM on Roku TV via NDK`,
  `build_version=4`, `mm_icon_focus_{fhd,hd,sd}`, `splash_screen_{fhd,hd}`,
  `splash_color=#0A0505`, `ui_resolutions=fhd,hd`, `supports_input_launch=1`,
  `ndk_app_path=/bin/doom_ndk`.
- `install_dev_channel.sh`: backup de `/nvram/incoming/dev.zip*` em
  `/nvram/miragem/backup/dev-original/`; substitui `dev.zip` por
  `doom_dev.zip`; atualiza `.metadata.json` (hash md5) e `.info.md5`; vide
  `www-data:33`/644.
- `revert_dev_channel.sh`: restaura backups em `/nvram/incoming`.
- `source/main.brs` sem SceneGraph; se `roNDK` vier invalid mostra a cena
  `components/DoomErrorScene` com aviso de root+patch ausente.
- Em memória (`Application` pid 2422, `PluginAttributes` do dev): `title=Doom`,
  `subtitle=DOOM on Roku TV via NDK`, `build_version=4`,
  `splash_color=#0A0505` via patchtool (reflete em `/query/apps`); ícones/splash
  vêm do pacote overlay / `dev.zip`.
- Efeito no slot base após reboot não foi exercitado (sem reboot nesta
  sessão); `apply.sh` detecta `title=Doom` no slot e só aplica patch GOT +
  lança.

## Scripts

```bash
ROKU_HOST=192.168.1.100 bash miragem-repo/apps/doom-ndk/run.sh
ROKU_HOST=192.168.1.100 bash miragem-repo/apps/doom-ndk/apply.sh apply dev
ROKU_HOST=192.168.1.100 bash miragem-repo/apps/doom-ndk/apply.sh restore dev
ROKU_HOST=192.168.1.100 bash miragem-repo/apps/doom-ndk/install_dev_channel.sh
ROKU_HOST=192.168.1.100 bash miragem-repo/apps/doom-ndk/revert_dev_channel.sh
```

> **Loja atual (v1.0.11):** o Doom NDK também está no catálogo
> `miragem-apps/index.json` e pode ser instalado/removido pela aba **Loja** do
> app Roku `Miragem 1.2.8` ou pelo manager Ginga (`apps.sh`/`/api/apps/...`),
> com root+superroot e os helpers do `tools/install_manager.sh`
> (`patchtool`/`pluglist`; `docs/NDK-APPS.md`, `docs/BOOTSTRAP.md`). O caminho
> `dev`+`apply.sh`/patch GOT acima continua como laboratório/fallback.

`apply.sh`: se `manifest` do dev já é `title=Doom`, faz patch GOT RAM-only e
lança; se ainda é o dev original, monta overlay de sessão (copia
manifest/source/bin/libDfb/WAD/images), limpa cache, inicia `patch_both.sh`
(`SdkLauncher` GOT `0x1f3820`→`0x0004808f`, `0x1f3bac`→`0x418b96b1`) e lança.
`restore.sh` (action restore) fecha app, restaura GOT `0x00041698`, desmonta
somente o overlay `tmpfs` se existir, devolve caches e relança a entrada
(configurável por `RESTORE_INPUT`).

## Testes/evidências

- Build atual: `fps` 52–68; `opl_ready=1`, `music_notes=77`,
  `music_peak=3240` após 10 s; `audio_bytes=1.8 MB`; `audio_sounds_started=17`.
- Vídeo/controle: validados na TV em 2026-12-17 (Doom visível durante o app
  com DirectFB; Home limpa; controles por ECP/remoto).
- `evidence/` mantém capturas/logs da etapa anterior (fb1 cru) e serve de
  histórico; o teste visual atual foi confirmado pelo dono na TV.
- `/nvram/incoming/dev.zip` md5 `80d03bd5fe06c4e71d2f6851023bb434`;
  `/query/apps` dev 1.0.6 Doom.
- WAD shareware 1.9 `f0cefca49926d00903cf57551d901abe` (uso local; não
  redistribuir publicamente). OPL3/MIDI player derivado de Chocolate Doom
  (GPLv2); DirectFB/libDfb copiados do firmware da TV para interop local.

## Limitações

- Dev side-load continua exigindo root ativo + patch GOT RAM-only de sessão
  para `roNDK` (não persiste sem root). Após reboot rode `apply.sh apply dev`.
- Não foi feito reboot para validar o slot dev recém-gravado (instrução do
  dono); arquivos/metadata deixados consistentes para o próximo boot.
- Música é OPL emulado (sem áudio amostrado/CD); saves em `/tmp` do plugin não
  persistem entre sessões; sem áudio em outros devices além de `hw:0,1`.
