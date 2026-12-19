# SDL2 Roku — fundação para ports de jogos na Roku TV H536X

Base reutilizável **SDL2 2.32.11 + OpenGL ES 2/3 (Mali G31) + áudio ALSA +
controle remoto pelo celular via Wi-Fi** para a TV Roku H536X
(OS 15.0.4.5537, ARMv7 Cortex-A55, kernel 4.9.118, root na porta 2222).

Implementado em cima do SDL2 `release-2.32.x` em
`/home/teogabriel/roku-2/ports/SDL` (patch reproduzível em
`patches/sdl2-roku.patch`), com prefixo de instalação neste próprio diretório
(`include/SDL2`, `lib/libSDL2*`, `bin/sdl2-config`, `lib/pkgconfig/sdl2.pc`).

> **ABI crítica:** o Roku usa glibc/libstdc++/libm/libgcc_s **soft-float**
> (`e_flags 0x05000200`) e o `ld-linux.so.3` **rejeita `.so` hard-float** com
> `internal error`, além de chamadas hard-float à libm/libc retornarem lixo.
> Tudo aqui é compilado com `-mfloat-abi=softfp` (instruções VFP/NEON,
> convenção de chamada soft) e linkado contra as libs glibc 2.38 da TV.
> Ver §ABI.

---

## 1. O que funciona (validado na TV em 2026-12-18)

| Item | Resultado |
|---|---|
| Vídeo GLES2/GLES3 | `SDL_VIDEO_DRIVER=offscreen`, EGL 1.5 + pbuffer do `/lib/libmali.so.0`; GL renderer `Mali-G31`, `OpenGL ES 3.2 v1.r43p0-01eac0...`; demo `--gl 2` e `--gl 3` OK |
| Apresentação na TV | frame lógico em tmpfs compartilhado + `bin/roku_display_helper` (DirectFB 1.4 `system=roku`, IPC Compositor layer) escala/letterbox para 1280x720 e faz Flip |
| Áudio | SDL ALSA em `hw:0,1` (libasound 1.0.22 da TV), 44100 Hz S16_LE estéreo, period 2048 buffer 4096; tom 800 ms drenou (`TONE_DONE elapsed_ms=727 remaining=0`); beeps do demo (`SDL_QueueAudio`) funcionam |
| Input celular `/pad` | WebSocket `ws://<tv>:8123/ws` + fallback HTTP `POST /state`; sticks, botões, triggers viram `SDL_KEYDOWN/UP`, `SDL_MOUSEBUTTONDOWN/UP` e `SDL_MOUSEMOTION` relativo no jogo |
| Input celular `/slice` | touchpad absoluto -> `SDL_MOUSEMOTION` absoluto 0..w/h + botão esquerdo (toque = mouse down); beep/clique no demo |
| Latência celular (LAN) | WS seq RTT: avg **3.26 ms**, p50 2.34 ms, p95 20.09 ms; WS 60 Hz: avg **6.85 ms**; HTTP POST fallback: avg **7.27 ms** p50 4.79 ms |
| Resolução lógica | 480x320, 640x480, 1280x720 com fit/letterbox (e `stretch`/`integer` no modo full) |
| ABI | `libSDL2-2.0.so.0.3200.11`, `sdl_demo`, `roku_display_helper` com `e_flags=0x5000200` (soft-float), `GLIBC <= 2.38`, sem símbolos ausentes (`tools/check_abi.py`) |
| TV ao final | HDMI1 (`tvinput.hdmi1`), sem processos de teste, fb1 limpo, nenhum app de teste instalado, slot `dev`/Doom intacto, sem reboot |

### FPS medidos (demo, `--max-fps 0`, sem mirror fb1)

| Janela lógica | Demo (SDL loop) | Helper (display DirectFB) | read_ms (glReadPixels) | convert_ms (SDL) | copy/flip helper |
|---|---:|---:|---:|---:|---:|
| 480x320 | **47 fps** (142 fps sem helper) | ~21 fps | 11.0 ms | 5.5 ms | 9.9 / 36.4 ms |
| 640x480 | **28 fps** | ~20 fps | 19.0 ms | 11.4 ms | 11.4 / 36.5 ms |
| 1280x720 | **16 fps** | ~16 fps | 44.2 ms | 12.7 ms | 6.1 / 29.0 ms |

