# Fruit Ninja — Roku NDK port

Target: Roku TV H536X (Roku OS 15.0.4.5537, ARMv7 Cortex-A55, glibc 2.38
**soft-float ABI**, GLES2/3 via `/lib/libmali.so.0`, `/dev/fb1`/DirectFB).
Reuses the SDL2 + GLES2 backend from the webOS/Linux port (`mainSDL.cpp`,
`GameSDL.cpp`, `InputTranslatorSDL`, `DisplayManagerSDL`, `SoundManagerSDL`,
`FileSystemPosix`) and links against the **SDL2 Roku** soft-float port at
`/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/`.

## Status

| Piece | State |
|---|---|
| CMake target `FRUIT_PLATFORM_ROKU` (`FRUIT_GL_API=ES2`, `FN_TTF_BACKEND=stb`) | **ready** |
| Cross ARM **softfp** build of the whole game + tinyxml2 + libwebp | **ready** |
| Final link against SDL2 Roku `libSDL2-2.0.so.0`, `libmali.so.0`, TV glibc/libstdc++ | **ready** — `build/roku/fruit-ninja` |
| ABI validation (`tools/roku/check_abi.py`: e_flags 0x5000200, GLIBC <= 2.38, GLIBCXX <= 3.4.33, symbols) | **passes** |
| Headless `qemu-arm` smoke (`--help`, missing-data diagnostics) | **passes** |
| External USB data path (`--data-dir`, `FN_DATA_DIR_OVERRIDE`, compiled default) | **ready** — reads from USB via `FileSystem_Direct`/stdio, never copies to `/tmp` |
| Save path (`SDL_GetPrefPath`, fallback `/tmp/fruitninja`, `--save-dir`/`FN_SAVE_DIR_OVERRIDE`) | **ready** (persistence depends on SDL2 Roku's pref path / `--save-dir`) |
| Game data `FruitNinjaBada/Data` (Bada v1.6.1 dump) | **not in repo / not downloaded** — user must supply their own copy on USB |
| On-device validation (TV, input, audio, FPS) | **not run here** (TV reserved for another agent; needs data + deploy) |
| NDK package sketch (`pack_ndk.sh`) | **sketch only** — assembles `build/roku/ndk/` + zip, installs nothing |

Without `FruitNinjaBada/Data` the game **cannot be played**: only build,
link, ABI checks, `--help` and missing-data diagnostics work. No proprietary
game assets are downloaded or committed.

## Critical ABI: softfp (not hard-float)

Roku's `glibc` / `libstdc++` / `libm` / `libgcc_s` are built for the
**soft-float calling convention** (`e_flags 0x5000200`). The Debian
`arm-linux-gnueabihf` cross toolchain defaults to hard-float (`0x5000400`),
which Roku's `ld-linux.so.3` rejects for DSOs and which mis-calls
`libm`/`strtod`. Everything (including tinyxml2, libwebp, GLES/mali users and
our stub fallback) is therefore built with:

```
-march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp
```

`tools/roku/roku.toolchain.cmake` generates, per build tree:
- wrappers (`build/roku/roku-toolchain/arm-linux-gnueabihf-{gcc,g++,ar,...}`)
  that set the host `LD_LIBRARY_PATH` needed by the extracted cross binutils
  and always pass the softfp flags + `--sysroot`;
- a `gnu/stubs-soft.h` / `gnu/lib-names-soft.h` header shim
  (`build/roku/roku-softfp-include/`);
- crt objects stripped of hard-float `.ARM.attributes`
  (`build/roku/roku-crt/`, from the TV glibc-dev / GCC crt files);
- TV library linker scripts (`build/roku/roku-tvlib/`): `libc.so` ->
  `libc.so.6` + `libc_nonshared.a` + TV `ld-linux.so.3`; `libm/libdl/
  libpthread/librt/libgcc_s/libatomic` and dynamic `libstdc++.so.6` from
  `/tmp/opencode/glibc-arm`;
- wrappers link with `-nostdlib -no-pie -Wl,--no-warn-mismatch
  -Wl,--dynamic-linker=/lib/ld-linux.so.3` and explicit TV libs
  (`-lstdc++ -latomic -lc -lm -ldl -lpthread -lrt -lgcc_s`).

Never use `-static-libstdc++`/`-static-libgcc` for Roku: the toolchain's
static libs are hard-float; the TV's dynamic `libstdc++.so.6` (GLIBCXX <=
3.4.33) and `libgcc_s.so.1` are soft-float. GLES2/EGL symbols are linked
directly from the TV's `/lib/libmali.so.0` (via the extracted copy
`gfx-dump/libmali.so.0`; `DT_NEEDED` is the SONAME `libmali.so.0`).

