# Guia NDK / apps nativos no canal dev (Roku OS 15.0.4.5537, H536X)

> **App da Loja Miragem (validado 2026-12-17):** o fluxo `apps.sh install
> miragem` usa retag em slot oculto + patch do AuthToken local (vtable fake,
> slot `hasPerm`) + watcher root de overlay exec (o FUSE `pkg:` é `noexec` e
> o diretório do plugin nasce `777`). O patch GOT descrito abaixo continua
> sendo o fallback de laboratório para o slot `dev`; detalhes em
> `docs/NDK-APPS.md`.


Este guia explica como o **Doom NDK** e o canal dev do Miragem foram feitos e
como montar outros apps nativos seguindo o mesmo caminho. O bloqueio não é o
root: é o **plugin manager/dev mode** (um único slot dev, classes P/K/R e
`Whitelist::allow(Feature::NDK)`). O caminho provado usa o slot `dev` com root +
superroot e um patch RAM-only de sessão no `SdkLauncher`.

> Escopo: uso local/pessoal na TV do dono, com root próprio. Não redistribuir
> WAD shareware, libs proprietárias extraídas do firmware (`libDfb`/DirectFB
> system=roku, `libRokuNDK`) nem burlar DRM/assinatura. Sem flash/update.

## 1. O que um app NDK precisa

1. **Pacote dev** (ZIP com `manifest`, `source/main.brs`, `bin/...`,
   `images/...`) instalado em `/nvram/incoming/dev.zip` (ou overlay de sessão
   via `apply.sh`).
2. **`manifest`** com `ndk_app_path=/bin/seu_bin` (o slot dev side-loaded não
   recebe `m.ndk_app_path`/flags `N` no `PluginAttributes` em memória; por isso
   o patch de whitelist é necessário).
3. **Wrapper BrightScript mínimo, sem SceneGraph**:
   `CreateObject("roNDK")` + `ndk.Start("pkg:/bin/seu_bin", args, env)`.
   `roNDK` só pode ser criado em thread MAIN/TASK. **Não crie `roSGScreen`:**
   a camada de UI BrightScript cobre a camada nativa do compositor e a tela
   fica preta (o fb1 tem imagem, mas só aparece ao sair/Home). Se `roNDK` vier
   invalid (sem root/patch), mostre uma tela de erro simples e retorne.
4. **Renderer nativo pela camada DirectFB `system=roku`** (IPC Compositor) —
   ver §2.
5. **Input** via `libRokuNDK.so` (`RokuInputContext_*`) — §3.
6. **Áudio** por ALSA `hw:0,1` (`period=2048`, `buffer=8192`) — §4.
7. **Root + patch GOT RAM-only** no `SdkLauncher` — §5.

O app Doom é a referência completa: `apps/doom-ndk/`.

## 2. Vídeo: DirectFB `system=roku` (não escrever só no /dev/fb1)

O `/dev/fb1` cru (1280x720, 32 bpp, stride 5120, double buffer `yoffset
0/720`) é coberto pela UI/compositor do Roku enquanto o app está ativo. Apps
NDK reais (Ginga/Antena TV) usam DirectFB 1.4 com o módulo
`sistemas/libdirectfb_roku.so`, que cria uma **IPC Compositor layer**.

Padrão usado no Doom:
- Processo nativo renderiza em `/dev/fb1` (1280x720) e um helper dinâmico
  `doom_display_helper` lê a página visível (`FBIOGET_VSCREENINFO.yoffset`) e
  copia para uma surface DirectFB `DSCAPS_PRIMARY` 1280x720 `DSPF_ARGB`, com
  `Lock/Unlock/Flip` (~40 fps). Alternativa: desenhar direto na surface DFB.
- `libDfb/` vai no pacote (do pacote Ginga da TV): `libdirectfb-1.4.so.2`,
  `libdirect-1.4.so.2`, `libfusion-1.4.so.2`, `directfb-1.4-2/systems/`
  `libdirectfb_roku.so` e `wm/libdirectfbwm_default.so`.
- Ambiente do helper (definido no `doomgeneric_roku.c` antes do fork/exec):
  - `LD_LIBRARY_PATH=/pkg_/libDfb:/pkg_/lib:/lib:/usr/lib`
  - `DFBARGS=module-dir=/pkg_/libDfb/directfb-1.4-2,system=roku,mode=1280x720,bg-none`
- Inicie o helper junto com o processo nativo e termine-o no exit
  (`SIGTERM` + `PR_SET_PDEATHSIG`), soltando a layer; limpe o fb no exit para
  não deixar resíduo na Home.