Com `ROKU_SDL_MIRROR_FB1=1` (cópia extra para screenshot) o 640x480 cai para
~21 fps no demo. O limitador do display é o `surf->Flip()` do DirectFB
`system=roku` (~29–38 ms por frame em qualquer flag/região testada), que
limita a atualização da camada a ~20–27 fps; veja §Limitações.

---

## 2. Estrutura de arquivos

```
apps/roku-sdl2/
├── build.sh                     build idempotente (patch SDL, configure/make, instala prefixo, helper, demo, ABI check)
├── README.md
├── patches/sdl2-roku.patch      patch aplicado em ports/SDL (release-2.32.x; inclui arquivos novos)
├── tools/
│   ├── roku-cc / roku-cxx       wrappers GCC/G++ softfp + link contra libs da TV
│   ├── gen_html.py              embute web/index.html em SDL_roku_remote_html.h
│   ├── check_abi.py             valida e_flags soft-float, GLIBC <= 2.38, símbolos
│   └── ...
├── web/index.html               página do celular (PT, CSS/JS inline, sem internet)
├── native/roku_display_helper.c helper DirectFB system=roku (modo logical escalado + fallback full)
├── libDfb/                      DirectFB 1.4 + libdirect/fusion + systems/libdirectfb_roku.so (do pacote Ginga/Doom)
├── third_party/
│   ├── alsa/include/alsa/       headers ALSA 1.2.14 (com SND_CHMAP_API_VERSION removido p/ libasound 1.0.22)
│   ├── crt/                     crt1/crti/crtn/crtbegin/crtend sem .ARM.attributes hard-float
│   ├── directfb/                headers DirectFB 1.4.2 (include + lib/{direct,fusion})
│   ├── softfp-include/gnu/      stubs-soft.h para compilar -mfloat-abi=softfp com headers do TC
│   ├── tvlib/                   symlinks/scripts de linker para as libs glibc 2.38 da TV
│   └── alsa/lib/                symlinks de conveniência (opcional)
├── include/SDL2/                headers SDL2 + SDL_config.h do build
├── lib/
│   ├── libSDL2-2.0.so.0.3200.11 (SONAME libSDL2-2.0.so.0; necessário p/ Xash3D)
│   ├── libSDL2-2.0.so.0 -> libSDL2-2.0.so.0.3200.11
│   ├── libSDL2.so -> libSDL2-2.0.so.0
│   ├── libSDL2.a                estática soft-float
│   └── pkgconfig/sdl2.pc
├── bin/
│   ├── sdl_demo                 demo/teste (GLES + áudio + HUD + input celular)
│   ├── roku_display_helper      helper DirectFB
│   └── sdl2-config
├── share/aclocal/sdl2.m4
├── scripts/deploy_tv.sh         envia bin/lib/helper/libDfb para /tmp/miragem/sdl2 na TV
├── test/
│   ├── sdl_demo.c               fonte do demo
│   └── font8x8.h                fonte 8x8 (SDL_test_font, domínio público)
└── evidence/                    screenshots, logs, testes WS/HTTP/áudio/ABI/FPS
```

Fontes principais do patch no SDL:
- `src/video/SDL_egl.c`: em `__arm__` carrega `libmali.so.0` por padrão;
  `SDL_EGL_InitializeOffscreen` cai para `eglGetDisplay(EGL_DEFAULT_DISPLAY)` +
  `eglInitialize` quando não há `EGL_EXT_device_enumeration` (caso do libmali).
- `src/video/offscreen/SDL_roku_fb.c/.h`: apresentação (logical tmpfs/DirectFB
  ou full fb1), spawn/stop do helper DirectFB, geometria/seq, logs/FPS.
- `src/video/offscreen/SDL_roku_remote.c/.h`: servidor HTTP + WebSocket mínimo
  (SHA1/base64 handshake, frames, ping/pong) e injeção de eventos SDL.
- `src/video/offscreen/SDL_offscreenopengles.c`: defaults GLES/ES, SwapWindow ->
  `ROKU_FB_Present`.
- `src/video/offscreen/SDL_offscreenvideo.c|window.c|events.c`: inicia/para
  helper e servidor remoto, foco de teclado/mouse na janela, PumpEvents.