## Build / link (real SDL2 Roku)

```sh
bash tools/roku/build.sh
```

Defaults auto-detect everything:

| Input | Default |
|---|---|
| `ROKU_TC_ROOT` | `/home/teogabriel/tc/armhf-glibc` (GCC 14 cross + sysroot headers) |
| `ROKU_TV_SYSROOT` | `/tmp/opencode/glibc-arm` (TV glibc 2.38, `ld-linux.so.3`, `libstdc++.so.6`, `libasound.so.2`) |
| `ROKU_SDL2_PREFIX` | `<repo>/../../miragem-repo/apps/roku-sdl2` |
| `ROKU_SDL2_INCLUDE_DIR` | `$ROKU_SDL2_PREFIX/include/SDL2` (generated `SDL_config.h`; fallback `../SDL/include`) |
| `ROKU_SDL2_LIB_DIR` | `$ROKU_SDL2_PREFIX/lib` |
| `ROKU_SDL2_LIB` | auto, shared preferred: `libSDL2-2.0.so.0`; `libSDL2.a` fallback |
| `ROKU_GL_LIB` | `<repo>/../../gfx-dump/libmali.so.0` |
| `FN_ROKU_DATA_DIR` | `/media/RW/ext1:/fruitninja/Data` (compiled default `FN_DATA_DIR`) |
| `Python3_EXECUTABLE` | `python3` (build-time asset staging only if data exists) |

Explicit command (equivalent):

```sh
ROKU_SDL2_PREFIX=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2 \
ROKU_SDL2_LIB=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/lib/libSDL2-2.0.so.0 \
ROKU_GL_LIB=/home/teogabriel/roku-2/gfx-dump/libmali.so.0 \
bash tools/roku/build.sh
```

`CLEAN=1` wipes `build/roku` first; a stale pre-softfp tree is wiped
automatically (marker `FN_ROKU_SOFTFP_ABI`). First configure fetches
tinyxml2 10.0.0 and libwebp v1.4.0 via `FetchContent` and cross-compiles them
softfp. FreeType is not needed (`FN_TTF_BACKEND=stb`, in-tree
`third_party/stb/stb_truetype.h`). In-tree Khronos GLES2/EGL headers live in
`tools/roku/include/` (compile-time types only; the game does not call EGL).

Outputs:
- `build/roku/fruit-ninja` — ARM32 softfp ELF, `e_flags 0x5000200`,
  `PT_INTERP /lib/ld-linux.so.3`, `DT_NEEDED` includes
  `libSDL2-2.0.so.0`, `libmali.so.0`, `libstdc++.so.6`, `libm.so.6`,
  `libc.so.6`, `libgcc_s.so.1`; `RUNPATH $ORIGIN/../lib`.
- `build/roku/libfruit-ninja-game.a`, `build/roku/src/engine/libmortar_engine.a`
  (softfp static archives).

Validation run automatically by `build.sh`:

```sh
python3 tools/roku/check_abi.py build/roku/fruit-ninja
readelf -h build/roku/fruit-ninja   # Flags: 0x5000200, soft-float ABI
readelf -l build/roku/fruit-ninja   # interpreter /lib/ld-linux.so.3
readelf -d build/roku/fruit-ninja   # NEEDED / RUNPATH
```

