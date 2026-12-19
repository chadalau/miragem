# Licenças / Licenses — Quake port (Roku)

## Engine: TyrQuake 0.71 (GPLv2)
- Fonte: https://github.com/sezero/tyrquake.git commit
  `e3a16759eed90016d7e39cae1be266aa4ff6251b` (TyrQuake 0.71, fork de
  Kevin Shanahan/Tyrann sobre o código-fonte do Quake 1 liberado pela id
  Software em 1999 sob GPLv2).
- Texto completo: `TyrQuake-GPLv2.txt` (cópia de `tyrquake/gnu.txt`).
- Modificações do port Roku: `../patches/tyrquake-roku.patch` (também em
  `tyrquake/` modificado; GPLv2 exige disponibilizar as fontes modificadas).

## SDL2 Roku (zlib)
- `lib/libSDL2-2.0.so.0` vem de
  `/home/teogabriel/roku-2/miragem-repo/apps/roku-sdl2/lib/` (SDL2 2.32.11 +
  patch `sdl2-roku.patch`; vídeo offscreen/EGL GLES + ALSA + remote celular).
- Texto: `SDL2-zlib.txt` (cópia de `ports/SDL/LICENSE.txt`). O patch Roku é de
  mesma linhagem zlib; fonte em `miragem-repo/apps/roku-sdl2/patches/`.

## Dados: Quake 1 Shareware v1.06 (id Software, 1996)
- `data/id1/pak0.pak` = `ID1/PAK0.PAK` extraído sem modificação de
  `quake106.zip` (idgames/idstuff mirror:
  https://www.gamers.org/pub/idgames/idstuff/quake/quake106.zip).
- Licenças originais em `data/ID-SHAREWARE-LICENSE/` (`LICINFO.TXT`,
  `SLICNSE.TXT`, `README.TXT`, etc.) e hashes em `SOURCE.txt`/`SHA256SUMS.txt`.
- Shareware: uso/redistribuição não comercial permitidos pela licença id;
  exploração comercial e distribuição varejo proibidas. O jogo registrado
  completo NÃO está incluído.
- Alternativa 100% livre: LibreQuake (https://github.com/lavenderdotpet/LibreQuake,
  assets com licenças BSD-3/GPL2 conforme docs do projeto; release v0.09-beta
  `lite.zip` tem `id1/pak0.pak` + `pak1.pak`). Não foi incluída/testada aqui
  (o release completo extrai ~83 MB e a compatibilidade exata com o TyrQuake
  shareware não foi validada nesta sessão).

## DirectFB / `libDfb` (somente no esboço NDK)
- `artifacts/ndk/libDfb/` foi copiado do pacote SDL2 Roku
  (`miragem-repo/apps/roku-sdl2/libDfb`), derivado do DirectFB 1.4 do
  firmware/Ginga da TV. É usado apenas para interoperabilidade local
  (`system=roku`) no mesmo modelo do Doom NDK. Os termos de redistribuição
  desses binários do firmware não são claros; remova/substitua antes de
  publicar um pacote fora do aparelho.

## Outros
- `roku_display_helper` (em `artifacts/ndk/bin/`): binário nativo do app SDL2
  Roku (código em `miragem-repo/apps/roku-sdl2/native/roku_display_helper.c`);
  mesma observação de interop local.
- `evidence/*.png/.log`: capturas/logs de teste local no PC, sem dados
  proprietários adicionais além do shareware.