- `src/audio/alsa/SDL_alsa_audio.c`: device padrão `hw:0,1` quando `/dev/fb1`
  existe (respeita `AUDIODEV`/`ROKU_ALSA_DEVICE`).

---

## 3. Build

```bash
cd /home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2
./build.sh                 # idempotente; pode rodar de novo (recompila só o que mudou)
```

Requisitos (caminhos padrão; sobrescreva por env):
- `TC_ROOT=/home/teogabriel/tc/armhf-glibc` (GCC 14 cross + headers 2.41)
- `TV_GLIBC_ROOT=/tmp/opencode/glibc-arm` (libs glibc 2.38/libstdc++/libasound da TV)
- `SDL_SRC=/home/teogabriel/roku-2/ports/SDL` (branch `release-2.32.x`)
- `BUILD_DIR=$SDL_SRC/build-roku`, `JOBS=$(nproc)`

O `build.sh`: (1) recria symlinks/scripts em `third_party/tvlib`; (2) aplica
`patches/sdl2-roku.patch` se o SDL ainda não estiver patchado; (3) gera o
header HTML embutido; (4) roda `configure`/`make` out-of-tree com o wrapper
`tools/roku-cc`; (5) instala `include/SDL2`, `lib/`, `bin/sdl2-config`,
`sdl2.pc`, `sdl2.m4`; (6) compila `roku_display_helper` e `sdl_demo`;
(7) valida ABI com `tools/check_abi.py` (falha se hard-float/GLIBC>2.38/símbolo ausente).

### ABI soft-float (detalhes)

As libs do Roku em `/tmp/opencode/glibc-arm` têm `e_flags 0x5000200`
(soft-float ABI), apesar do CPU ter VFP/NEON. O toolchain Debian
`arm-linux-gnueabihf-gcc` gera hard-float (`0x5000400`):

- um `.so` hard-float é rejeitado pelo `ld-linux.so.3` do Roku com
  `internal error` (testado com DSO mínimo; o mesmo DSO com flag soft carrega);
- código hard-float chamando `sin()/sinf()/strtod()` da libm/libc do Roku
  retorna valores errados (argumentos vão em registradores VFP, a lib espera
  registradores inteiros).

Solução implementada:
- compilar com `-march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp` (VFP/NEON
  continua sendo usado; só a convenção de chamada vira AAPCS/soft);
- header shim `gnu/stubs-soft.h` + `-I third_party/softfp-include`;
- linkar com `-nostdlib` + crt objects sem `.ARM.attributes` hard-float
  (`third_party/crt/`) + `libc.so` linker script apontando para
  `libc.so.6`/`libc_nonshared.a`/`ld-linux.so.3` da TV + libs da TV;
- executáveis com `-no-pie` e `--dynamic-linker=/lib/ld-linux.so.3`;
- `libasound` da TV é 1.0.22 e não tem `snd_pcm_get_chmap`/`chmap_print`;
  removemos `SND_CHMAP_API_VERSION` do header ALSA em `third_party/alsa`;
- `atexit` vem de `libc_nonshared.a` (o libc.so.6 do Roku não exporta);
- `SDL2` compartilhado tem `SONAME libSDL2-2.0.so.0`, `DT_NEEDED`
  `libasound.so.2, libm.so.6, libc.so.6, libgcc_s.so.1`;
- `tools/roku-cc` (C) e `tools/roku-cxx` (C++) encapsulam tudo isso. O
  `e_flags` de saída sai **0x5000200** (validado pelo `check_abi.py`).

Validação local na TV:
```
GLIBC <= 2.38; libc/ld-linux md5 iguais aos originais;
sin(0.5)=0.479426 / sinf=0.479426 (ABI correta), DSO soft carrega via dlopen.
```

---

## 4. Como compilar e rodar um jogo SDL2 GLES2/GLES3

```bash
APP=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2

# C
"$APP/tools/roku-cc" -O2 -I"$APP/include/SDL2" meujogo.c -o meujogo \
    -L"$APP/lib" -lSDL2 -lm -Wl,-rpath,'$ORIGIN/../lib'

# C++ (ex.: Xash/Quake)
"$APP/tools/roku-cxx" -O2 -I"$APP/include/SDL2" meujogo.cpp -o meujogo \
    -L"$APP/lib" -lSDL2 -lm -Wl,-rpath,'$ORIGIN/../lib'

# ou via scripts do SDL:
export PKG_CONFIG_PATH="$APP/lib/pkgconfig"
"$APP/bin/sdl2-config" --cflags --libs
```

