# Xash3D FWGS + HLSDK-portable — build ARM/glibc para Roku

Notas de build/ABI copiadas do diretório de trabalho original
(`ports/xash3d`) para `apps/xash3d/build/` neste repositório.

> **Dados do Half-Life NÃO estão no repositório, no ZIP nem aqui.** Este
> diretório leva somente scripts, toolchain e notas de build. O app exige a
> cópia legal do usuário no pendrive em `/media/RW/ext1:/hl/valve`.

Diretório de trabalho original: `/home/teogabriel/roku-2/ports/xash3d`

## ⚠️ Descoberta crítica de ABI (soft-float ABI do Roku)

O CPU do Roku H536X é Cortex-A55 (ARMv7 com VFP/NEON), mas as bibliotecas de
sistema do Roku OS (glibc 2.38, `libstdc++`, `libgcc_s`, `libm`, `libRokuNDK`)
extraídas em `/tmp/opencode/glibc-arm` têm **ABI soft-float**:

```
$ readelf -h /tmp/opencode/glibc-arm/lib/libc.so.6 | grep Flags
  Flags: 0x5000200, Version5 EABI, soft-float ABI   (ld.so, libc, libm, libpthread, libgcc_s, libstdc++)
```

O toolchain Debian `/home/teogabriel/tc/armhf-glibc` gera por padrão ABI
hard-float (`0x5000400`). Consequências verificadas em `qemu-arm` com a glibc do
Roku:

1. O `ld-linux.so.3` do Roku **rejeita qualquer `.so` hard-float** com
   `internal error` (teste: DSO hard-float dá erro; o mesmo DSO com e_flags
   `0x5000200`/soft carrega normalmente).
2. Código hard-float chamando `sinf/sin/sqrt/strtod` da libm/libc do Roku
   recebe resultados errados (os argumentos/retorno vão em registradores VFP,
   mas a lib do sistema usa os registradores inteiros da convenção soft).

Por isso o build final foi feito com **`-mfloat-abi=softfp`** (usa instruções
VFP, mas convenção de chamada soft = compatível com as libs do Roku), linkado
diretamente contra as libs glibc 2.38 do Roku e com e_flags `0x5000200` nos
artefatos finais. O resultado foi validado no `qemu-arm` com as libs do Roku:
`sin(0.5)`/`sinf`/`strtod` retornam valores corretos e o servidor HL carrega o
mapa `c0a0`.

> **Impacto para a SDL2 Roku (outro agente):** `libSDL2` também precisa ser
> compilada com ABI soft (`-mfloat-abi=softfp`, e_flags sem `EF_ARM_ABI_FLOAT_HARD`,
> por exemplo usando `toolchain/arm-linux-gnueabihf-roku-glibc.cmake`/wrappers
> gerados por `build_arm.sh`). Um `.so` hard-float será rejeitado pelo loader
> do Roku; se for `.a` hard-float, não poderá ser linkado junto com os objetos
> softfp. Chamadas GLES/EGL também devem seguir a ABI soft (ou usar
> `__attribute__((pcs("aapcs")))` nos protótipos, como
> `SOFTFP_LINK`/`__softfp` em outros ports).

## 1. Fontes, commits e licenças

Clonados com submodules em `/home/teogabriel/roku-2/ports/xash3d/`:

