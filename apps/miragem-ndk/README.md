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

O slot do Roku é escolhido pelo gerenciador/`tools/apps.sh` (contrato da
loja: `tools/apps.sh install <id> [slot]`). O pacote tem `manifest` próprio
(`id=miragem`, `title=Miragem`) e `ndk_app_path=/bin/miragem_ndk`.

```sh
# fluxo padrão da Loja/Apps (PC com root+superroot ativos na TV):
ROKU_HOST=192.168.18.76 bash tools/apps.sh install miragem [slot]
# ex.: slot=dev (sobrescreve o canal dev por sessão), ou outro slot/alvo
# escolhido no gerenciador (ex.: 696778mir do PoC multi-plugin, ou um app
# de fábrica que se aceita substituir). Faça backup do slot antes.

# fallback de laboratório (overlay de sessão + patch GOT RAM-only, sem /nvram):
ROKU_HOST=192.168.18.76 bash apps/miragem-ndk/apply.sh apply dev
ROKU_HOST=192.168.18.76 bash apps/miragem-ndk/apply.sh restore dev
ROKU_HOST=192.168.18.76 bash apps/miragem-ndk/apply.sh status dev
```

- **Por que existe o patch GOT:** o `roNDK` exige `Whitelist::allow(Feature::NDK)`
  e `m.ndk_app_path` no `PluginAttributes` em memória. Slot `dev` side-loaded
  não tem isso; o `apply.sh` (e o fluxo do gerenciador) usa o patch RAM-only
  do `SdkLauncher` (GOT `0x1f3820`→`0x0004808f`, `0x1f3bac`→`0x418b96b1`) por
  sessão e o `main.brs` espera 8 s. Em slot NDK real (ex.: `282116`) o attr
  já tem `m.ndk_app_path`; ainda assim o path explícito em `main.brs` aponta
  para `/bin/miragem_ndk` do pacote.
- **Se o app não aparecer no Home/lista:** o gerenciador precisa selecionar
  um **slot/alvo** existente (ou substituir um app escolhido) para o pacote
  `miragem`. Use a tela de Loja/Apps do gerenciador (ou
  `apps.sh install miragem <slot>`) — o ID numérico/atributos do plugin são
  reatribuídos pelo manager; o LinkDB/PluginOrder só é recarregado no boot
  ou pelo fluxo de sessão do manager. O PoC multi-plugin
  (`roku/analysis/plugin-poc/`, `docs/MULTI-PLUGIN-POC.md`) usa `696778mir`
  como exemplo de slot custom; para `dev`, use overlay de sessão e restore.
- **Multi-plugin sem substituir apps existentes:** o app NDK entra como
  plugin adicional (novo slot/ID) quando possível; não é necessário substituir
  o YouTube/Playlet. A substituição de slot só ocorre se escolhida no seletor.
- **Persistência:** `apps.sh`/gerenciador cuida do pacote/DB; o patch GOT é
  sempre de sessão (após reboot, com root+superroot, reaplique/abra pelo
  gerenciador). O `apply.sh` não altera `/nvram/incoming/dev.zip` nem
  `/nvram/plugins`.

## Teste seguro (quando o dono autorizar)

1. Rodar `bash native/build_native.sh` e `python3 package.py`; conferir o zip.
2. Em sessão de laboratório: `apply.sh apply dev` (root+superroot ativos),
   aguardar ~8 s + UI; confirmar processo `miragem_ndk` com uid do app
   (`501` no dev), `exe=/pkg_/bin/miragem_ndk`, UI na TV via `screen.sh`, D-pad
   navegando, OK atualizando a barra, **Back** saindo e Home limpa.
3. `apply.sh restore dev` remove overlay/patch e relança `tvinput.hdmi1`.
4. Só depois testar registro persistente/loja (`apps.sh install miragem ...`).

## Limitações

- Sem validação ao vivo deste app ainda (o PoC nativo/Doom validou o caminho
  `roNDK`+DirectFB+input; o código do Miragem foi compilado localmente).
- Fonte embutida 5x7 (sem PNG/logo do Miragem na tela nativa; ícones/splash do
  canal vêm de `apps/miragem-roku/images`); sem áudio; UI estática de 3 itens.
- O `apply.sh` depende de `tools/tvcmd.py`/`tvput.py`, do agente `2323`
  (`/tmp/ra6`) e do `NATIVE_POC` (`/home/teogabriel/roku-2/roku/analysis/native-poc`).
- Não substitui o app BrightScript `apps/miragem-roku` (funcionalidades de
  Tweaks/Logs/ECP); é o app nativo/loja desta etapa.
