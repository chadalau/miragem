# Bootstrap automático e gestão de apps (Miragem)

Resumo do fluxo que o Miragem executa **quando inicia** (depois de obter root
— pelo app Roku `Miragem 1.2.3` ParseJSON UAF em dev mode/sideload ou pelo
fluxo Ginga) para reativar tudo sem depender de clique manual e mantendo o
boot da TV limpo quando o Miragem não foi iniciado. Detalhes dos dois fluxos:
`docs/INSTALL.md`, `docs/STUDIO.md` e `apps/miragem-roku/README.md`.

## Fluxo

1. **`tools/auto_root.py`** (PC) detecta o shell root legado `2222` (`uid=0`) e
   roda `tools/install_manager.sh` (que também instala/sobe o Dropbear
   SSH/SCP/SFTP na porta 22 via `tools/ssh_setup.sh`). Em seguida chama
   `tools/miragem_bootstrap.sh` em background (não bloqueia o root; loga em
   `/tmp/opencode/auto_root.log` e `/tmp/opencode/miragem_bootstrap.log`;
   não duplica execução e tem cooldown de retry).
2. **`tools/miragem_bootstrap.sh`** (PC → TV, idempotente; log na TV em
   `/tmp/miragem/bootstrap.log`):
   - **a.** espera/verifica root (SSH 22 ou legado `2222`) + `uid=0`; garante
     o SSH (`ssh_setup.sh --ensure`, se ainda não estiver de pé); confere `kernels.json`
     (alvo `ROKU_TARGET`, default `h536x-15.0.4.5537`) contra
     `/etc/build-info` (sufixo do build) e `/proc/version` (kernel). Se não
     conferir, para sem escrever nada;
   - **b.** aplica **superroot** automaticamente: se `chroot_findtask=0` já
     está ok; senão tenta o modo rápido do manager
     `POST /api/superroot/apply/lock/<grsec_lock>`; se não houver manager ou
     falhar, usa `/tmp/srpatch` (restaurado de `/nvram/miragem/srpatch`)
     no mesmo processo rápido (`grsec_lock`, `chroot_caps`,
     `chroot_deny_sysctl` por escrita e o resto por sysctl) e cai para
     **corridas** (`srpatch step <flag> --no-prim` / `apply/races`) se
     preciso; confirma `chroot_findtask=0`;
   - **c.** garante manager/helpers (`install_manager.sh` quando algum arquivo
     de `/tmp/miragem` falta), sincroniza `apps.sh`/store/helpers ARM em
     `/tmp/miragem` e `/nvram/miragem`, prepara infraestrutura multi-plugin
     e reabilita **somente os apps já presentes no registro**
     (`/nvram/miragem/apps/*.meta`) com `apps.sh install <id> [slot]`. O
     **Miragem NDK não é mais instalado automaticamente**: instale manualmente
     pela Loja/Apps ou `apps.sh install miragem [slot]`; o bootstrap só
     reaplica se já existir `.meta`. O `apps.sh install` de app NDK inicia o
     watcher root de overlay exec da sessão;
   - **d.** sobe o `miragemd` (8090) se não estiver de pé e imprime um resumo.
3. **`tools/install_manager.sh`** e **`tools/start_servers.sh`** aceitam
   `--bootstrap` ou `MIRAGEM_BOOTSTRAP=1` para disparar o bootstrap quando o
   root já está ativo. Sem isso mantêm o comportamento antigo (o
   `auto_root.py` já dispara o bootstrap sozinho).
