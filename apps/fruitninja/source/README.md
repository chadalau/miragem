# Fruit Ninja — fontes do port Roku

Esta pasta guarda o que foi adicionado ao upstream
`https://github.com/mariotaku/FruitNinja` (commit base
`a77cd73d5ba3e2d4c45922252823f77b1b9aabc6`) para o port Roku NDK:

- `fruitninja-roku.patch` — diff reproduzível contra o commit base, incluindo
  arquivos novos (`src/game/LicensingRoku.cpp` e `tools/roku/**`) e as
  alterações em `CMakeLists.txt`, `README.md`, `src/mainSDL.cpp`,
  `src/GameSDL.cpp`, `src/engine/`, `src/platform/` e `src/game/CMakeLists.txt`.
- `tools/roku/` — cópia completa das ferramentas de build Roku (toolchain
  CMake softfp, `build.sh`, `check_abi.py`, headers GLES2/EGL, staging e
  `pack_ndk.sh`); instruções detalhadas em `tools/roku/README.md`.

Aplicar em um clone limpo do upstream:

```bash
git clone https://github.com/mariotaku/FruitNinja.git
cd FruitNinja
git checkout a77cd73d5ba3e2d4c45922252823f77b1b9aabc6
git apply /caminho/para/miragem-repo/apps/fruitninja/source/fruitninja-roku.patch
# alternativa: copiar source/tools/roku/ para tools/roku/ no clone
ROKU_SDL2_PREFIX=/caminho/para/miragem-repo/apps/roku-sdl2 \
    bash tools/roku/build.sh
```

O `FruitNinjaBada/Data` (dados proprietários v1.6.1) **não** é incluído nem
baixado: o usuário precisa da própria cópia no pendrive em
`/media/RW/ext1:/fruitninja/Data`. Sem esses dados o jogo não inicia.