`check_abi.py` checks soft-float `e_flags`, interpreter, GLIBC <= 2.38,
GLIBCXX <= 3.4.33, CXXABI <= 1.3.15 and that every undefined symbol exists in
the TV libs + SDL2 Roku lib + `libmali.so.0`.

### Headless smoke (no TV)

`build.sh` runs these automatically after a successful link (qemu's `-L`
prefixes absolute guest paths, so the SDL2 Roku directory is passed as a
relative `LD_LIBRARY_PATH` from `build/roku/`):

```sh
cd build/roku
export QEMU_LD_LIB_PATH="$(realpath --relative-to=. ../../../../miragem-repo/apps/roku-sdl2/lib):$(realpath --relative-to=. ../../../../gfx-dump)"
LD_LIBRARY_PATH="$QEMU_LD_LIB_PATH" qemu-arm -L /tmp/opencode/glibc-arm ./fruit-ninja --help
# missing data (checked before SDL_Init, so it works under qemu):
LD_LIBRARY_PATH="$QEMU_LD_LIB_PATH" qemu-arm -L /tmp/opencode/glibc-arm ./fruit-ninja --data-dir /tmp/nope
# -> "[Roku] ERROR: data dir not found: /tmp/nope", rc=1
```

### Fallback when SDL2 Roku is absent

`tools/roku/linkcheck-stub.sh` is kept as an offline link fallback: it
generates a throw-away static stub for the `SDL_*` symbols and links the real
softfp objects (used before SDL2 Roku existed). It does **not** implement
video/audio/input and is not needed now that `libSDL2-2.0.so.0` exists.

## Runtime layout / SDL2 Roku

SDL2 Roku's offscreen/EGL video driver presents through
`bin/roku_display_helper` (DirectFB 1.4 `system=roku`) and serves the phone
remote on port 8123. The NDK layout is:

```
/pkg_/bin/fruit-ninja
/pkg_/bin/roku_display_helper
/pkg_/lib/libSDL2-2.0.so.0 -> libSDL2-2.0.so.0.3200.11
/pkg_/libDfb/...
```

`$ORIGIN/../lib` lets `fruit-ninja` find `libSDL2-2.0.so.0` in that layout.
The game renders the native **480x320** logical window by default (fastest
SDL2 Roku logical size; the helper letterboxes/scales to 1280x720); override
with `--window 640x480` or `--window 1280x720`. The SDL2 Roku video driver is
`offscreen` by default (no `SDL_VIDEODRIVER` needed); audio uses ALSA
`hw:0,1`; GLES2 context is created by SDL2 Roku via `libmali.so.0`.

Relevant SDL2 Roku environment variables (see
`miragem-repo/apps/roku-sdl2/README.md` for the full list):

| Variable | Default | Effect |
|---|---|---|
| `ROKU_SDL_PRESENT_MODE` | `logical` | logical tmpfs frame + DirectFB helper (recommended; `full` is slower) |
| `ROKU_SDL_SCALE` | `fit` | fit/letterbox to 1280x720 (`stretch`/`integer` also) |
| `ROKU_SDL_HELPER` | `1` | `0` disables the DirectFB helper |
| `ROKU_SDL_MIRROR_FB1` | `0` | `1` mirrors the logical frame to `/dev/fb1` for screenshots |
| `ROKU_REMOTE` / `ROKU_REMOTE_PORT` | `1` / `8123` | phone Wi-Fi remote server (`/pad`, `/slice`, `/status`) |
| `ROKU_ALSA_DEVICE` / `AUDIODEV` | `hw:0,1` | ALSA output device |
| `ROKU_SDL_LOG_DIR` | `/tmp/miragem` | SDL/helper logs + tmpfs frame |
| `ROKU_DISPLAY_HELPER` / `ROKU_LIBDFB_DIR` | auto | explicit helper / libDfb paths |

### Input

