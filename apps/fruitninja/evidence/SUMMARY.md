# Fruit Ninja Roku — resumo final (2026-12-19)

## Causa raiz do gargalo (~130 ms de read_ms / 5–6 fps)

1. **Config EGL sem alfa explícito:** o jogo não pedia RGBA8; o SDL2 Roku
   escolhia um config `alpha=0 / stencil=8`. Nesse config o
   `glReadPixels(RGBA)` do framebuffer default do `libmali` (apresentação
   lógica do SDL2 Roku) levava ~118–130 ms/frame em 480x320. Sonda: RGBA8
   cai para 2,85–3,55 ms.
   - **Patch:** `ports/FruitNinja/src/mainSDL.cpp` (bloco Roku) pede
     `SDL_GL_RED/GREEN/BLUE_SIZE=8`, `SDL_GL_ALPHA_SIZE=8`,
     `SDL_GL_STENCIL_SIZE=0` antes de criar janela/contexto.
   - **Não** foi alterado o backend SDL2 Roku.
2. **Stall de upload 2D (~50 ms/frame):** `Renderer::Flush2D` usava um único
   ring VBO com `glBufferSubData`; no Mali/Roku cada flush (~415/s) custava
   ~1,8 ms de driver, somando ~0,7 s/s.
   - **Patch:** habilitado para Roku o pool round-robin de VBOs 2D já
     existente para webOS (`FRUIT_PLATFORM_WEBOS` →
     `FRUIT_PLATFORM_WEBOS || FRUIT_PLATFORM_ROKU`) em
     `ports/FruitNinja/src/engine/render/Renderer.cpp`,
     `Renderer.h`, `RendererGL.cpp`. Instrumentação temporária de perf
     removida.

## Por que o OSD da Roku aparece por cima

O app é apresentado em modo lógico (`ROKU_SDL_PRESENT_MODE=logical`):
480x320 -> tmpfs -> `roku_display_helper` (DirectFB `system=roku`) escala
para 1080x720 em `rect=(100,0 1080x720)` numa **camada de app do compositor
IPC**. O OSD do sistema Roku é uma camada superior do compositor e por isso
aparece por cima; é o caminho normal do SDL2 Roku, não um overlay do jogo.

## FPS medido

- Antes: ~5–6 fps (`read_ms` ~118–130 ms).
- Só fix RGBA8: ~11,4 fps com helper (~14,9 sem helper), `read_ms` ~9 ms.
- Final (+ pool 2D VBO):
  - Loop SDL típico **68–76 fps** (mediana 70,0; faixa 64,7–100,9 em 90
    amostras de `app_sdl_roku.log`; status /8123 `75,4` no runtime final).
  - Helper DirectFB (apresentação): **32–33 fps** (mediana 32,7;
    `copy_ms≈3,95`, `flip_ms≈26,5`; teto do `surf->Flip()`).
  - `read_ms` mediano **5,91 ms**, `convert_ms` mediano **1,86 ms**.

## Instalação final

- Slot/runtime: `5533` / `5533` (`/nvram/miragem/apps/fruitninja.meta`).
- ZIP persistente: `/nvram/miragem/apps/packages/fruitninja.zip`, 3367996 B,
  MD5 `601110fd6cda61b9273984bc5c95dab0`.
- ZIP da view: `/nvram/plugins/5533.zip`, mesmo MD5.
- Binário `bin/fruit-ninja`: MD5 `b9a00871ef29f0411efd328cd76f5f94`.
- Launch ECP: `/launch/5533` → active-app `5533` `Fruit Ninja`;
  `final_runtime_check.txt` confirma `mode=logical`, `fps=68,5–75,9`,
  helper `33,1–33,3 fps`, áudio ALSA `state: RUNNING`.

## Estado final da TV

- Jogo/helper encerrados (0 processos), porta **8123 CLOSED**.
- `active-app` = `tvinput.hdmi1` (Xbox).
- Root `uid=0`; superroot `chroot_findtask=0`, `grsec_lock=0`.
- Fruit Ninja instalado (`slot=5533`, runtime `5533`), meta/pacotes/backup
  preservados.
- Metas/MD5s de Doom (`696778`/`696778mir`, `1f362d8604a447bcf786130a12ac7e0f`),
  Half-Life/xash3d (`291714`/`291714mir`, `a44a23ea8dda89cfe3150a0b93f8a7ba`)
  e Quake (`696684`/`696684mir`, `1f549df8228c45bcc88770f2f345e282`)
  inalterados; `/nvram/plugins` com 98 entradas + `.miragem_view` e os zips
  `5533.zip`, `696684mir.zip`, `696778mir.zip`, `291714mir.zip` conferidos.
- Sem reboot, sem flash, sem commit/push.

## Evidências

- `menu.png`, `mode_select.jpg`, `classic_slice_score.{png,jpg}` (HUD SCORE 1),
  `pause.{png,jpg}` (`PAUSED`).
- `app_fruitninja.log`, `app_sdl_roku.log`, `app_sdl_helper.log`,
  `app_sdl_remote.log` (gameplay, Classic, SFX, PauseScreen, ESC, FPS).
- `final_runtime_check.txt`, `final_state.txt`, `status_8123_final.json`,
  `install_final_reapply.log`, `install_apply.log`, `install_update.log`,
  `post_install_status.json`.
- `direct/` — validação funcional histórica antes da otimização (4–6 fps).