Observações:
- **Não** use o `arm-linux-gnueabihf-gcc` direto (gera hard-float e quebra no
  loader/ABI). Use `tools/roku-cc` / `tools/roku-cxx` (ou replique as flags
  do script). O Xash3D tem os wrappers próprios dele e pode apontar
  `SDL2_PREFIX=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2`
  (`include/SDL2` + `lib/libSDL2.so` + `lib/libSDL2-2.0.so.0` presentes).
- Use `-lSDL2` compartilhado (recomendado; é o que o Xash espera em
  `DT_NEEDED libSDL2-2.0.so.0`). `libSDL2.a` também é soft-float se precisar
  link estático via `roku-cc`.
- O driver de vídeo é `offscreen` (`SDL_VIDEODRIVER` não precisa setar; driver
  default). Ele só existe compilado para GLES/EGL; o SDL já força perfil
  `SDL_GL_CONTEXT_PROFILE_ES` e versão 2 se o jogo não setar. Para GLES3:
  ```c
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
  ```
  Depois `SDL_CreateWindow(..., SDL_WINDOW_OPENGL)`, `SDL_GL_CreateContext`,
  `SDL_GL_SwapWindow` (o `SwapWindow` faz readback/apresentação).
- Carregue funções GL via `SDL_GL_GetProcAddress` (como o demo faz); não linke
  `libGLESv2.so` (é stub no Roku).
- Rode o binário junto com o layout `bin/` + `lib/` + `libDfb/` e o helper
  `roku_display_helper` em `bin/` (o SDL procura `../libDfb` e
  `roku_display_helper` ao lado do executável, ou em `/pkg_/bin`,
  `/pkg_/libDfb`; veja §Env). No NDK, empacote:
  `/pkg_/bin/meujogo`, `/pkg_/bin/roku_display_helper`, `/pkg_/lib/libSDL2-2.0.so.0`,
  `/pkg_/libDfb/...` (o mesmo layout de `doom-ndk`, com `LD_LIBRARY_PATH`
  apontando para `/pkg_/lib`).

### Deploy e execução na TV (shell root, sem instalar app)

```bash
APP=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2
REPO=/home/teogabriel/roku-2/miragem-repo
export ROKU_HOST=192.168.18.76

# 1) envia bin/lib/helper/libDfb para /tmp/miragem/sdl2 (usa tvcmd/tvput da 2222/2323)
bash "$APP/scripts/deploy_tv.sh"

# 2) roda o demo (shell root na TV)
python3 "$REPO/tools/tvcmd.py" 'cd /tmp/miragem/sdl2/bin && nohup ./sdl_demo --size 640x480 >/tmp/miragem/sdl_demo_stdout.log 2>&1 </dev/null &'

# 3) logs:
#    /tmp/miragem/sdl_demo.log     eventos/FPS/áudio do jogo
#    /tmp/miragem/sdl_roku.log     FB1/FRAME/GEOM/glReadPixels/STATS
#    /tmp/miragem/sdl_remote.log   servidor celular
#    /tmp/miragem/sdl_helper.log   DirectFB helper (READY/GEOM/STATS)
# 4) encerrar (SIGTERM): SAMPLES e FB1 são limpos no SDL_Quit
python3 "$REPO/tools/tvcmd.py" 'kill -TERM $(pidof sdl_demo)'
```
Para depurar visualmente: `ROKU_SDL_MIRROR_FB1=1` faz o SDL também copiar o
frame lógico para `/dev/fb1` (aí `tools/screen.sh shot tela.png` captura), e
`tools/tvget.py /tmp/miragem/sdl_roku_frame frame.raw` baixa o frame tmpfs
(640x480 BGRA = 1.2 MB).

Parâmetros do demo: `--size WxH` (padrão 640x480), `--max-fps N` (0 sem
limite), `--gl 2|3`, `--tone-only --tone-ms N` (teste de áudio sem vídeo).
ESC / botão BACK do celular encerra o demo.

