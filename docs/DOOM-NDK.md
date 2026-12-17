# Doom NDK na Roku TV (H536X, Roku OS 15.0.4.5537)

Data: 2026-12-16/17 (horário local -03). Alvo: `192.168.18.76` (Philco
PTV24G5YR2CP / H536X, 15.0.4.5537). Canal **dev** via overlay de sessão +
patch RAM-only do `SdkLauncher` (`roNDK`), binário nativo ARMv7.

Código, build, ZIP e scripts: [`miragem-repo/apps/doom-ndk/`](../apps/doom-ndk/README.md).
Cópia/notas e evidências: `roku/analysis/doom-ndk/`.

## Resultado

**Doom real** (doomgeneric, 320x200 indexado, `DOOM1.WAD` shareware 1.9, md5
`f0cefca49926d00903cf57551d901abe`) rodando como processo nativo NDK
(`roNDK`/`ndk.Start`) no canal `dev`, **em tela cheia 1280x720**, controlado
pelo **controle remoto da TV** (via `libRokuNDK.so`/`RokuInputContext`), com
~48-55 fps de atualização de frame medidos no `/status` do engine.

- Processo observado: `exe=/pkg_/bin/doom_ndk`, `uid=501`, `cwd=/` no chroot
  do plugin; `ROKU_NDK_IPC_ROOT=/ipc/UI`; WAD em `/pkg_/doom1.wad`.
- Controle remoto: D-pad anda/gira, OK atira e confirma menus, Play usa/abre,
  Rewind (segurar) = strafe, Forward (segurar) = correr, Info = automap,
  Back = menu/pausa, Home = sai para a Tela Inicial.
- Sem áudio (Doom `-nosound`; foco em render/input).
- Foi validado na TV: launch pelo dev, menu principal, New Game → E1M1,
  andar/girar/atirar (munição 50→49), automap, strafe/corrida, mapeamento de
  todos os botões via ECP (equivalente ao remoto), Home encerrando o processo
  nativo e **Home sem resíduo do Doom**.
- Estado final restaurado: `dev` original (`title=Canais (Launcher)`),
  `mod_cache/dev.{ccc,mod}` originais, GOTs do `SdkLauncher` de volta em
  `0x00041698` (lido `98160400`), overlay desmontado, sem processos
  `doom_ndk`/helper, active-app `tvinput.hdmi1` (Xbox),
  `/nvram/incoming/dev.zip` md5 `da932bab0954b86d1483f732f16f2df3`.

## Arquitetura final (nativa, sem wrapper híbrido)

```text
canal dev (BrightScript mínimo)
  source/main.brs -> DoomScene (fundo preto + Label status)
    components/DoomNdkTask.brs (Task): wait(8s) -> CreateObject("roNDK")
      -> ndk.Start("pkg:/bin/doom_ndk", [], ["DOOM_PORT=45679", ...])
         |  (bloqueia a VM BrightScript enquanto o processo vive)
         v
  /pkg_/bin/doom_ndk  (estático musl ARMv7, doomgeneric CMAP256 320x200)
    - display: /dev/fb1 mmap 1280x720 32bpp, fullscreen 4x/nearest
    - input: fork/exec /pkg_/bin/roku_input_helper (pipe stdout)
               -> libRokuNDK.so RokuInputContext_* -> eventos E down keymask
    - debug: HTTP 0.0.0.0:45679 (/status, /frame8.bmp, /frame24.bmp,
              /key?c=..&d=.., /raw?k=..&d=.., /quit)
```

### Por que não houve wrapper BrightScript desenhando/encaminhando teclas

A primeira tentativa foi híbrida (Task NetTask baixando frames BMP por
HTTP/socket e SceneGraph `Poster` + `onKeyEvent` enviando teclas por socket).
Ela foi descartada após evidência na TV:

- Enquanto `ndk.Start` está executando o processo nativo, **a VM
  BrightScript inteira fica bloqueada** (uma Task `wait`/Timer parou de
  disparar; os logs de outras Tasks param em `DOOM_NDK_START_BEGIN`; só
  voltam quando o nativo termina). Portanto não dá para outro Task BrightScript
  ler frames ou teclas ao mesmo tempo.