- Build do helper (ELF ARM glibc dinâmico, porque as libs do Roku são glibc):
  `native/build_display_helper.sh` usando headers DirectFB 1.4.2 + sysroot
  glibc-arm; o binário pronto vai em `bin/`.
- `RokuBNI_*` (`libRokuNDK.so`) existe para BrightScript Native Interface
  (`RokuBNI_init`, `createObject`, `invokeFunction`, `enableUI/disableUI`),
  mas **não** substitui a camada DirectFB para desenhar.

## 3. Input: libRokuNDK.so (`RokuInputContext_*`)

`libRokuNDK.so` no chroot do plugin exporta `RokuInputContext_create`,
`RokuInputContext_getEvent`, `RokuInputEvent_getType/getKey` etc. Como o
processo Doom é musl estático e a lib é glibc/C++, use um helper dinâmico
(`bin/roku_input_helper`) filho do processo nativo (herda chroot/uid/env),
escrevendo linhas em stdout (`E <down> <keymask>`) lidas por pipe.

Keymasks observados: `0x1` up, `0x2` down, `0x4` left, `0x8` right, `0x10`
OK/Select, `0x20` play, `0x40` rewind, `0x80` forward, `0x100` back, `0x200`
info. Home é tratado pelo sistema (encerra o app). Build:
`native/build_input_helper.sh` (crt1/crti/crtn glibc do Debian + libs do Roku).

## 4. Áudio: helper ALSA `hw:0,1`

O device funciona com `period=2048`, `buffer=8192` (mesmos parâmetros do
`aplay -D hw:0,1 --period-size=2048 --buffer-size=8192`). O Doom mixa SFX
(lumps `DS*`, PCM 8-bit ~11025 Hz) e música OPL3 em PCM S16_LE 44.1 kHz
estéreo e manda por pipe para `bin/doom_audio_helper` (dinâmico, ligado a
`libasound.so.2`, `snd_pcm_open("hw:0,1")`, `snd_pcm_writei`).

Música: `native/doomopl/` porta o player OPL do Chocolate Doom (GPLv2):
`opl3.c` (Nuked OPL3), fila de callbacks, `midifile`/`mus2mid` (MUS do WAD →
MIDI temporário) e `i_oplmusic.c` com `GENMIDI` do WAD. O backend
`opl_roku.c` é single-thread: `roku_audio_pump()` chama `opl_roku_render()`
diretamente no loop do engine (sem SDL/threads). Status expõe
`opl_ready`, `music_notes`, `music_peak`.

## 5. Root, whitelist e patch GOT (por sessão)

- Root/superroot vêm do fluxo conhecido (GhostLock `gx_bind` na 47190,
  `srpatch` para `F=0 L=0`). Root é por boot.
- `dev` side-loaded não tem `m.ndk_app_path` nem passa
  `Whitelist::allow(Feature::NDK)`: o `roNDK` retorna invalid ou
  `ndk_app_path must be specified in the manifest`.
- Patch RAM-only reversível no `SdkLauncher` (via `procwrite`/`ptraceput`,
  `PTRACE_POKEDATA` no GOT; não escreve em texto/rootfs):
  - `0x1f3820` (`Whitelist::allow`) → `0x0004808f` (gadget
    `movs r0,#1; bx lr`)
  - `0x1f3bac` (`PluginAttributes::GetValue`) → `0x418b96b1` (`GetTitle`)
- `patch_both.sh` patcheia `SdkLauncher` vivos por ~35 s; o app espera 8 s
  antes do `ndk.Start`. `restore` volta os GOTs para `0x00041698`.
- App/launcher: `apps/doom-ndk/source/main.brs` mostra uma cena de erro se
  `roNDK` vier invalid (sem root/patch). No PC, `apps/doom-ndk/run.sh`:
  - 2222 fechada/uid≠0 → **erro claro** e sai;
  - root OK → se o Doom ainda não estiver no dev monta overlay (ou usa o slot
    já persistido), aplica o patch automaticamente e lança;
  - se já estiver rodando (status 45679 ok), apenas informa.
  `apply.sh apply dev` faz o mesmo de forma detalhada; `apply.sh restore dev`
  desfaz overlay/patch de sessão.

## 6. Canal dev persistente + banner

- `install_dev_channel.sh` substitui `/nvram/incoming/dev.zip` pelo
  `doom_dev.zip` (manifest `title=Doom`, `build_version=4`, ícones/splash
  `pkg:/images/*`), backup do original em `/nvram/miragem/backup/dev-original`,
  e atualiza `.metadata.json` (`hash` md5) e `.info.md5`.