- SDL2 Roku's `/slice` phone touchpad injects absolute
  `SDL_MOUSEMOTION` + left `SDL_MOUSEBUTTONDOWN/UP`. `mainSDL.cpp` sets
  `SDL_HINT_MOUSE_TOUCH_EVENTS=1` (and disables touch->mouse), so SDL
  synthesizes `SDL_FINGER*` events consumed by the existing
  `InputTranslatorSDL` path. Motion mode (pointer/flick, default on for
  Magic Remote-style pointing) and drag mode both work; multi-touch works if
  SDL2 Roku emits multiple finger IDs.
- Roku Back is accepted as `SDL_SCANCODE_AC_BACK` (and ESC) in
  `GameSDL.cpp`; at the root screen it exits through the canonical back-bomb
  quit chain, during gameplay it pauses.
- Open the phone UI at `http://<tv>:8123/slice` for slicing (or `/pad`).
  For headless input testing, SDL2 Roku can post synthetic mouse events at
  normalized coordinates; the game does not need a separate input stub.

## Game data (external USB, read-only)

The port expects the user's own `FruitNinjaBada/Data` directory from a
legitimate Bada v1.6.1 copy (layout in `docs/resources.md`). It is not
shipped and must not be downloaded from third parties.

Runtime resolution order (`src/platform/AppDirSDL.cpp`):
1. `--data-dir <path>` or `--data-dir=<path>`;
2. `FN_DATA_DIR_OVERRIDE` environment variable;
3. compiled default `FN_DATA_DIR` = `/media/RW/ext1:/fruitninja/Data`
   (build override `-DFN_ROKU_DATA_DIR=...`).

The directory is the one containing `fonts/`, `input/`, `models/`, `xml/`,
`textures/`, `sfx/`, `stringtables/`. The missing-data check runs **before**
`SDL_Init` and prints `[Roku] ERROR: data dir not found: <path>` (rc=1).
Reads go straight through `FileSystem_Direct`/stdio from USB; nothing is
copied to `/tmp` or RAM.

Build-time staging (`tools/roku/stage-assets.cmake`): if
`FruitNinjaBada/Data` exists at the repo root, normal host staging runs
(SVG widgets via `svg-to-webp.py` needing Pillow + resvg-py, then
`stage-assets.py` WebP-transcoding textures); copy `build/roku/staging/Data`
to USB (`fruitninja/Data`, or pass `--data-dir`). Raw unstaged Tex1 files
also work (libwebp decoder is linked in). Without `FruitNinjaBada/Data`,
staging is skipped with a notice and the build succeeds.

Saves are separate from the read-only USB dir: `SDL_GetPrefPath` when
SDL2 Roku provides a writable path, else `/tmp/fruitninja` (RAM, lost on
reboot); override with `--save-dir <dir>` / `FN_SAVE_DIR_OVERRIDE`. For
persistent scores/settings, pass a persistent `--save-dir` or ensure the
SDL2 Roku pref path is persistent.

Audio uses raw `.wav.pcm` via `SoundManagerSDL` (`FN_OGG_AUDIO` stays OFF);
SDL2 Roku's ALSA backend is required at runtime.

## NDK package sketch

`bash tools/roku/pack_ndk.sh` (does **not** install anything on the TV)
assembles `build/roku/ndk/` and `build/roku/fruit-ninja-ndk.zip`:
`manifest`, `source/main.brs` (roNDK launcher passing
`FN_DATA_DIR_OVERRIDE=/media/RW/ext1:/fruitninja/Data` and SDL2 Roku env),
`components/FruitNinjaErrorScene.{xml,brs}`, `bin/fruit-ninja`,
`bin/roku_display_helper`, `lib/libSDL2-2.0.so.0`, `libDfb/...`.
No game assets are bundled.

## Final TV validation / performance fix (2026-12-19)

Validated on the H536X TV with the official Bada v1.6.1 Data on USB
(`/media/RW/ext1:/fruitninja/Data`) and the NDK package installed from
`miragem-repo/apps/fruitninja` (final slot/runtime `5533`, persistent ZIP
`/nvram/miragem/apps/packages/fruitninja.zip`, 3367996 B, MD5
`601110fd6cda61b9273984bc5c95dab0`; binary MD5
`b9a00871ef29f0411efd328cd76f5f94`).