4. **`tools/apps.sh`** é o contrato da Loja/Apps: roda direto na TV pelo
   `miragemd` (`/tmp/miragem/apps.sh`) e também no PC (`ROKU_HOST=... bash
   tools/apps.sh ...`, que envia o script/helpers/pacote e executa na TV):
   O catálogo vem de repositórios `index.json` (default
   `https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`,
   do projeto **miragem-apps** — sem IP local):
   `miragemd` guarda a lista em `/nvram/miragem/store/repos.conf` e expõe
   `GET/POST /api/store/repos`; a UI do manager (Ginga) busca o `index.json` de
   cada repo habilitado (https ou http local), baixa o pacote pelo Chromium e
   envia para `POST /api/store/package/<id>`
   (`/tmp/miragem/store/packages/<id>.zip`) antes de chamar `apps.sh install`.
   No app Roku **`Miragem 1.2.3`** (`miragem-roku.zip`, ParseJSON UAF/`Miragem`
   no slot `dev`), a aba **Loja** lê o mesmo `index.json` (com fallback
   `/api/store`), baixa com `AsyncGetToFile` e envia o ZIP binário cru via
   `AsyncPostFromFile` para o mesmo `/api/store/package/<id>`, além de
   `GET /api/apps`, `GET /api/apps/slots`, `POST /api/apps/install/<id>` e
   `POST /api/apps/remove/<id>`. O `install_manager.sh`/bootstrap também
   sincronizam `store/index.json` e pacotes locais como fallback offline, e
   enviam os helpers `patchtool`/`pluglist` (e opcionalmente
   `procwrite`/`ptraceput`) exigidos pelo `apps.sh`.
   - `list-slots` — JSON com os slots/plugins carregados (id, título, classe,
     `hidden`, `safe`, `ndk`, `in_home`, uso atual etc.);
   - `status` — JSON do registro persistente + estado vivo (root, superroot,
     overlays, LinkDB e apps `live`);
   - `install <id> [slot]` — instala/habilita um app; sem `slot` usa o alvo do
     catálogo (`store/index.json`; `miragem` = `auto`) e escolhe um slot
     seguro (tema/screensaver oculto, ex. `696778` com o mesmo ID),
     adicionando o app via multi-plugin sem substituir apps existentes; o
     attr json em `/tmp/ipc/plugins/` também é restaurado no remove;
     `slot` explícito permite escolher um slot oculto/sistema no seletor do
     manager;
   - `remove <id>` — fecha/restaura o slot original em memória, remove o
     pacote/cache de sessão, limpa `PluginOrder`/`HomeScreenVisibleTileOrder`
     e tira do registro (se o app não estiver aplicado na sessão, ex. pós-boot,
     apenas limpa o registro sem tocar no attr original);
  - `reapply` — reaplica de forma idempotente todos os `.meta` habilitados
     (ordem: `miragem` primeiro), detectando com `app_is_applied` se o attr vivo
     é o app instalado ou o slot original homônimo (ex.: `5534` relógio após
     reboot); chamado pelo `after_root.sh` (ao subir root/superroot/manager) e
     por `POST /api/apps/reapply` (o app 1.2.8 chama ao abrir no manager com
     root online). Também está disponível no modo PC (`apps.sh reapply`).

## Onde fica cada coisa (TV)

| Caminho | Conteúdo |
|---|---|
| `/nvram/miragem/apps/registry.json` | índice JSON dos apps instalados (gerado) |
| `/nvram/miragem/apps/<id>.meta` | registro por app (slot original, runtime id, pacote, md5, flags de LinkDB) |
| `/nvram/miragem/apps/packages/<id>.zip` | pacote persistente do app (não é lido pelo boot da Roku) |
| `/nvram/miragem/apps/backups/<id>/` | backup do slot antes do retag (`attr.dump`, `original.attr.json`, pacote original pequeno, `system.conf.db.pre`, `meta.env`, `ndk.env` com token/buffer do patch NDK) |
| `/nvram/miragem/store/index.json` | cópia persistente do catálogo (`store/index.json` do repo) |
| `/nvram/miragem/store/packages/` | pacotes do catálogo disponíveis offline |
| `/nvram/miragem/bin/` | helpers ARM persistentes (`patchtool`, `pluglist`, `attrdump`, `procwrite`, `ptraceput`) |
| `/nvram/miragem/srpatch` | binário do superroot persistido |
| `/nvram/miragem/ssh/` | Dropbear + `sftp-server`/`scp`/`cryptpw` + `start.sh` + host key + `authorized_keys` + `shadow` (hash da senha root do SSH; default `miragem`, **não** é a senha do portal dev Digest, que é definida pelo usuário e não tem padrão) — ver `docs/SSH.md` |
| `/nvram/miragem/apps.sh`, `/nvram/miragem/miragem_bootstrap.sh` | cópias persistidas dos scripts |
| `/tmp/miragem/apps.sh` | script executado pelo `miragemd` (8090) |
| `/tmp/miragem/bootstrap.log`, `/tmp/miragem/apps.log` | logs da TV |
| `/tmp/miragem/apps/` | estado de sessão (overlays, `ndk_overlay_watch.sh`/pid/log, temporários) |
| `/tmp/miragem/ndk_exec/<id>/` | árvore extraída 755 usada no bind exec sobre o `pkg:` do plugin NDK (removida no remove/reboot) |

### Semântica multi-plugin (retag em RAM/sessão)

Para `install` o `apps.sh` na TV, com root + superroot:

1. escolhe/valida o **slot original** (`Plugins`/attr em `/tmp/ipc/plugins`);
   nunca altera ROM/partição; slots `rom_only`/críticos são bloqueados salvo
   `MIRAGEM_FORCE_SLOT=1`;
2. cria backups antes de tocar em memória;
3. monta um **overlay de sessão** para `/nvram/plugins` (bind de uma
   `plugin_view` em `/tmp` com symlinks para os originais + zip novo) e para
   `/nvram/system.conf.db` (cópia em `/tmp/miragem/apps/system.conf.db`); se o
   bind do LinkDB falhar, usa escrita direta com backup persistente e ainda
   mantém os pacotes custom fora de `/nvram/plugins`;