---

## 5. Variáveis de ambiente

| Variável | Default | Efeito |
|---|---|---|
| `ROKU_SDL_PRESENT_MODE` | `logical` | `logical`: frame lógico em tmpfs + helper escala; `full`: legado Doom (SDL escala para fb1 1280x720; helper copia fb1). `full` é lento (leitura de fb1 ~27 MB/s) |
| `ROKU_SDL_SCALE` | `fit` | Modo `full` (e rect da geometria): `fit` (aspect/letterbox), `stretch`, `integer` |
| `ROKU_SDL_FILTER` | `nearest` | `nearest` ou `bilinear` (bilinear só no modo full; helper logical usa nearest) |
| `ROKU_SDL_FB` | `/dev/fb1` | framebuffer usado (modo full e mirror) |
| `ROKU_SDL_FB_PAGES` | `current` | `current` (página yoffset atual), `both` (espelha nas 2 páginas), `page0` |
| `ROKU_SDL_READ_BGRA` | `0` | `1` força `GL_BGRA_EXT` (no pbuffer é ~40x mais lento; mantenha 0) |
| `ROKU_SDL_MIRROR_FB1` | `0` | `1` copia frame lógico também ao fb1 (debug/screenshot) |
| `ROKU_SDL_HELPER` | `1` | `0` não inicia o helper DirectFB (vídeo offscreen puro) |
| `ROKU_DISPLAY_HELPER` / `ROKU_LIBDFB_DIR` | auto | caminhos explícitos do helper / libDfb |
| `ROKU_SDL_LOG_DIR` | `/tmp/miragem` | diretório de logs, geom e frame tmpfs |
| `ROKU_SDL_LOG` | `1` | `0` desliga log em arquivo (stderr continua) |
| `ROKU_SDL_GEOM_FILE` | `<logdir>/sdl_roku_geom` | arquivo de geometria/seq lido pelo helper |
| `ROKU_SDL_FRAME_FILE` | `<logdir>/sdl_roku_frame` | frame tmpfs compartilhado SDL<->helper (3.6 MB) |
| `ROKU_REMOTE` | `1` | `0` desliga servidor do celular |
| `ROKU_REMOTE_PORT` | `8123` | porta HTTP/WS do celular |
| `ROKU_REMOTE_LOOK_SENS` | `1400` | sensibilidade do olhar (px/s com stick direito em 1.0) |
| `ROKU_ALSA_DEVICE` / `AUDIODEV` | `hw:0,1` (no Roku) | device ALSA do SDL |
| `SDL_AUDIO_ALSA_DEBUG` | — | `1` loga period/buffer do ALSA |
| `HELPER_FPS` | `60` | alvo de polling do helper (o Flip limita ~20–25 fps) |
| `ROKU_SDL_PRESENT` | `1` | `0` desliga apresentação (benchmark/offscreen puro) |

---

## 6. Arquitetura de apresentação (e por que tmpfs em vez de fb1)

O backend fbdev do libmali aborta em `eglCreateWindowSurface`
(`ioctl` MStar/Mali erro 0x9), então o SDL renderiza num **pbuffer EGL** e lê
com `glReadPixels`. Medições no G31:
- `glReadPixels` **RGBA** do pbuffer: ~4 ms (640x480), ~2–3 ms em FBO;
- `glReadPixels` **BGRA_EXT** do pbuffer: **~190 ms** (640x480) — evitar!
- leitura da CPU de `/dev/fb1` mapeado: **~27 MB/s** (45 ms para 1.2 MB);
- leitura de tmpfs (`/tmp`): ~700 MB/s (1.8 ms para 1.2 MB);
- escrita em `/dev/fb1`: ~345 MB/s.

Modo **logical** (default):
1. SDL: `glReadPixels(RGBA)` -> converte RGBA->BGRA -> escreve o frame lógico
   `w*h*4` em `/tmp/miragem/sdl_roku_frame` (tmpfs compartilhado, 640x480 = 1.2 MB);
2. SDL grava `magic,w,h,dx,dy,dw,dh,filter,seq` em `/tmp/miragem/sdl_roku_geom`
   (fit/letterbox para 1280x720: 640x480 -> rect 160,0 960x720;
   480x320 -> 100,0 1080x720; 1280x720 -> 0,0 1280x720);