- `revert_dev_channel.sh` restaura os backups.
- O slot base (`pkg:` FUSE) só recarrega no boot; na sessão atual o
  `apply.sh` usa overlay de sessão (`bind`/tmpfs no `pkg:` do slot). O título
  em memória (`PluginAttributes`, via `patchtool attrset`) reflete em
  `/query/apps` sem reboot.
- O dev continua exigindo root+patch de sessão para `roNDK`; após reboot,
  com root ativo, rode `run.sh`/`apply.sh apply dev`.

## 7. Empacotar outro app NDK

1. Copie a estrutura de `apps/doom-ndk/` (manifest, `source/main.brs` sem
   SceneGraph, `components/DoomErrorScene` para erro, `bin/` seus binários e
   helpers, `libDfb/`, `images/`).
2. Ajuste `manifest` (`title`, ícones/splash, `ndk_app_path=/bin/app`).
3. No seu binário:
   - abra `/dev/fb1` e/ou use DirectFB via helper (não conte com fb1 cru
     visível);
   - rode helpers de input/áudio como filhos, matando-os no exit;
   - trate `SIGTERM/SIGHUP`, `getppid()` (pai morto) e limpe a tela/layer.
4. Empacote com `build_app.py` (ou zip próprio com permissões 755 nos
   binários) e instale em `/nvram/incoming/dev.zip` ou via `apply.sh`.
5. Recompile o `fbserve.arm` se for mexer no mirror (ver `docs/SCREEN.md`).

## 8. Solução rápida de problemas

| Sintoma | Causa / correção |
|---|---|
| Tela preta com jogo rodando/áudio | UI SceneGraph cobrindo o fb1: remova `roSGScreen` do wrapper e desenhe pela camada DirectFB `system=roku` (§2) |
| Doom aparece só ao apertar Home | idem (fb1 cru/SceneGraph); use `doom_display_helper` e Main sem SceneGraph |
| `roNDK is not permitted` / invalid | root ausente ou patch GOT não aplicado: rode `run.sh`/`apply.sh apply dev` com root+superroot |
| `ndk_app_path must be specified` | attr do dev sem `m.ndk_app_path`; o patch GOT de `GetValue` cobre no dev (ou use slot com attr NDK real) |
| Sem som | helper ALSA ausente / `hw:0,1` ocupado; parâmetros period 2048/buffer 8192; `audio_active` no `/status` |
| Música como "alto-falante da BIOS" | use o player OPL3 (`native/doomopl`, GENMIDI), não um synth de onda simples |
| Arquivo residual na Home | zere a página oculta do double buffer no flip e limpe no exit/`display_stop()` |
| Dev volta a "Canais (Launcher)" | `revert_dev_channel.sh` foi usado ou o reboot ainda não recarregou o `/nvram/incoming/dev.zip` |

## 9. Arquivos de referência e apps atuais

- `apps/doom-ndk/{manifest,source/main.brs,components/DoomErrorScene.*}`
- `apps/doom-ndk/native/{doomgeneric_roku.c,sound_roku.c,doom_display_helper.c,doom_audio_helper.c,roku_input_helper.c}`
- `apps/doom-ndk/native/doomopl/` (OPL3 + MIDI/MUS + player)
- `apps/doom-ndk/{apply.sh,run.sh,install_dev_channel.sh,revert_dev_channel.sh}`
- `docs/DOOM-NDK.md` (relatório do Doom), `docs/SCREEN.md` (espelho/gravação)

### Loja/app Roku 1.2.7

- **Loja GitHub:** a aba **Loja** do app Roku `miragem-roku.zip`
  (`Miragem 1.2.7`, 5 abas sem Tweaks) lê o catálogo de repositórios
  `index.json` do GitHub (`miragem-apps/index.json`, sem IP local) e
  instala/remove apps pelo manager (`/api/store/repos`, `/api/store/package/<id>`,
  `/api/apps/install/<id>`, `/api/apps/remove/<id>`), usando os helpers
  `patchtool`/`pluglist` do `tools/install_manager.sh`. O `apps.sh` e o
  `miragemd` continuam iguais para o fluxo Ginga/manager. O app tem idioma
  automático da TV (`GetCurrentLocale`: `pt*` → PT, outro → EN; override em
  Ajustes).
- O `store/index.json` local do repo é fallback offline; o catálogo online é
  publicado no repo `miragem-apps` (`.../miragem-apps/main/index.json`).
- Detalhes do app: `docs/MIRAGEM-ROKU-APP.md` e `apps/miragem-roku/README.md`.
  Studio (PC/Android, PT-BR/EN/ES): `docs/STUDIO.md`.