- Além disso, `roUrlTransfer`/`roStreamSocket` para loopback não foram
  confiáveis nesse fluxo (conexões recusadas/bloqueadas no sandbox).
- A solução limpa foi o próprio processo NDK desenhar e ler input direto,
  usando recursos que existem no chroot do plugin: `/dev/fb1` (modo 666,
  gravável pelo uid 501) e `/lib/libRokuNDK.so`.

### Render: `/dev/fb1` direto

- `native/doomgeneric_roku.c` (`fb_init`/`fb_draw`): abre `/dev/fb1`
  `O_RDWR`, `FBIOGET_VSCREENINFO`/`FBIOGET_FSCREENINFO` →
  `1280x720, yres_virtual=1440, stride=5120, bpp=32`; `mmap` de
  `stride*yres_virtual` (2 páginas). Zera o mapa no init (ambas as páginas).
- A cada `DG_DrawFrame`, lê `vi.yoffset` por ioctl, pega o snapshot do
  framebuffer 320x200 indexado (`DG_ScreenBuffer` com `-DCMAP256`) e da
  paleta corrente (`colors[256]`, já com gamma do Doom), converte para
  `0xFFRRGGBB` e escala para **1280x720 cheio** (4x horizontal exato, nearest
  vertical via `rowmap[y] = y*200/720`).
- **Limpeza/teardown (bug do resíduo na Home)**: foi observado no log
  `DOOM_ROKU_FB_YOFF 0 -> 720` — o compositor troca o `yoffset` (double
  buffer). A versão inicial desenhava só na página visível e, ao longo do
  tempo, as duas páginas acumulavam frames do Doom; ao sair para Home uma
  página antiga aparecia como faixa residual. Correção: sempre que o
  `yoffset` muda, a página antiga é zerada (`memset` da região visível
  anterior) antes de desenhar a nova, mantendo a página oculta preta. Também
  há handlers de `SIGTERM/SIGINT/SIGHUP/SIGQUIT` que zeram o fb e saem, e
  checagem de `getppid()` (caso o pai desapareça) que também zera o fb.
  Validado: após Home, screenshot da Tela Inicial limpo e idêntico após
  navegar na Home (`evidence/06-home-sem-residuo.png`), sem faixa do Doom.
- O engine continua single-thread; o servidor HTTP de debug é drenado nos
  mesmos pontos de poll do `doomgeneric` (`DG_GetTicksMs`/`DG_SleepMs`/
  `DG_DrawFrame`), sem locks.

### Input: `libRokuNDK.so` (`RokuInputContext_*`)

`libRokuNDK.so` existe no chroot do plugin (`/lib/libRokuNDK.so`, também em
`roku/analysis/native-poc/pc/libRokuNDK.so`) e exporta a API de input NDK:

- `int RokuInputContext_create(RokuInputContext **out)` (retorna 0 e guarda o
  ponteiro; `createWithFilter(out, filtro)` idem);
- `int RokuInputContext_getEvent(RokuInputContext *ctx, void **ev_out)` —
  aloca um evento de 72 bytes e retorna 1 se leu (chamar
  `RokuInputEvent_release(ev)` depois); 0 se não há evento;
- `RokuInputEvent_getType(ev)` (`0`=keyup, `1`=keydown),
  `RokuInputEvent_getKey(ev)`/`getButton(ev)` (bitmask), `getSource`,
  `getController`, `getTimestamp`, etc.

Como o Doom é estático musl e a `libRokuNDK.so` é glibc/C++ do Roku, foi
criado um **helper dinâmico pequeno** (`bin/roku_input_helper`, 7,5 KB, ELF
ARM ligado às libs glibc do TV via `crt1.o` do Debian cross + libs extraídas
do TV, interpreter `/lib/ld-linux.so.3`, RPATH `/lib:/usr/lib`). O Doom o
executa como filho (`fork`+`execl("/pkg_/bin/roku_input_helper")`, `dup2` do
stdout num pipe, `PR_SET_PDEATHSIG=SIGKILL`), herda chroot/uid/env. O helper
imprime linhas `E <down> <keymask>`; o Doom lê o pipe sem bloqueio e mapeia:

| Botão remoto | keymask `RokuInputEvent_getKey` | Ação no Doom |
|---|---|---|
| Up | `0x1` | `KEY_UPARROW` (andar frente / menu) |
| Down | `0x2` | `KEY_DOWNARROW` (andar trás / menu) |
| Left | `0x4` | `KEY_LEFTARROW` ou `KEY_STRAFE_L` (se Rewind segurado) |
| Right | `0x8` | `KEY_RIGHTARROW` ou `KEY_STRAFE_R` (se Rewind segurado) |
| OK / Select | `0x10` | `KEY_FIRE` + `KEY_ENTER` (atira no jogo, confirma em menu) |
| Play | `0x20` | `KEY_USE` (usar/abrir portas) |
| Rewind | `0x40` | segurar = modificador de strafe |
| Forward | `0x80` | segurar = correr (`KEY_RSHIFT`) |
| Back | `0x100` | `KEY_ESCAPE` (menu/pausa; consumido no Scene para não fechar o app) |
| Info (`*`) | `0x200` | `KEY_TAB` (automap) |

Mapeamento validado na TV enviando ECP `/keypress/<Tecla>`:
`Right->right, Down->down, Left->left, Up->up, Select->ok, Play->play,
Back->back, Fwd->fwd, Rev->rev, Info->info` (via `last_key` do `/status`).
O ECP gera os mesmos eventos que o controle físico no `RokuInputContext`.

### Servidor HTTP de debug (porta 45679)

Continua no binário para evidências/testes do PC: `GET /status` (JSON com
pid/uid/exe/wad/frames/fps/last_key/conns), `/frame8.bmp` (BMP 8-bit 320x200,
65.078 B), `/frame24.bmp` (BMP 24-bit 192.054 B), `/key?c=up&d=1`,
`/raw?k=<keycode>&d=1`, `/quit`. O app não depende dele para render/input.

## Patch RAM-only e reversão (`apply.sh`)

- **Overlay de sessão**: empacota app (manifest, source, components,
  `bin/doom_ndk`, `bin/roku_input_helper`, `doom1.wad`) em tar.gz, envia via
  2323, extrai em `/tmp/doom-ndk-pkg-dev`, `chown root:root` (grsecurity TPE
  bloqueava exec de arquivo uid 1000 com `err: 13 Permission denied` no
  `ndk.Start`), faz `mount --bind` sobre o `pkg:` do slot `dev` (slot
  descoberto dinamicamente em `repository.data`: nesta sessão
  `/tmp/plugin/BEAAAAfamXuk`), salva `dev.{ccc,mod}` em
  `/tmp/doom-ndk-backup-dev` e limpa os caches para o app reler o pacote.
- **Patch GOT RAM-only** (herdado do `native-poc`): `patch_both.sh` via
  `procwrite`/`ptraceput` grava, só em RAM, `0x1f3820` (`Whitelist::allow`)
  → `0x0004808f` (`movs r0,#1; bx lr`) e `0x1f3bac`
  (`PluginAttributes::GetValue`) → `0x418b96b1` (`GetTitle`) no(s)
  `SdkLauncher` durante a janela de 8 s da Task.
- **restore**: ECP Home (mata app/processo nativo/helper), restaura os GOTs
  para `0x00041698` nos `SdkLauncher` vivos, `umount` do `pkg:`, devolve
  `dev.ccc`/`dev.mod` originais, remove temporários e relança
  `tvinput.hdmi1` (ou `RESTORE_INPUT=...` vazio para não lançar).
- Não toca `/nvram/incoming/dev.zip` (md5 conferido antes/depois
  `da932bab0954b86d1483f732f16f2df3`), LinkDB, rootfs, nem outros plugins.

Comandos:

```bash
cd /home/teogabriel/roku-2
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh apply dev
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh status
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh restore dev
```

## Testes e evidências na TV (2026-12-16/17)

1. **Launch/patch**: `roNDK` criado, `ndk.Start` OK; console 8085 mostra
   `DOOM_ROKU_WAD=/pkg_/doom1.wad pid=... uid=501`,
   `DOOM_ROKU_FB1 1280x720 virt_y=1440 stride=5120 bpp=32 yoff=0`,
   `DOOM_ROKU_INPUT_HELPER pid=...`,
   `DOOM_ROKU_INPUT_HELPER_MSG=! ready pid=... uid=501`.
   (`evidence/console-working-run.txt`)