3. Helper DirectFB: lê a geometria; se `seq` não mudou, fica idle (não
   copia/flip a toa); quando muda, faz `Lock` na surface 1280x720
   `DSCAPS_PRIMARY`, escala nearest (cache de linha horizontal) direto na
   região de destino, `Unlock`, `Flip(DSFLIP_NONE)`; limpa as bordas pretas
   uma vez por mudança de geometria.
4. O helper é filho do processo SDL (`PR_SET_PDEATHSIG=SIGTERM`), iniciado em
   `VideoInit` e parado em `VideoQuit`; logs em `/tmp/miragem/sdl_helper.log`.

Modo **full** (legado Doom, `ROKU_SDL_PRESENT_MODE=full`): o SDL escala para
1280x720 e escreve no `/dev/fb1` (páginas yoffset/both), e o helper copia
linha-a-linha do fb1 (fallback compatível com o `doom_display_helper`
original, mas lento pela leitura lenta do fb1).

Por que o helper ainda é necessário: o `/dev/fb1` cru fica coberto pela
camada de UI/compositor do Roku; só a surface DirectFB `system=roku` (IPC
Compositor layer, `libdirectfb_roku.so` do pacote Ginga) aparece na TV —
mesmo caminho validado pelo Doom NDK.

---

## 7. Áudio

- SDL compilado com backend ALSA linkado à `libasound.so.2` da TV (1.0.22;
  `DT_NEEDED libasound.so.2`, resolvida em `/usr/lib` no Roku).
- Device padrão detectado automaticamente como `hw:0,1` quando `/dev/fb1`
  existe (ou defina `AUDIODEV=hw:0,1`/`ROKU_ALSA_DEVICE`).
- Teste isolado (sem vídeo):
  ```bash
  /tmp/miragem/sdl2/bin/sdl_demo --tone-only --tone-ms 800
  ```
  Resultado real: `AUDIO_OPENED driver=alsa dev=2 freq=44100 fmt=0x8010 ch=2
  samples=2048`; `ALSA: period size=2048 periods=2 buffer=4096`;
  `TONE_DONE elapsed_ms=727 remaining=0 status=1`.
- No demo, clique esquerdo/Espaço toca beep 880 Hz via `SDL_QueueAudio`
  (log `BEEP reason=...`); o HUD mostra `Q 0` quando drena. Para música/SFX
  de jogos use `SDL_OpenAudioDevice`/`SDL_QueueAudio` normalmente (o backend é
  o ALSA padrão do SDL2).

---

## 8. Controle pelo celular (Wi-Fi, sem PC/internet)

O SDL sobe um servidor em background na porta **8123** (thread própria; não
toca no SDL de outra thread — apenas guarda estado sob mutex; os eventos são
injetados na thread principal em `OFFSCREEN_PumpEvents`).

- Página (HTML/CSS/JS inline, PT, mobile, sem recursos externos):
  - `http://192.168.18.76:8123/` — escolhe modo (links Gamepad/Cortar)
  - `http://192.168.18.76:8123/pad` — **gamepad**: stick esquerdo (mover),
    stick direito (olhar/mouse relativo), botões A/B/X/Y, LB/RB, LT/RT,
    SELECT/START/BACK, indicador Conectado e latência RTT.
  - `http://192.168.18.76:8123/slice` — **cortar/touchpad absoluto**: área
    grande; toque/arraste manda posição normalizada 0..1 + botão esquerdo;
    botão VOLTAR (ESC).
  - `GET /status` — JSON com contadores/estado/FPS (`msgs`, `ws_msgs`,
    `http_state`, `applied`, `ws_clients`, `pad`, `slice`, `fps`, ...).
  - `ws://<tv>:8123/ws` — WebSocket (protocolo mínimo RFC6455 implementado em
    C: handshake SHA1+base64, frames text/binary/close/ping/pong); usado como
    caminho principal (~60 Hz quando ativo, heartbeat 400 ms, ack com RTT).
  - `POST /state` — fallback HTTP (mesmo JSON), o JS usa automaticamente se o
    WebSocket cair (polling ~30 Hz); o servidor responde `{"ok":true}`.