| Repositório | Commit (master) | Data | Observação |
|---|---|---|---|
| `xash3d-fwgs` (https://github.com/FWGS/xash3d-fwgs) | `8bf7e770d8ca5d78392c5f7543dfbbd4a390ad3c` | 2026-12-18 | `git describe` sem tag; tags remotas só `v0.20` e `continuous-*`. Submodules usados: `mainui a247761`, `xash-extras f1d05ec`, `MultiEmulator e369abc`, `bzip2 66c46b8`, `libogg 7cf42ea`, `vorbis bb4047d`, `opus 82ac57d`, `opusfile 3ecc22a`, `mpg123 20c59b0`, `mbedtls 7238fc3`, `libbacktrace 0b9b49cf`, `library_suffix 1586236`, `freevgui 410c35c` |
| `hlsdk-portable` (https://github.com/FWGS/hlsdk-portable) | `b562490665c48d273f352d62228577cd003c4d92` | 2026-11-22 | branch `master`; sem tag de release (só `continuous-*`/`gravgun-1.0`). Submodule `freevgui 73bfb46` |

Licenças:
- **Xash3D FWGS**: GPLv3-or-later nos headers dos fontes (ex.:
  `engine/common/sys_con.c`, `engine/common/lib_common.c`). O repositório não
  tem arquivo `LICENSE`/`COPYING` na raiz; dependências de terceiros mantêm
  suas licenças (mbedtls Apache-2.0, bzip2/opus/ogg/vorbis/mpg123/libbacktrace
  BSD/LGPL conforme o componente, freevgui MIT, etc.).
- **hlsdk-portable**: arquivo `LICENSE` na raiz = *Half-Life 1 SDK License*
  (Valve). Permite uso/modificação/distribuição gratuita de jogos modificados,
  sem uso comercial sem permissão da Valve; distribuições do SDK devem incluir
  o `LICENSE`. Código do cliente/servidor também tem headers Valve/Id
  (`Copyright (c) 1996-2002, Valve LLC. All rights reserved.`). `freevgui` é MIT.
- **Dados do Half-Life**: proprietários da Valve; copiados apenas localmente
  para teste, não devem ser redistribuídos em repositório/pacote público.

## 2. Build (`build_arm.sh`)

Arquivos criados:
- `build_arm.sh` — gera wrappers/shim/linker scripts e compila os dois projetos.
- `toolchain/arm-linux-gnueabihf-roku-glibc.cmake` — toolchain CMake equivalente
  (para SDL2/outros projetos; testado com `cmake 4.5.1` em hello world ARM).
- `toolchain/shim/gnu/{stubs-soft.h,lib-names-soft.h}` — harness de headers
  para compilar `-mfloat-abi=softfp` com os headers do sysroot Debian.
- `toolchain/tvlib/lib*.so` — linker scripts apontando para as libs glibc
  2.38 do Roku (`/tmp/opencode/glibc-arm`), evitando libs 2.41 do sysroot.
- `toolchain/arm-roku-{gcc,g++,ar,ranlib,strip,objdump,objcopy}` — wrappers
  gerados pelo script (`LD_LIBRARY_PATH` do toolchain, `--sysroot`,
  `-mfloat-abi=softfp`, `-nodefaultlibs` + `-lstdc++/-lgcc_s/-lm/-lc/-latomic`,
  `-Wl,--dynamic-linker=/lib/ld-linux.so.3` em executáveis).
- `check_abi.py` — confere símbolos versionados dos ELF contra
  `/tmp/opencode/glibc-arm` (detecta GLIBC > 2.38 e símbolos ausentes).

Comando (a partir de `/home/teogabriel/roku-2/ports/xash3d`):
```sh
# build completo reprodutível (hlsdk + xash)
CLEAN=1 ALLOW_TEMP_SDL2=1 ./build_arm.sh
# ou usando uma SDL2 Roku específica:
SDL2_PREFIX=/caminho/para/sdl2 ./build_arm.sh
# alvos individuais: ./build_arm.sh hlsdk | xash | all
```
`ALLOW_TEMP_SDL2=1` só é usado enquanto a SDL2 Roku não existe: compila uma
SDL2 2.32.10 softfp mínima (sem drivers de vídeo/áudio) em
`/tmp/opencode/sdl2-temp` apenas para validar o link. O script também aplica
`patch_elf_soft` nos artefatos finais (limpa `EF_ARM_ABI_FLOAT_HARD` e marca
`EF_ARM_ABI_FLOAT_SOFT`, `0x5000400 -> 0x5000200`).

Opções de build usadas:
- HLSDK: `python3 ./waf configure -T release --disable-werror` (waf; gera
  `client_armv7l.so` e `hl_armv7l.so` — o sufixo fica `armv7l` porque
  `public/build.h` detecta `XASH_ARM_SOFTFP`).
- Xash3D FWGS: `python3 ./waf configure -T release -s $SDL2_PREFIX
  --disable-gl --enable-gles3compat --enable-bundled-deps --enable-stbtt
  --disable-werror` (renderer **`ref_gles3compat`** / `libref_gles3compat.so`;
  demais renderers desligados; deps empacotadas: mbedtls, opus/opusfile,
  vorbis/ogg, mpg123, bzip2, zlib/miniz, libbacktrace, MultiEmulator; mainui
  com stb_truetype, sem freetype).
- Tempo de build medido nesta máquina (2 cores): HLSDK ~2m15s; Xash ~4m30s
  (mais ~1m para SDL2 temp).

## 3. Artefatos ARM (`artifacts/`)

Todos são ELF32 ARM, EABI5, **soft-float ABI (`0x5000200`)**, interpreter
`/lib/ld-linux.so.3` no executável, `RUNPATH=$ORIGIN`, `GLIBC <= 2.38` e sem
símbolos ausentes nas libs do Roku (`check_abi.py`: `missing: []`,
`GLIBC>2.38: []`, CXXABI <= 1.3.9, GLIBCXX_3.4 — o Roku tem 3.4.33).

| Arquivo | Tamanho | NEEDED |
|---|---:|---|
| `artifacts/xash3d` | 80.228 B | `libm.so.6`, `libstdc++.so.6`, `libatomic.so.1`, `libgcc_s.so.1`, `libc.so.6` |
| `artifacts/libxash.so` | 13.999.680 B | `libm.so.6`, `libSDL2-2.0.so.0`, `libgcc_s.so.1`, `libc.so.6` |
| `artifacts/libref_gles3compat.so` | 1.592.580 B | `libm.so.6`, `libgcc_s.so.1`, `libc.so.6` |
| `artifacts/libmenu.so` | 6.745.264 B | `libstdc++.so.6`, `libgcc_s.so.1`, `libm.so.6`, `libc.so.6` |
| `artifacts/filesystem_stdio.so` | 631.712 B | `libstdc++.so.6`, `libgcc_s.so.1`, `libc.so.6` |
| `artifacts/valve/extras.pk3` | 1.699.422 B | (dados do engine: fontes/touch/controllerdb) |
| `artifacts/valve/cl_dlls/client_armv7l.so` | 660.752 B | `libstdc++.so.6`, `libgcc_s.so.1`, `libm.so.6`, `libc.so.6` |
| `artifacts/valve/dlls/hl_armv7l.so` | 1.085.768 B | `libstdc++.so.6`, `libgcc_s.so.1`, `libm.so.6`, `libc.so.6` |

Total `artifacts/`: ~26,5 MB (libs do engine sem strip/debug; com
`arm-linux-gnueabihf-strip --strip-unneeded` ficam ~3,1 MB: `libxash.so`
2,1 MB, `libmenu.so` 530 KB, `libref_gles3compat.so` 266 KB,
`filesystem_stdio.so` 133 KB). Os `.so` do HLSDK já estão stripped.

Nomes/loader (o `liblist.gam` original **não** foi alterado):
- Engine acha `dlls/hl_armv7l.so` e `cl_dlls/client_armv7l.so` pelo esquema
  de nomes (`armv7l` = soft ABI; `armv7hf` só sairia em build hard-float).
- Renderer: `libref_gles3compat.so` (prefixo `lib` POSIX + `ref_gles3compat`).
- Menu: `libmenu.so` na raiz do engine (fallback `cl_dlls/menu_*` → `libmenu.so`).
- Filesystem: `filesystem_stdio.so`.
- `extras.pk3`: em Linux não é montado automaticamente; exportar
  `XASH3D_EXTRAS_PAK1=$BASEDIR/valve/extras.pk3` (como o AppRun oficial) para
  fontes/touch/controllerdb do mainui.

## 4. Dados do Half-Life (`/home/teogabriel/roku-2/ports/hl-data/valve`)

Origem (Windows, somente leitura via SSH):
`C:\Program Files (x86)\Steam\steamapps\common\Half-Life\valve`.
Transferência via `ssh ... cmd /c tar -cf - ... | tar -xf -` (bsdtar do
Windows; velocidade medida ~3,4 MB/s no arquivo `halflife.wad` de 38 MB).

Mapa do `valve/` original: **534.059.013 B (509,32 MiB)**, 4.272 arquivos;
diretórios principais (tamanhos `du` locais): `maps` ~217M (125
`.bsp` + 98 `maps/graphs`), `sound` ~65M (2542 `.wav`), `media` ~61M (27 mp3 +
avi/webm), `halflife.wad` 37M, `gfx` ~30M (skyboxes `gfx/env` 27M), `resource`
~26M (backgrounds/menu), `models` ~21M (323 `.mdl`), `overviews` ~21M,
`sprites` ~17M, `xeno.wad` 6,3M, além de WADs/configs/`events`/`liblist.gam`.

Copiado para `hl-data/valve`:
- Todo o `valve/` **exceto** `SAVE/` (3.313.952 B, saves do usuário),
  `cl_dlls/` (6.791.661 B) e `dlls/` (10.514.680 B) originais (binários
  Windows/OSX/Linux x86 não usados; substituídos pelos nossos ARM em
  `cl_dlls/client_armv7l.so` e `dlls/hl_armv7l.so`). Nada do diretório raiz do
  Half-Life (`.dll` do Windows, `htmlcache`, `hw.dll`, `valve_hd`) foi copiado.
- Adicionados: `cl_dlls/client_armv7l.so`, `dlls/hl_armv7l.so` (HLSDK ARM) e
  `extras.pk3` (asset do engine, não da Valve).
- `valve_hd/` (medido no Windows: 115 arquivos, 9.067.684 B) **não** foi
  copiado; é opcional (HD models/backgrounds do HL25) e pode ser adicionado
  depois se desejado.
- Conferência de tamanho: 513.438.720 B (esperado após exclusões) +
  1.746.520 B (libs ARM) + 1.699.422 B (extras.pk3) = **516.884.662 B
  (492,94 MiB)**, 4.246 arquivos; `du -sh` = 503M (blocos alocados). A cópia
  dos 4.243 arquivos originais restantes foi conferida byte a byte pela soma
  (bateu exatamente).

Conteúdo essencial presente: `liblist.gam`, `config.cfg`, `skill.cfg`,
`valve.rc`, `gfx.wad`, `halflife.wad`, `xeno.wad`, `decals.wad`,
`liquids.wad`, `fonts.wad`, `maps/c0a0.bsp`… (125 BSPs), `models/`,
`sound/`, `sprites/`, `gfx/`, `resource/`, `overviews/`, `media/`,
`cl_dlls/`, `dlls/`. `liblist.gam` tem `gamedll_linux "dlls/hl.so"` e é
convertido em memória pelo engine para `dlls/hl_armv7l.so`; o campo original
foi preservado.

Steam/DRM/mods:
- O Xash3D FWGS é engine open-source e lê os arquivos locais de `valve/`;
  **não** usa `steam_api.dll` nem burla DRM/Steam. O `valve/steam_appid.txt`
  (conteúdo `70`) e `steam.inf` vieram do jogo do usuário e são inofensivos
  (não obrigatórios). O usuário precisa ter o Half-Life legítimo no Steam.
- Foco em `valve` (single-player). Xash FWGS suporta mods via `-game <dir>`
  com `liblist.gam`/`gameinfo.txt`, mas `cstrike`/outros não foram baixados
  nem compilados aqui; precisariam dos dados e das libs do mod (HLSDK base
  compila `hl`, não `mp`/`cs`).

## 5. SDL2 Roku: o que falta

Em `/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2` existia, no momento
da checagem, apenas o esqueleto (`third_party/alsa/lib/libasound.so` → symlink
para `/tmp/opencode/glibc-arm/lib/libasound.so.2`, `tools/gen_html.py`,
`web/index.html`); **não havia `libSDL2` nem `include/SDL2` nem script de
build** ainda.

Para linkar/rodar no Roku, a SDL2 Roku precisa fornecer:
1. Prefixo com `include/SDL2/*.h` (headers SDL2 2.x, ex. os de
   `/home/teogabriel/roku-2/ports/SDL/include`, somente lidos) e
   `lib/libSDL2.so` (SONAME `libSDL2-2.0.so.0`; preferir `.so` a `.a` para
   entrar em `libxash.so`).
2. **ABI softfloat** (`-mfloat-abi=softfp`, e_flags `0x5000200`), com
   convenção de chamada compatível com glibc/libstdc++ do Roku; pode usar
   diretamente `toolchain/arm-linux-gnueabihf-roku-glibc.cmake` ou os wrappers
   `toolchain/arm-roku-gcc` gerados por `build_arm.sh`.
3. Implementação de vídeo com `SDL_WINDOW_OPENGL` + `SDL_GL_CreateContext`/
   `SDL_GL_MakeCurrent`/`SDL_GL_SwapWindow`/`SDL_GL_LoadLibrary` via EGL/GLES
   3.2 (`/dev/mali0`), além de `SDL_GetBasePath`/`SDL_GetPrefPath`,
   áudio/input/joystick do Roku. O renderer `ref_gles3compat` (gl2_shim) seta
   `SDL_GL_CONTEXT_PROFILE_MASK=ES` e usa `SDL_GL_*`; GLES functions são
   chamadas pela ABI do processo (por isso tudo softfp).
4. Quando existir, configurar `SDL2_PREFIX=/caminho/do/prefixo` e rodar
   `./build_arm.sh xash` (o script detecta prefixo diferente, reconfigura e
   relinka `libxash.so`/`xash3d`). Se a SDL2 Roku tiver dependências extras
   (ex.: `libasound.so.2`, `libmali.so.0`, `libRokuNDK.so`), coloque esses
   diretórios no `-Wl,-rpath-link`/`LD_LIBRARY_PATH` de build (hoje o wrapper
   usa `rpath-link` das libs do Roku + `$SDL2_PREFIX/lib` via waf).
   Hoje `artifacts/` está linkado contra a SDL2 temporária softfp
   (`NEEDED libSDL2-2.0.so.0`); se a SDL2 Roku final tiver o mesmo SONAME e
   exportar a API SDL2 padrão, o binário já resolve os símbolos, mas
   re-linkar com o prefixo real é o recomendado.

## 6. Testes executados (sem TV)

- `check_abi.py` em todos os 7 binários: `missing: []`, `GLIBC>2.38: []`.
- `readelf -h`: todos e_flags `0x5000200` (soft-float ABI); `readelf -l
  artifacts/xash3d`: `INTERP /lib/ld-linux.so.3`; `readelf -d`: apenas libs
  do Roku + `libSDL2-2.0.so.0` (+ `$ORIGIN` runpath).
- `qemu-arm -L /tmp/opencode/glibc-arm` com `LD_LIBRARY_PATH` apontando para
  glibc 2.38 do Roku + SDL2 temp softfp: **dlopen(RTLD_NOW)** de
  `libref_gles3compat.so`, `filesystem_stdio.so`, `libmenu.so`, `libxash.so`,
  `client_armv7l.so`, `hl_armv7l.so` → todos `ok` (loader do Roku aceita os
  soft-flag).
- **Teste real de engine + HLSDK + assets (modo dedicado, sem GL)**:
  ```sh
  mkdir .qemu-test && cp -a artifacts/{filesystem_stdio.so,libmenu.so,libref_gles3compat.so,libxash.so,xash3d} .qemu-test/
  cp /tmp/opencode/sdl2-temp/lib/libSDL2-2.0.so.0 .qemu-test/
  cp -al /home/teogabriel/roku-2/ports/hl-data/valve .qemu-test/valve   # hardlinks (mesmo fs)
  cd .qemu-test && timeout 120 qemu-arm -L /tmp/opencode/glibc-arm \
    -E LD_LIBRARY_PATH=$PWD:/tmp/opencode/glibc-arm/lib:/tmp/opencode/glibc-arm/usr/lib \
    -E XASH3D_EXTRAS_PAK1=$PWD/valve/extras.pk3 \
    ./xash3d -dedicated -dev 1 -console +map c0a0
  ```
  Saída (recortada): `filesystem_stdio successfully loaded`,
  `FS_AddGameHierarchy( valve )`, `Dll loaded for game "Half-Life"`,
  `Spawn Server: c0a0`, `*Graph Loaded!`, `4 player server started`,
  `level loaded at 1.33 sec`. Avisos não fatais: `SV_LoadProgs: couldn't get
  physics API`, IPv6 `Invalid hostname: 'debian'` (host do PC) e cvars
  `room_type`/`v_dark`/`voice_serverdebug` (HL25). O processo ficou rodando
  até o timeout (servidor dedicado normal). O diretório `.qemu-test` foi
  removido depois.
- **Não foi possível testar o cliente até o menu** neste PC: a SDL2 temp de
  validação não tem driver de vídeo/EGL/GLES (nem o qemu tem GPU/EGL), então
  `SDL_Init` falha em `No available video device` antes de criar contexto
  GLES. O carregamento dinâmico de menu/renderer/client DLL foi validado por
  dlopen + ABI/ELF; o teste visual do menu depende da SDL2 Roku + roNDK na TV.

## 7. Riscos e pendências

- **Crítico**: SDL2 Roku precisa ser softfp; SDL2 hard-float falha no loader
  do Roku e/ou corrompe chamadas GLES/libm. Coordenar com o agente da SDL2.
- GLES: `ref_gles3compat` exige contexto GLES 3.x/EGL funcional na SDL2 Roku;
  sem isso o engine pede renderer mas não inicializa (alternativa não gerada:
  renderer `soft`/`null`; poderia ser adicionado com `--enable-soft`/`--enable-null`).
- RAM (432 MB): build normal `XASH_LOW_MEMORY=0`; se OOM no device, reconfigurar
  com `--low-memory-mode=1` (ou 2) no waf e rebuildar. Assets (~493 MB) ficam em
  disco/USB; engine não carrega tudo em RAM.
- Paths/escrita: `basedir` vem de `SDL_GetBasePath()` (ou `XASH3D_BASEDIR`);
  `valve/` deve ficar ao lado dos binários ou usar `-rodir <dir>`. Saves
  (`config.cfg`, `SAVE/`) precisam de diretório gravável via
  `SDL_GetPrefPath` ou cwd gravável — a SDL2 Roku/launcher precisa prover isso;
  `SAVE/` original não foi copiado.
- `XASH3D_EXTRAS_PAK1` precisa ser exportado no launcher Linux/Roku para montar
  `valve/extras.pk3` (fontes/touch).
- Nomes das libs de jogo: `armv7l` (soft ABI). Se alguém gerar HLSDK
  hard-float (`armv7hf`) não vai casar com o engine soft nem carregar no Roku.
- `libxash.so` foi linkado contra SDL2 temp sem vídeo/áudio; o binário final
  precisa do relink com a `SDL2_PREFIX` real (e suas dependências de runtime:
  libSDL2, libasound/libRokuNDK/libmali conforme o pacote).
- Licenças: ao distribuir binários do HLSDK incluir `hlsdk-portable/LICENSE`;
  engine GPLv3 exige disponibilização do código correspondente; dados do
  Half-Life não entram em repo/pacote público.
- Nenhum commit/push foi feito; nenhuma alteração em `miragem-repo` nem
  `/home/teogabriel/roku-2/ports/SDL`; TV não foi tocada.

---

## 8. Finalização na TV H536X (2026-12-19) — validado ao vivo

- **SDL2 Roku real**: rebuild/link do Xash com `SDL2_PREFIX=/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2`
  (`build_arm.sh xash`); `check_abi.py` OK (softfp `0x5000200`, GLIBC<=2.38,
  sem símbolos ausentes) e `NEEDED libSDL2-2.0.so.0` em `libxash.so`.
- **Dados no pendrive**: `/media/RW/ext1:/hl/valve` — 4.246 arquivos,
  516.884.662 B; `md5sum -c` 4246/4246 OK. A extração inicial levou ~8 min
  (tar.gz 273 MB via HTTP/tvfetch custom, pois `wget` do Roku é bloqueado);
  um arquivo (`c1a2b.bsp`) e 34 mapas foram corrigidos/verificados depois.
- **Novo app NDK**: `miragem-repo/apps/xash3d/` (manifest, `source/main.brs`,
  `components/XashErrorScene.*`, imagens, launcher C softfp, `bin/` com
  engine + SDL2 helper + HLSDK libs, `lib/libSDL2-2.0.so.0`, `libDfb/`,
  `package.py`, `apply.sh`, `xash_mount_watch.sh`, `evidence/`).
  - ZIP `dist/xash3d.zip`: 6.921.740 B, md5 `a44a23ea8dda89cfe3150a0b93f8a7ba`, 29 arquivos.
  - Instalado com `tools/apps.sh install xash3d` no slot oculto seguro
    `291714` → `runtime_id=291714mir` (título Half-Life v1.0.1); `dev`/Doom
    e `696778` intactos.
- **Desafios do sandbox NDK resolvidos**: (1) chroot não tem `/media` e `/tmp`
  é tmpfs privado → `xash_mount_watch.sh` (daemon root de sessão, PID 14818)
  faz bind de `/media/RW/ext1:` e `/tmp/miragem` em `/tmp/plugin/<dir>`; (2)
  `dlopen` de `.so` no vfat do pendrive falha (`failed to map segment from
  shared object`) → launcher passa `-dll /pkg_/valve/dlls/hl_armv7l.so` e
  `-clientlib /pkg_/valve/cl_dlls/client_armv7l.so` (empacotados) mantendo
  dados no USB via `-rodir /media/RW/ext1:/hl`.
- **Teste real**: menu principal Half-Life em 640×480 lógico (letterbox
  960×720 em 1280×720), `Mali-G31`/`OpenGL ES 3.2`, `New game` via `/slice`
  → `c0a0` → `c0a0a` → `c0a0b` → `c0a0c` (intro trem/loading), input `/pad`
  girou a câmera (`/status applied=40`), SDL 30–38 fps, helper DirectFB
  ~30–32 fps; áudio ALSA abriu 44100 Hz (sem verificação auditiva). Reabertura
  pelo ECP após Home validada; saída limpa (sem processos, porta 8123
  fechada). TV deixada em **HDMI1 (Xbox)**.
- **Logs/evidências**: `miragem-repo/apps/xash3d/evidence/` e cópia em
  `ports/xash3d/evidence/` (`xash3d.log`, `sdl_*.log`, `status_8123.json`,
  frames PNG, `tv_md5check_final.txt`, `package.txt`, `abi_check.txt`,
  `tv_final_state.txt`, `evidence-summary.txt`).
- **Pendências/limitações**: saves/config em tmpfs de sessão (não persistem
  reboot); após reboot reativar root+superroot e rodar
  `ROKU_HOST=192.168.18.76 bash miragem-repo/apps/xash3d/apply.sh`; `-dev 1`
  deixa mensagens de debug na tela; 640×480 é 4:3 com barras laterais.
  Detalhes completos em `miragem-repo/apps/xash3d/README.md`.