4. copia o ZIP para a view (`/nvram/plugins/<runtime_id>.zip` visível na
   sessão), limpa caches de bytecode do id e faz o **retag em memória** via
   `patchtool` (mesmos offsets/operações do plugin-poc: `title`/`description`
   em SSO ≤15 bytes para preservar buffers longos do original,
   `classification`, `hidden`, `_c.*`, versão, `rawstr` de `attr+0xac` para o
   ZIP). O `runtime_id` é o **mesmo ID do slot** (sem sufixo `mir`), então o
   Home/ECP/`PluginOrder` reconhecem o ID já existente; `attrsetid`/`repokey`
   só ocorrem em fallback legado. Para
   apps NDK (`manifest` com `ndk_app_path`):
   - `ndk_app_path` entra no `PluginAttributes` pelo merge do próprio
     `manifest` no launch (não há renome de `ndk_libs_required`/`paymentSchedule`
     nem escrita em `SDKLauncherSupported`);
   - o `apps.sh` troca só o `vptr` do AuthToken local do plugin (`attr+0x38`)
     por uma cópia da vtable real no buffer antigo de `bytecodeURL`, com o
     slot 2 (`hasPerm`) apontando para o gadget `0x4113c7b3` (`movs r0,#1;
     bx lr`); `ndk.env` guarda `token_obj/vptr` e os 48 bytes originais para o
     restore. Sem GOT global/do SdkLauncher;
   - inicia o watcher root `/tmp/miragem/apps/ndk_overlay_watch.sh`: extrai o
     pacote em `/tmp/miragem/ndk_exec/<id>` (dirs 755), monta bind sobre
     `/tmp/plugin/<dir>/pkg:` (o FUSE original é `noexec`; o mount propaga
     para o namespace do `SdkLauncher`) e mantém `/tmp/plugin/<dir>` em `775`
     (grsec nega exec untrusted em diretório 777). O `main.brs` espera 8 s
     antes de `CreateObject("roNDK")`/`ndk.Start` para a janela do watcher;
5. ajusta `PluginOrder` e `HomeScreenVisibleTileOrder` via `/bin/linkdbedit`
   (o runtime id entra depois do slot original / antes de `dev`; o slot
   oculto escolhido fica visível no Home/ECP) e espelha o bind da
   `plugin_view` e do `system.conf.db` também no `/nvram` do chroot do
   `SdkLauncher` (Home/UI), que tem um bind próprio de `/nvram` e não veria
   os mounts da raiz. O `remove` restaura o `PluginAttributes` do slot
   original em memória, o attr json `/tmp/ipc/plugins/*.attr`, o symlink do
   zip/cache na `plugin_view` e fecha o app.

## Boot sem Miragem (limpo)

- O diretório **real** `/nvram/plugins` e o `/nvram/system.conf.db` **não**
  recebem o ZIP/LinkDB custom: tudo fica em tmpfs (`/tmp/miragem/apps/...`)
  via bind/overlay de sessão. Um reboot desfaz mounts/retags/patches de RAM
  automaticamente; os pacotes instalados ficam só em
  `/nvram/miragem/apps/packages/`, que o scan da Roku **não** lê. Assim, um
  boot sem Miragem não mostra apps custom, mesmo com apps no registro.
- Por padrão não há hook de boot persistente: root, superroot, retag, patch
  NDK e watcher de overlay são de sessão (RAM); os únicos estados persistentes
  são pacotes/registro/backups e o `srpatch` (binário), que só é aplicado
  quando o Miragem inicia. **Exceção opcional (Miragem v1.1.1 / Studio 1.1.1, app Roku 1.2.10):** na H536X 15.0.4.5537,
  `tools/root_persist.sh` instala o hook V2 que restaura root/superroot/
  manager/SSH sozinho no boot e então executa este bootstrap/`apps.sh
  reapply`; retag/overlay continuam de sessão e o firewall/hosts do Privacy
  também. Ver [`PERSISTENCE.md`](PERSISTENCE.md).
- Quando o Miragem inicia de novo (manualmente ou pelo root persistente V2),
  o bootstrap reaplica superroot e chama `apps.sh install`/`reapply` para cada
  app do registro, recriando a sessão.

## Idempotência e rollback

- Bootstrap: cada passo verifica o estado antes (`findtask=0`, arquivos,
  manager já de pé, apps já `live`); repetir é seguro.
- `apps.sh install`: se o app já está `live` e o md5 é o mesmo, só garante
  LinkDB/overlays e retorna `already`; se o pacote mudou, atualiza o zip e
  limpa caches; após reboot, refaz o retag usando o slot salvo no `.meta`.
