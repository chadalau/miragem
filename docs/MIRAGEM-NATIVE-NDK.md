# Miragem nativo via `roNDK`/`SdkLauncher` — PoC e avaliação (Roku TV 15.0.4.5537)

> **Atualização 2026-12-17 / v1.0.6:** o app Miragem NDK foi validado pela
> Loja (`apps.sh install`/`remove`) em slot oculto (`696684`→`696684mir`) com
> patch de AuthToken local + watcher de overlay exec; ver `docs/NDK-APPS.md`.
> No **app Roku `Miragem 1.2.8`** atual, a aba **Loja** puxa do GitHub
> (`miragem-apps/index.json`) e instala/remove o Miragem NDK e outros apps
> pelo manager (sem Tweaks), com idioma automático PT/EN; o **Miragem Studio
> 1.0.11** (PC/Android, PT-BR/EN/ES) faz a instalação do app Roku e o
> autoport/coleta. Este documento mantém os achados do PoC original
> (incluindo o caminho `dev`/GOT e o PoC 282116).


Data: 2026-12-16 · TV H536X `192.168.18.76` · root/superroot via fluxo normal.

## Resultado do PoC

Foi provado que a TV executa binário nativo ARMv7 empacotado em plugin via
`CreateObject("roNDK")` + `ndk.Start("pkg:/bin/...", args, env)`:

- **Slot `282116` (Antena TV, `F-C + N`)**: sem patch RAM, usando o attr
  original `m.ndk_app_path=/bin/EitvPlugin`; overlay de sessão do `pkg:` com o
  binário PoC em `bin/EitvPlugin`. Processo: `pid=27244`, `uid=500`,
  `exe=/pkg_/bin/EitvPlugin`, `cwd=/`, `ROKU_NDK_IPC_ROOT=/ipc/UI`.
- **Slot `dev`**: com patch RAM-only no GOT do `SdkLauncher` (`Whitelist::allow`
  e `PluginAttributes::GetValue`) durante a janela da Task; binário em
  `pkg:/bin/poc_ndk`. Processo: `pid=2086`, `uid=501`,
  `exe=/pkg_/bin/poc_ndk`, mesmo ambiente `ROKU_NDK_*`.
- O processo nativo roda no sandbox/chroot do plugin (`/pkg_/bin/...`) com o UID
  do app (500/501), não root; stdout/stderr vai ao console 8085.

Detalhes, scripts e evidências em
`roku/analysis/native-poc/` (`NATIVE-NDK-POC.md`, `native_poc_apply.sh`,
`evidence/`). Estado da TV restaurado (overlay removido, cache/attr restaurados,
`/nvram/incoming/dev.zip` md5 `da932bab0954b86d1483f732f16f2df3`).

## Como o `roNDK` funciona nesta TV (resumo)

- O plugin `sdklauncher` (`m.ndk_app_path=/bin/SdkLauncher`) cria `roNDK` e sobe o
  `SdkLauncher`, que executa o app do plugin em chroot. O `SdkLauncher` implementa
  `roNDK` e valida `Whitelist::allow(Feature::NDK=2, PluginAttributes)`; para o
  `dev` side-loaded (`_is_signed_dev=0`) isso é negado (`roNDK is not permitted`).
- `ndk.Start` exige `m.ndk_app_path` no objeto `PluginAttributes` carregado pelo
  `Application`; o attr do `dev` não tem esse campo, e editar o attr em disco ou
  mudar o `manifest` do overlay não repopula o objeto em memória.
- `roNDK` só pode ser criado em thread MAIN/TASK (Task com `wait()` antes do
  `CreateObject`); na thread de render falha.
- O portal `/plugin_install` com Digest válido retornou erro do swup (chroot
  `/www` sem `/common`), então não foi usado como instalação.

## Avaliação para o Miragem nativo

1. **Produção sem root/patch**: viável apenas se o plugin Miragem for instalado
   como pacote aceito pelo `Whitelist::allow(Feature::NDK)` e com
   `m.ndk_app_path` (e `ndk_libs_required`/`bs_libs_required` se usar libs Roku)
   no attr do `Application`. O `dev` side-load comum não tem isso hoje.
2. **Laboratório**: o modo `282116` (overlay do conteúdo de `pkg:` no slot Antena
   TV) já roda binário nativo sem patch RAM; o modo `dev` precisa do patch GOT
   temporário. Ambos são reversíveis.
3. **Sandbox**: o processo NDK é separado, sem privilégios de root, com
   `/pkg_` e `ROKU_NDK_IPC_ROOT`/`ROKU_NDK_PAL_ROOT=/ipc/UI`. Para o Miragem,
   serve para UI/player/serviço leve que caiba nas APIs/PAL NDK; se precisar de
   socket privilegiado/serviço do sistema, continua dependendo do caminho
   separado (`miragemd`/root + BrightScript). Antes de portar, validar as APIs
   necessárias no sandbox e o comportamento de `ndk.Start` (o app pai permanece
   chamando Start enquanto o nativo roda).
4. O app Miragem BrightScript atual (`apps/miragem-roku/`) não é afetado por este
   PoC; `MIRAGEM-ROKU-APP.md` descreve o app em BrightScript.