Protocolo JSON (campos numéricos; `seq` opcional para ack/RTT):
```json
{"t":"pad","lx":0.0,"ly":1.0,"rx":0.0,"ry":0.0,"b":1,"seq":10}
{"t":"slice","x":0.5,"y":0.4,"d":1,"seq":11}
{"t":"key","k":"esc","d":1}
```

Mapeamento no SDL (teclado + mouse, compatível com Xash/Quake SDL):
- Stick esquerdo (`lx`,`ly`, ly>0 = cima) -> `W/S/A/D` digitais (limiar 0.35).
- Stick direito (`rx`,`ry`) -> `SDL_MOUSEMOTION` **relativo** contínuo
  (`SDL_SendMouseMotion(relative=1)`) com sensibilidade
  `ROKU_REMOTE_LOOK_SENS` px/s, deadzone 0.12; funciona com
  `SDL_SetRelativeMouseMode`/`SDL_GetRelativeMouseState`.
- Botões (bitmask `b`):
  `bit0 A -> Espaço`, `bit1 B -> Left Ctrl`, `bit2 X -> R`,
  `bit3 Y -> E`, `bit4 LB -> Q`, `bit5 RB -> F`,
  `bit6 Start -> Esc`, `bit7 Select -> Tab`, `bit10 Back -> Esc`,
  `bit8 LT -> mouse direito`, `bit9 RT -> mouse esquerdo`.
  (Ajuste a tabela em `SDL_roku_remote.c` em `map_bits` conforme o jogo.)
- `/slice`: `x,y` normalizados -> `SDL_SendMouseMotion(relative=0)` em
  pixels da janela lógica (0..w-1, 0..h-1) e `d` -> `SDL_SendMouseButton`
  esquerdo (PRESSIONADO/SOLTO). O demo move o quadrado para a posição e faz
  beep ao tocar.
- Segurança: se o último WebSocket cair, o servidor zera sticks/botões e
  solta o botão; se ficar 5 s sem mensagens com controle ativo, também
  neutraliza.
- Para jogos que preferem gamepad: o build tem APIs de joystick virtual
  habilitadas (`--enable-joystick-virtual`), mas a injeção pronta é
  teclado+mouse (mais simples e compatível com Xash/Quake). Adapte
  `ROKU_Remote_PumpEvents` para `SDL_JoystickSetVirtualAxis/Button` se quiser
  `SDL_JOYAXIS*`.

### Testes de controle realizados (evidence/ws_test.txt, http_test.txt)

- `curl /`, `/pad`, `/slice`, `/status`: 200, HTML 22538 bytes (as duas views
  no mesmo HTML; JS escolhe pelo pathname), PT e offline.
- HTTP POST: `pad` com W+Espaço+RT -> log do demo `KEYDOWN W`, `KEYDOWN Space`,
  `BEEP`, `MOUSEBUTTONDOWN button=1`; `slice` x=0.8,y=0.25 -> `MOUSEMOTION
  x=511 y=120` (0.8*639, 0.25*479), `MOUSEBUTTONDOWN`, `BEEP`,
  `MOUSEBUTTONUP`; RTT POST avg 7.27 ms / p50 4.79 ms.
- WebSocket (Node 22): RTT seq 100 msgs avg 3.26 ms / p50 2.34 ms / p95 20 ms;
  rajada 60 Hz 90 msgs avg 6.85 ms / p50 3.51 ms; stick direito gerou
  `MOUSEMOTION xrel=70 yrel=-35`; fechar WS com W pressionado gerou
  `KEYUP W` e `pad` zerado em `/status`; `applied` subiu de 0 -> 34.
- Páginas capturadas em `evidence/page_pad.png` e `page_slice.png`
  (Firefox headless, 430x860) mostrando status **Conectado**; screenshots do
  demo em `evidence/demo_final_640x480.png` (fb1 espelhado 1280x720),
  `evidence/sdl_demo_frame_640x480.png` (frame lógico 640x480) e
  `evidence/sdl_demo_frame_hud_full.png`.

---

## 9. Limitações / pendências