### Root causes and fixes

1. **~130 ms `read_ms` / 5–6 fps — EGL config without an alpha channel:**
   the game did not request RGBA8, so the SDL2 Roku offscreen EGL setup picked
   an `alpha=0 / stencil=8` config. In that config `libmali`'s default-FBO
   `glReadPixels(RGBA)` (used by SDL2 Roku's logical presentation) took
   ~118–130 ms/frame at 480x320; a probe showed RGBA8 takes 2.85–3.55 ms.
   Fixed **in the port** (`src/mainSDL.cpp`, `FRUIT_PLATFORM_ROKU` block) by
   requesting `SDL_GL_RED/GREEN/BLUE_SIZE=8`, `SDL_GL_ALPHA_SIZE=8`,
   `SDL_GL_STENCIL_SIZE=0` before window/context creation. No SDL2 Roku
   backend patch was required.
2. **~50 ms/frame draw — 2D ring-VBO `glBufferSubData` stalls:** after the
   readback fix, profiling showed 2D/GL submission was dominant
   (`Flush2D` at ~415 flushes/s, ~1.8 ms per `glBufferSubData` on Mali).
   Enabled the existing webOS round-robin 2D VBO pool for Roku
   (`FRUIT_PLATFORM_WEBOS || FRUIT_PLATFORM_ROKU`) in
   `src/engine/render/Renderer.cpp`, `Renderer.h`, `RendererGL.cpp`.
   Temporary perf instrumentation was removed.

### Measured FPS (TV)

| Stage | SDL loop (`sdl_roku.log`/`/status`) | Helper presentation | `read_ms` | `convert_ms` |
|---|---:|---:|---:|---:|
| Before (alpha=0/stencil=8) | **~5–6 fps** | ~5–6 fps | ~118–130 ms | ~2 ms |
| RGBA8 fix only | ~11.4 fps with helper (~14.9 without) | ~11 fps | ~9 ms | ~2 ms |
| Final (+ 2D VBO pool) | **~68–76 fps** (median 70.0; 64.7–100.9 across 90 samples) | **~32–33 fps** (median 32.7; `copy_ms≈3.95`, `flip_ms≈26.5`) | **~5.5–6.2 ms** (median 5.91) | **~1.8 ms** (median 1.86) |

The final relaunch check on slot `5533` showed SDL `fps=68.5–75.9` (status
`75.4`), helper `33.1–33.3 fps`, `mode=logical`, `glReadPixels format=RGBA`.
The ~32–33 fps presentation cap is DirectFB `system=roku` `surf->Flip()`
(~26 ms); the game loop itself is comfortably above 60 fps.

### Roku OSD on top

Presentation uses SDL2 Roku `ROKU_SDL_PRESENT_MODE=logical`: the 480x320
logical frame goes through the shared tmpfs frame and
`roku_display_helper` (DirectFB `system=roku`) into a **normal app layer of
the IPC compositor** scaled/letterboxed to 1280x720 (`rect=(100,0 1080x720)`).
Roku's system OSD (volume/Home/system) is a higher compositor layer, so it
is drawn over the game. This is expected SDL2 Roku compositor behavior, not a
game overlay or framebuffer corruption.

### TV test coverage / final state

- ECP `/launch/5533` → active app `5533` `Fruit Ninja`; menu, Mode Select via
  `/slice`, Classic gameplay (`MainScreen 14 -> 17`), fruit slicing/HUD
  `SCORE 1`, game over (`New-best-score`), ESC pause (`PauseScreen 0→2→3`,
  `PAUSED`) and ESC resume (`3→4→0`) validated.
- Audio: `Audio opened: freq=16000 ch=1 fmt=32784 samples=256`; music/SFX
  logs; ALSA `/proc/asound/card0/pcm0p/sub0/status` `state: RUNNING`.
- Saves: `FruitySave.xml` (`version="1.6.1"`, `CLASSIChighscore="1"`) and
  `ItemSave.xml` written in the app save dir.
- Final cleanup: Home closed game + helper, `fruitninja_processes=0`, port
  **8123 CLOSED**; ECP `/launch/tvinput.hdmi1` restored Xbox (`tvinput.hdmi1`).
- Integrity: root `uid=0`; superroot `chroot_findtask=0`, `grsec_lock=0`;
  Doom/dev `696778`/`696778mir`, Half-Life/xash3d `291714`/`291714mir` and
  Quake `696684`/`696684mir` metas/MD5s unchanged; `/nvram/plugins` view
  restored (98 entries + `.miragem_view`) with verified `5533.zip`,
  `696684mir.zip`, `696778mir.zip`, `291714mir.zip`. No reboot, no flash,
  no commit/push.
- Evidence lives in `miragem-repo/apps/fruitninja/evidence/` (`SUMMARY.md`,
  `final_state.txt`, `final_runtime_check.txt`, screenshots, logs).
- Session-only state: slot retag, mount watcher, `/tmp/miragem` and saves are
  RAM; after reboot re-enable root+superroot and rerun
  `ROKU_HOST=192.168.18.76 bash apps/fruitninja/apply.sh`. Game Data must be
  supplied by the user on USB at `/media/RW/ext1:/fruitninja/Data`.

## Files added/changed

- `tools/roku/roku.toolchain.cmake` — softfp toolchain wrappers, header
  shim, stripped crt, TV libc/libstdc++ linker scripts.
- `tools/roku/build.sh` — configure/build/link against SDL2 Roku + libmali,
  ABI check, qemu smoke, compile-only fallback.
- `tools/roku/check_abi.py` — soft-float e_flags / interpreter / GLIBC /
  GLIBCXX / symbol closure validator (knows SDL2 Roku + libmali dirs).
- `tools/roku/stage-assets.cmake` — data-present staging / data-absent skip.
- `tools/roku/linkcheck-stub.sh` — fallback offline SDL2 stub link check.
- `tools/roku/pack_ndk.sh` — NDK package sketch (manifest/launcher).
- `tools/roku/include/` — Khronos GLES2/EGL/KHR headers for ES2 compile.
- `CMakeLists.txt`, `src/engine/CMakeLists.txt`, `src/game/CMakeLists.txt` —
  `FRUIT_PLATFORM_ROKU` branch (ES2, stb TTF, SDL2 Roku shared/static,
  libmali, external `FN_DATA_DIR`, RPATH `$ORIGIN/../lib`, stage hook).
- `src/mainSDL.cpp` — Roku `--help`/`--data-dir`/`--save-dir`, early
  missing-data error before SDL_Init, 480x320 logical window default,
  explicit RGBA8888/stencil=0 EGL attributes (fixes ~130 ms libmali
  `glReadPixels(RGBA)` stall).
- `src/engine/render/Renderer.cpp`, `Renderer.h`, `RendererGL.cpp` — pooled
  2D VBO path (`FRUIT_PLATFORM_WEBOS || FRUIT_PLATFORM_ROKU`) to avoid
  Mali `glBufferSubData` stalls (draw ~50 ms → ~5–6 ms/frame).
- `src/GameSDL.cpp` — Roku `AC_BACK`, data-dir reuse, screenshot compiled out.
- `src/platform/AppDirSDL.{h,cpp}` — `fn_roku_resolve_data_dir`.
- `src/platform/SaveDirSDL.{h,cpp}` — Roku save path.
- `src/game/LicensingRoku.cpp` — `dlsym`-guarded `SDL_OpenURL`.

## Fixtures in this repo

No proprietary game data is present (`FruitNinjaBada/Data` absent). In-repo
test assets are only the project's own widget SVGs
(`assets/ui-widgets/*.svg`) and test goldens/traces under `tests/`. Roku does
not build the host CTest suite; host tests remain the place for portable
logic tests.