2. **Tela cheia**: screenshots `fbserve` da TV:
   - `evidence/01-doom-fullscreen-1280x720.png` (frame 1280x720 sem barras,
     demo/título em gameplay);
   - `evidence/02-doom-main-menu.png` (Back abre menu principal);
   - `evidence/03-doom-e1m1-start.png` (Select/OK → New Game → skill →
     E1M1);
   - `evidence/04-doom-apos-up-right-select.png` (Up 1,2 s + Right 0,7 s +
     Select 0,35 s: andou, girou, atirou; munição 50→49);
   - `evidence/05-doom-automap-info.png` (Info → automap E1M1).
3. **Controle**: tabela de ECP acima; strafe (Rewind+Left) e corrida
   (Forward+Up) testados; Back retorna ao menu sem fechar o app; Home sai
   para a Home e encerra `doom_ndk` e `roku_input_helper` (porta 45679 fecha,
   sem processos restantes).
4. **Resíduo na Home (corrigido)**: log mostrou `DOOM_ROKU_FB_YOFF 0 -> 720`;
   com a limpeza da página antiga no flip do `yoffset`, Home ficou limpa
   (`evidence/06-home-sem-residuo.png`) e permaneceu idêntica após navegar
   na Home.
   *Nota*: `01-doom-fullscreen-1280x720.png` e `06-home-sem-residuo.png`
   são do build final (tela cheia + limpeza da página oculta); as imagens
   `02`–`05` são do teste de menus/controle imediatamente anterior à
   mudança para tela cheia (mesmo engine/mapeamento de botões).
5. **Performance**: `/status` do engine na TV marcou `fps` ~47,8–52,1
   (ex.: `frames=3516, uptime_s=68, fps=51,7`) para frames 320x200
   renderizados em 1280x720 no fb1; lógica do Doom em 35 Hz. Sem áudio.
6. **Estado final verificado**: ver `roku/analysis/doom-ndk/evidence/estado-final.txt`.

## Limitações / observações

- **Root + patch RAM no dev**: o `dev` side-loaded não é aceito pelo
  `Whitelist::allow(Feature::NDK)` e não tem `m.ndk_app_path`; o `apply.sh`
  depende de root/superroot (2222/2323) e do patch GOT de sessão. Sem root
  ativo não há como lançar/instalar via esse caminho; o PoC anterior mostrou
  que slot `282116` roda sem patch, mas foi evitado por instrução do dono
  (não mexer em outros plugins).
- **VM BrightScript bloqueada** durante `ndk.Start`: o Scene fica congelado
  (fundo preto + espera de 8 s antes do nativo); não é possível UI
  BrightScript simultânea nem overlay de HUD.
- **Display direto em fb1**: depende do framebuffer/compositor da TV
  (`/dev/fb1`, 32bpp, double buffer); a limpeza da página oculta no flip do
  `yoffset` eliminou o resíduo na Home. Se o compositor mudar de formato,
  `fb_draw` cai no caminho nearest genérico (só 32bpp; 16bpp é ignorado).
- **Helper dinâmico**: `bin/roku_input_helper` depende das libs glibc/Roku
  NDK do firmware (`ld-linux.so.3`, `libRokuNDK.so`, `libstdc++.so.6` em
  `/lib` e `/usr/lib` do chroot do plugin). O binário pronto vai no ZIP/repo;
  rebuild precisa do sysroot descrito em `native/build_input_helper.sh`.
- **Áudio**: desligado (`-nosound`), sem saída de som.
- **WAD**: shareware 1.9 da id Software (licença shareware, uso local;
  não redistribuir em repo público). Engine doomgeneric é GPLv2.
- **Save/config**: Doom usa `/tmp` do chroot (`/tmp/doomrc`, `.savegame`),
  que é tmpfs do plugin e não persiste entre sessões/reboots.
- **TV**: após o teste final o estado foi restaurado (dev original, HDMI1);
  o app pode ser relançado com `apply.sh apply dev` enquanto houver root
  ativo. Se a TV reiniciar, o root some e o overlay/patch de sessão também.
