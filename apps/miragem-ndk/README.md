# Miragem NDK — app nativo ARMv7 (roNDK + DirectFB 1.4 `system=roku`)

App **Miragem** nativo para Roku TV H536X (OS 15.0.4.5537), baseado no padrão
provado do [`apps/doom-ndk`](../doom-ndk): binário C ARMv7 musl estático +
wrapper BrightScript mínimo (`roNDK`/`ndk.Start`, **sem SceneGraph** no
caminho normal) + helpers dinâmicos glibc do projeto (DirectFB e input).

## O que o app faz

- Renderiza UI 1280x720 ARGB direto no `/dev/fb1` (double buffer nas duas
  páginas) e sobe `bin/miragem_display_helper` (cópia do
  `doom_display_helper` no empacotamento) para aparecer pela camada
  **DirectFB 1.4 `system=roku`** (`libDfb/` do Ginga) — sem UI BrightScript
  cobrindo a tela.
- Lê o controle remoto via `bin/roku_input_helper` (`libRokuNDK.so`,
  `RokuInputContext_*`): **Cima/Baixo/Esq/Dir** navega, **OK/Play** confirma,
  **Info** mostra dica, **Back** encerra, **Home** é tratado pelo sistema.
- UI nativa com duas entradas: `Miragem NDK` (app ativo/status) e
  `Loja / Gerenciador` (portal :8090 / `tools/apps.sh`).
- No exit: mata helpers, limpa `/dev/fb1` (duas páginas) e libera o DirectFB;
  `PR_SET_PDEATHSIG` nos helpers e no processo nativo evita resíduo na Home.
- Sem DRM, sem assinatura, sem escrita em `/nvram`/rootfs.

## Arquivos

```
manifest                          id=miragem, title=Miragem, ndk_app_path=/bin/miragem_ndk
source/main.brs                   Main: wait 8s -> roNDK -> ndk.Start("pkg:/bin/miragem_ndk")
components/MiragemErrorScene.*    tela de erro se roNDK vier invalid (sem root/patch)
native/miragem_ndk.c              app nativo (fb1 + UI + input + spawn/kill helpers)
native/build_native.sh            compila bin/miragem_ndk (musl ARM estático)
package.py                        gera dist/miragem-ndk.zip (reusa helpers/libDfb/imagens)
apply.sh                          teste por sessão: overlay + patch GOT RAM-only (dev/outro slot)
```

Reaproveitados **no empacotamento** (não duplicados aqui):
`apps/doom-ndk/bin/doom_display_helper` (renomeado `bin/miragem_display_helper`),
`apps/doom-ndk/bin/roku_input_helper`, `apps/doom-ndk/libDfb/**`,
`apps/miragem-roku/images/{icon_focus_*,splash_*}.png` e `config.json`.
As fontes dos helpers/DirectFB ficam em `apps/doom-ndk/native/` e
`apps/doom-ndk/native/build_display_helper.sh` (headers DirectFB 1.4.2 +
sysroot glibc-arm). O binário nativo do Miragem é compilado da fonte local.

## Build e pacote (PC, sem tocar na TV)

```sh
cd /home/teogabriel/roku-2/miragem-repo/apps/miragem-ndk
bash native/build_native.sh     # usa ~/tc/arm-linux-musleabihf-cross (ou CC=...)
python3 package.py              # gera dist/miragem-ndk.zip (manifest + bin + libDfb + imagens)
```

O `.zip` não é versionado (`.gitignore`); rode `package.py` para gerá-lo.
O `store/index.json` referencia `packages/miragem-ndk.zip`; copie/publique
`dist/miragem-ndk.zip` nesse caminho do servidor da loja.

## Instalação pela Loja/Apps e multi-plugin

O slot é escolhido pelo gerenciador/`tools/apps.sh`. O ZIP tem `manifest`
próprio (`id=miragem`, `title=Miragem`) e `ndk_app_path=/bin/miragem_ndk`.

```sh
ROKU_HOST=192.168.18.76 bash tools/apps.sh install miragem [slot]
ROKU_HOST=192.168.18.76 bash tools/apps.sh remove miragem
```

- **Whitelist NDK (RAM, sessão):** para o plugin retagado o AuthToken não tem
  a permissão `ndk`. O `apps.sh` patcheia apenas o `vptr` do AuthToken local
  do plugin (`attr+0x38`) para uma cópia da vtable real no buffer antigo de
  `bytecodeURL` (heap já alocado), trocando o slot 2 (`hasPerm`) por
  `0x4113c7b3` (`movs r0,#1; bx lr` em `libUILib`). Não usa GOT global nem
  substitui app de sistema. O `remove` restaura o `vptr` e os primeiros 48
  bytes do buffer originais (salvos em `backups/<id>/ndk.env`).
- **`ndk_app_path`:** entra no `PluginAttributes` em memória pelo merge do
  `manifest` no launch; não é mais necessário renomear chaves do mapa
  (`ndk_libs_required` fica intacta) nem escrever `SDKLauncherSupported`
  (permanece `0`, como no tema original).