- **FPS de display limitado pelo compositor DirectFB:** `surf->Flip()`
  custa ~29–38 ms/frame no `system=roku` (testado `DSFLIP_NONE`, `BLIT`,
  `ONSYNC`, `PIPELINE`, com região e `DSCAPS_DOUBLE/TRIPLE`; todos ~35 ms).
  O helper entrega ~20–21 fps (480x320/640x480) e ~16 fps (1280x720). O loop
  do jogo roda mais rápido (28–47 fps em 640x480/480x320) e o helper sempre
  pega o frame mais novo; se o compositor for atualizado por outro caminho
  (ex.: surface direta/in-process ou API nativa Roku) o teto sobe.
- **Leitura de `/dev/fb1` e `glReadPixels` BGRA_EXT são lentos** (27 MB/s e
  ~190 ms/frame); por isso o default usa tmpfs + RGBA. Não use
  `ROKU_SDL_READ_BGRA=1` salvo se for ler FBO.
- **1280x720 lógico** funciona (rect 0,0 1280x720) mas é pesado
  (`glReadPixels` ~44 ms + escrita de 3.7 MB); prefira 480x320 ou 640x480 e
  deixe o helper escalar — visualmente ocupa a tela 720p.
- **ALSA 1.0.22 da TV** não tem API chmap (header ajustado); parâmetros
  aceitos: 44100 Hz S16_LE estéreo, period 2048, buffer 4096 (o pedido de
  800 ms drenou em ~727 ms; relógio/consumo do hw:0,1). Música/SFX de jogos
  dependem do mixer do jogo (o backend SDL entrega PCM ao ALSA).
- **O helper só faz escala nearest** no modo logical (bilinear existe apenas
  no modo full em CPU no SDL). O layout da página do celular foi pensado para
  paisagem/retrato de celular; em telas muito pequenas os botões podem ficar
  apertados.
- **Sem joystick virtual injetado** (mapeamento pronto é teclado + mouse
  relativo/absoluto); BT/controle físico Roku (`libRokuNDK`) não foi
  integrado nesta base — o foco é o celular. O `roku_input_helper` do Doom
  pode ser reaproveitado como processo filho se necessário.
- **Sem app NDK instalado** nesta sessão: testes via shell root + helper
  filho, como recomendado. Para virar app NDK, empacote `bin/meujogo`,
  `bin/roku_display_helper`, `lib/libSDL2-2.0.so.0` e `libDfb/` no layout
  `/pkg_/...` (o SDL procura `/pkg_/bin/roku_display_helper` e
  `/pkg_/libDfb`; ou defina `ROKU_DISPLAY_HELPER`/`ROKU_LIBDFB_DIR` no
  wrapper `main.brs`).
- `atexit` não existe no `libc.so.6` do Roku; o wrapper resolve via
  `libc_nonshared.a` (`crtbegin` fornece `__dso_handle`). Jogos linkados com
  `roku-cc`/`roku-cxx` herdam essa correção.
- `tools/roku-cc` foi usado para C e `tools/roku-cxx` para C++ simples
  (testado `std::string`+`sin`); projetos C++ grandes (Xash) podem usar os
  wrappers próprios apontando `SDL2_PREFIX` para este diretório.

---

## 10. Evidências (`evidence/`)

- `demo_final_640x480.png` — screenshot 1280x720 do fb1 espelhado durante o
  teste final (HUD FPS, quadrado arco-íris, quadrado do mouse, crosshair).
- `sdl_demo_frame_640x480.png`, `sdl_demo_frame_hud_full.png` — frame lógico
  640x480 BGRA convertido para PNG.
- `page_pad.png`, `page_slice.png` — página do celular (Firefox headless,
  430x860, status Conectado).
- `audio_tone.txt` — `--tone-only --tone-ms 800` com debug ALSA.
- `http_test.txt`, `ws_test.txt`, `status_initial.json`, `status_after_ws.json`
  — testes de páginas/POST/WebSocket/latência/reset.
- `sdl_demo.log`, `sdl_roku.log`, `sdl_helper.log`, `sdl_remote.log`,
  `sdl_stdout.log` — run final 640x480 com mirror + input celular.
- `size_480x320.txt`, `size_640x480.txt`, `size_1280x720.txt` — logs/FPS por
  tamanho lógico (sem mirror).
- `abi_check.txt`, `build.txt` — validação soft-float/GLIBC/NEEDED e build.
- `tv_final_state.txt` — estado final da TV (HDMI1, sem processos, sem app
  instalado, sem reboot).
