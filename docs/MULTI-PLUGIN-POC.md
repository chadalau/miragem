# Multi-plugin / segundo app custom na Roku TV 15.0.4.5537

> **Nota histórica:** este é o registro do PoC de 2026-12-17, feito com o app
> `Miragem 1.0.1` (414 KB). O app Roku atual é o **`Miragem 1.2.3`**
> (`apps/miragem-roku/dist/miragem-roku.zip`, 3.172.534 B, md5
> `536bdfe819ec38f2334d8fda66ea48f8`), com 5 abas (sem Tweaks), **Loja GitHub**
> (`miragem-apps/index.json`) e idioma automático; a instalação/remoção atual
> de apps é feita pela Loja/manager (`tools/apps.sh`, helpers do
> `tools/install_manager.sh`; ver `docs/BOOTSTRAP.md`, `docs/NDK-APPS.md`,
> `docs/MIRAGEM-ROKU-APP.md`). O método multi-plugin de retag/overlay abaixo
> continua sendo a base, mas o `apps.sh` atual (app 1.2.4) reutiliza o mesmo
> ID do slot (`696778`, não `696778mir`) e espelha os overlays no chroot do
> `SdkLauncher`; ver `brightscript-re/STORE-SLOT-BUG.md`.

**Status:** PoC funcionando na TV `192.168.18.76` (H536X / Philco
PTV24G5YR2CP, Roku OS 15.0.4.5537, root+superroot ativos). O app
[`apps/miragem-roku`](../apps/miragem-roku) foi instalado como **segundo
plugin/canal custom** (`696778mir`), listado e lançado ao lado do slot dev
(`Canais (Launcher)`), **sem reboot, sem flash, sem DRM/update**.

## Resultado

- `/query/apps`: `<app id="696778mir" type="appl" version="1.0.1">Miragem</app>`
  junto com `<app id="dev" ...>Canais (Launcher)</app>`.
- Console 8080 `plugins`: `696778mir` → `Miragem, 1.0.1`.
- `POST /launch/696778mir` → `active-app` = `696778mir` / `Miragem`
  (SceneGraph renderizado; ver captura).
- `/nvram/plugins/696778mir.zip` (414 140 bytes, md5
  `46b2a05f9b077358291616debaa5b36a`, cópia de
  `apps/miragem-roku/dist/miragem-roku.zip`) + cache
  `/nvram/plugins/696778mir.unloaded/`; LinkDB `system.conf.db` com
  `696778mir` em `PluginOrder` e `HomeScreenVisibleTileOrder`.
- Originais preservados: `/nvram/plugins/696778.zip` (md5 `e8b938d6…`) e
  `/nvram/incoming/dev.zip` (md5 `da932bab0954b86d1483f732f16f2df3`); backup
  do DB em `/nvram/miragem/backup/system.conf.db.pre-poc` (md5 `e4317a93…`).

![Miragem como plugin próprio com manager online](../assets/multi-plugin-poc.png)

## Como funciona (resumo)

- `PluginUtils::extract` (`libUILib.so` 0x41232e64) aceita pacote developer
  ZIP (`PK\x03\x04`) ou squashfs (`hsqs`) além de RPAKv2/3; nesta TV em dev
  mode (`is_secure()==0`) aceitou o ZIP do Miragem para um ID não-`dev`.
- O caminho do pacote fica em `PluginAttributes+0xac`; o ID em `attr+0x164`;
  o mapa `repository` em `0x41d1ada0` (nó: chave em `+0x10`, valor `Plugin` em
  `+0x28`). `Plugin::GetID`/`PluginMounterImpl::doMount` usam `Plugin+0xfc`
  para chegar ao attr.
- Como o scan (`Plugins::Init`, escopos 1/4/6/3) roda no boot, na sessão ao
  vivo o `PluginAttributes` do plugin não crítico `696778` (“Hora mágica:
  Inverno”) foi reetiquetado via `ptrace` (patchtool) para `696778mir` e
  `/nvram/plugins/696778mir.zip`; em seguida `/launch/696778mir` extraiu e
  montou o pacote via FUSE em `/tmp/plugin/ECAAAAunJiuR/pkg:` e criou o cache
  `.unloaded` persistente.

## Scripts e relatório completo

Em `roku/analysis/plugin-poc/`:

- `install_miragem_poc.sh` — instala/ativa e lança (idempotente; sobe 2323 se
  preciso).
- `reapply_miragem_poc.sh` — reaplica após boot+root.
- `revert_miragem_poc.sh` — fecha o app, move pacote/cache para
  `/nvram/miragem/backup/reverted` e restaura o LinkDB pré-poc (o estado em
  memória do PluginManager só é recarregado no próximo boot).
- `miragem_poc_status.sh` — diagnóstico de ECP/Plugins/LinkDB/md5.
- `REPORT.md` — offsets, magics, flags, arquivos, testes, limitações e revert
  detalhados.