- **Overlay de execução (necessário):** o `pkg:` do plugin é um FUSE montado
  `noexec` e o diretório `/tmp/plugin/<dir>` nasce `777` (o grsec nega exec
  "untrusted" a partir de diretório world-writable). O `apps.sh install`
  inicia um watcher root de sessão
  (`/tmp/miragem/apps/ndk_overlay_watch.sh`): extrai o pacote para
  `/tmp/miragem/ndk_exec/<id>` com diretórios `755`, monta bind dessa árvore
  sobre `/tmp/plugin/<dir>/pkg:` (o mount propaga para o namespace do
  `SdkLauncher`) e mantém `/tmp/plugin/<dir>` em `775` durante boot/launch.
  O `main.brs` espera 8 s antes de `CreateObject("roNDK")`/`ndk.Start` para
  dar janela ao watcher. O `remove` para o watcher, desmonta os binds e apaga
  `/tmp/miragem/ndk_exec`.
- **Multi-plugin:** sem `slot`, o `miragem` usa alvo `auto` (slot seguro
  oculto, ex. `696778`→`696778mir`); na validação ao vivo foi usado
  `696684`→`696684mir` (tema oculto "Hora mágica: Outono") por estar livre e
  íntegro na sessão, sem substituir apps existentes. `/nvram/plugins` e
  `/nvram/system.conf.db` reais não recebem o pacote/DB: overrides e o bind
  de execução são de tmpfs/sessão (`/tmp/miragem/apps/...`), então um boot
  sem Miragem fica limpo.
- **Persistência:** root/superroot/retag/patch/watcher são de sessão; os
  estados persistentes são pacotes/registro/backups em `/nvram/miragem/apps/`
  e o `srpatch`. Após reboot o `miragem_bootstrap.sh` reaplica e chama
  `apps.sh install miragem` (que recria watcher e alvo de execução). O
  bootstrap **não instala** o Miragem NDK sozinho; sem `.meta` ele não é
  adicionado ao boot (instalação manual pela Loja/`apps.sh`).

## Teste ao vivo (2026-12-17, Roku OS 15.0.4.5537)

- H536X `192.168.18.76`, root+superroot (`F=0 L=0 M=0`), sem reboot/flash.
- Instalado em `696684`→`696684mir` (`md5 19a58726c1b02faa8fc70fd2e07d49f7`);
  com AuthToken original a tela `MiragemErrorScene` aparece; com o patch de
  vtable `roNDK` fica válido e `ndk.Start` sobe `miragem_ndk` (uid 500, ppid
  `Application`) + `miragem_display` + `roku_input_helper`.
- UI nativa 1280x720 em `/dev/fb1` confirmada por `tools/screen.sh shot`;
  D-pad mudou a seleção para "Loja / Gerenciador", OK atualizou o toast e o
  contador, Back encerrou (`MIRAGEM_NDK_EXIT_OK`/`EXIT_USER_NAV`) e voltou à
  Home limpa; Home do sistema matou os helpers sem resíduo de tela.
- Correção da tela preta: o helper DirectFB (`doom_display_helper`/cópia no
  pacote) chamava `mmap` da glibc ARM estando compilado com headers musl
  (`off_t` 64 bits) → `mmap fb1: Invalid argument`, helper morria e a TV ficava
  preta. Passou a chamar `mmap64` (surface/layer 1280×720, `READY` e
  `state=R` no processo). A UI foi refeita com fonte 5x7 em escala ≥3 (textos
  legíveis; sem `?` no `|`).
- `apps.sh remove miragem` restaurou id/atributos/token/`pkg_path` originais
  em memória e limpou overlays/watcher; novo `install` + launch automático
  passou de novo (com o watcher, sem preparo manual).
- Logs: `/tmp/plugin/PDAAAAP0ySZ8/tmp/plugin_console_logs/696684mir`,
  `/tmp/miragem/apps.log`, `/tmp/miragem/apps/ndk_overlay_watch.log`.

## Limitações

- O watcher depende de root de sessão (já obrigatório para superroot/retag);
  após reboot o bootstrap precisa iniciar antes do primeiro launch (é o fluxo
  normal do Miragem). O launch normal espera ~8 s até a UI nativa.
- Fonte 5x7 embutida (sem PNG/logo do Miragem na UI nativa; ícones/splash do
  canal vêm de `apps/miragem-roku/images`); sem áudio.
- O `apply.sh` antigo de laboratório (`dev`, GOT RAM-only) continua no repo
  como fallback, mas não é usado pelo fluxo da Loja.
- O `remove` restaura os valores do `attr.dump` original mas não tem operação
  para apagar chaves extras criadas pelo merge do `manifest`
  (`ndk_app_path`, `subtitle` etc.); são inócuas e somem no reboot. A
  `description` longa do tema pode não voltar em sessão se o buffer original
  tiver sido reutilizado (aviso cosmético; some no reboot).
- Não substitui o app BrightScript `apps/miragem-roku` (funcionalidades de
  Tweaks/Logs/ECP); é o app nativo/loja desta etapa.