- `apps.sh remove`: restaura o `PluginAttributes` original do backup usando o
  mapa **vivo** de nós (não endereços salvos), restaura strings longas via
  `attrset` ou `strref` com verificação do buffer antigo, devolve `id`,
  chave da `repository`, `_pkg_path` e vptr do AuthToken/buffer do `ndk.env`;
  fecha o app, remove ZIP/cache da sessão, para o watcher NDK e desmonta seus
  binds, limpa `PluginOrder`/`HomeScreenVisibleTileOrder` e o registro; com o
  último app removido desmonta os overlays (inclusive cópias propagadas no
  namespace do `SdkLauncher`) e restaura o LinkDB base (ou o backup
  persistente no modo direto).
- **Persistência de sessão x reboot:** overlays/retag/NDK são RAM-only. Depois
  de reboot/power-cycle ou queda de root, os slots voltam aos apps originais;
  ao reativar root pelo app Miragem (root→manager), `after_root.sh` chama
  `apps.sh reapply` e o app 1.2.10 oferece `/api/apps/reapply` manual em Ajustes (sem rodar automático no startup), restaurando os
  apps do registro nos mesmos slots/IDs (sem duplicar); o `remove` continua
  devolvendo os originais. Se o app estiver num slot **screensaver/tema
  visível/ativo** (sem `m.hidden=1`, ex. `5534` Relógio analógico), que o Roku
  restaura com o pacote/attr original, o `reapply` detecta (`attr_file_volatile`/
  `meta_slot_volatile`) e **migra** o app para um slot oculto seguro (Auto →
  `696778`), preservando pacote/registro/LinkDB e restaurando o original do slot
  antigo; `install` recusa novo retag em slot volátil. Detalhes:
  `brightscript-re/STORE-SLOT-BUG3.md`.
- O `store/index.json` atual só referencia os pacotes; ele é copiado se
  existir, e pacotes encontrados em `store/packages/` ou `apps/*/dist/` são
  sincronizados para a TV. Sem pacote disponível, `install` dá erro claro (não
  inventa formato). Quando o `miragem` é instalado manualmente sem slot
  (`target: auto`), usa `696778` (tema oculto) com o mesmo ID, sem
  substituir `dev`/Doom nem Playlet; se outro slot for escolhido no seletor, o
  retag/replace é só de sessão (`remove` restaura os atributos originais).
  O bootstrap não cria esse `.meta` sozinho. Apps já persistidos fora
  deste fluxo (ex.: um `dev.zip` Doom instalado por `install_dev_channel.sh`)
  continuam sendo responsabilidade do fluxo que os instalou.

## Limites de segurança (TV)

- **Nunca** escreve partições/flash/MTD/U-Boot; não faz reboot; não burla
  DRM/assinatura; só usa root/superroot do fluxo conhecido.
- Superroot é aplicado só se o alvo/build/kernel de `kernels.json` conferir;
  endereço de `grsec_lock` errado/mismatch bloqueia.
- Retag/overlay dependem de `mount` + `patchtool` (ptrace) e de dev mode
  (`PluginUtils::extract` aceitar ZIP), como no PoC; o `apps.sh` exige root e
  superroot para instalar/remover e recusa slots críticos.
- Validado ao vivo em 2026-12-17 (root+superroot, sem reboot/flash): overlay
  `/nvram/plugins` (view `777` para o plugin manager criar `.unloaded`),
  LinkDB overlay, retag de tema oculto, patch de AuthToken local, watcher de
  overlay exec, `roNDK` + `ndk.Start` com `miragem_ndk`/display/input,
  D-pad/OK/Back/Home limpos, `remove` + `install` de novo + launch automático;
  helper DirectFB corrigido (`mmap64`, layer 1280×720) e UI nativa redesenhada
  em escala ≥3 (legível na TV).
  Evidência: `docs/NDK-APPS.md`, `apps/miragem-ndk/README.md`, logs da TV
  (`/tmp/miragem/apps.log`, `.../plugin_console_logs/696684mir`,
  `/tmp/miragem/apps/ndk_overlay_watch.log`).
- Limitações de sessão: o watcher/overlay e o patch NDK são RAM-only (após
  reboot o bootstrap refaz); o `remove` não apaga chaves extras criadas pelo
  merge do `manifest` e a `description` longa do tema pode ficar alterada até
  o reboot (cosmético).
- O fluxo de laboratório do Doom (`apps/doom-ndk/apply.sh`) e o fallback
  antigo `apps/miragem-ndk/apply.sh apply dev` continuam disponíveis, mas o
  bootstrap/`apps.sh` não os usa mais (não há loop GOT de sessão).
