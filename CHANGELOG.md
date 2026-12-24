# Changelog

Formato inspirado no [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
O projeto usa versionamento semântico; cada tag `vX.Y.Z` deste repositório
corresponde a um estado testado no H536X (Roku OS 15.0.4.5537).

## Não lançado — fix `srpatch` clássico 3940X2 (musl static) (2026-12-24)

- **Causa isolada no reteste 3940X2 (`deb6738`):** o `srpatch` estático glibc (`70db2c12...`) retornava `[ghost] chain trigger=0 e=0`/`ghost rc=0`, mas não escrevia no alvo clássico (`step chroot_findtask/grsec_lock` -> `FALHOU: ... continua 1`, RC=6); o `gx_bind_soft` e o `srpatch` recompilado com musl static funcionavam no mesmo boot/`target.env`/endereço. `stamp_mode=classic` no 3940X2 exige o binário `srpatch` em musl static.
- **Correção:** `exploit/parsejson/sched_attr_compat.h` (fallback de `struct sched_attr`/syscalls para libc sem `linux/sched/types.h`) incluído por `srpatch_soft.c` quando `!__GLIBC__`; `srpatch` recompilado com `zig cc -target arm-linux-musleabi -O2 -static -no-pie` -> md5 `8d1afcfafc3124bc6c216388e617d906` (1.474.464 B), `miragem-roku.zip` atualizado (`3.934.828 B`, md5 `f49d9892a82e8e613ab3f73a166ee7f9`).
- **Validado no 3940X2:** `srpatch version` -> `rev=2026-12-24-classic-spin+diag1 bin_md5=8d1afcfafc3124bc6c216388e617d906`; `step chroot_findtask --no-prim` OK (flag 1->0) e `step grsec_lock --no-prim --allow-lock` OK em boot limpo (lock 1->0); `gx_bind_soft` segue OK. Observação: uma execução de `step grsec_lock` em boot anterior falhou de forma não determinística (GhostLock clássico tem janela de timing); repetição em boot limpo passou.

## Não lançado — diagnóstico `srpatch` clássico 3940X2 + self-md5/rev (2026-12-24)

- **Investigação do reteste 3940X2 (`chadalau`):** `gx_bind_soft` novo (`1068bae3...`) lia/escrevia e fazia `esc` no modo `stamp_mode=classic`, mas `srpatch step chroot_findtask --no-prim` falhava (`chain trigger=0 e=0`, alvo continuava 1). Revisão de `srpatch_soft.c` x `gx_bind_local.c`/binários mostrou que o `srpatch` antigo (`115de2efb022a5d09f85c57c137889db`) tinha polling/`usleep` na janela do stamp (podendo falhar calado se executado de `/tmp/appx`/`/tmp`/`/nvram` desatualizado); o novo (`db49b14`) já usa o mesmo spin puro do `gx`. Como mitigação/diagnóstico, `gx_bind_local.c` e `srpatch_soft.c` agora: (1) incluem `self_md5.h` e logam no startup `rev=2026-12-24-classic-spin+diag1 bin_md5=<md5 proprio>` (e expõem `version`/`--version`; `srpatch` também grava em `/tmp/sr_log`); (2) logam uid/euid/cpus/classic e falhas de `pin` com fallback de CPU nos roles; (3) no modo clássico usam `timespec` de 32 bits via `syscall(__NR_clock_gettime, CLOCK_MONOTONIC, ...)` compatível com o futex do kernel 4.9 (evita interpretação errada do layout time64 da glibc: `tv_nsec` virava high32 do `tv_sec`), mantendo o caminho CMA/v2 da H536X com o timeout original.
- **Binários/artefatos novos:** `gx_bind_soft` md5 `97f24d72e1a3b050cc46ef97ac4c666b`, `srpatch` md5 `70db2c12f387e0426c36624ae8be3888` (cópias em `tools/legacy_h536x`/legacy inalteradas `99f5bbc5...`/`68fb42c4...`), `miragem-roku.zip` `3.776.216 B` md5 `74ea3720f9c193874f4ce405e9d7b3f1` (igual em `studio/www/resources`). Testes de contrato (`payload-runtime.test.mjs`) cobrem self-md5/rev/version/timespec clássico/pin fallback e sincronia ZIP x `bin/`.
- **Sem TV nesta rodada:** H536X 15.3.4 preservada (caminho CMA/v2 intacto; só logs/versão adicionados no startup); reteste do 3940X2 fica com o contribuidor usando os hashes/logs acima e verificando `md5sum` dos caminhos executáveis antes do `srpatch step`.

## Não lançado — Miragem Privacy ELF nativo integrado + app 1.2.11 (2026-12-24)

- **Privacy deixa de ser app Roku separado:** novo ELF nativo C99/POSIX `tools/privacy/` compilado estático ARMv7 (`tools/miragem-privacy.arm`, cópia em `apps/miragem-roku/bin/miragem-privacy`) com paridade funcional do `privacy.sh` (16 domínios/hosts/DNS, firewall v4/v6 com detecção `xt_string`/`REJECT`/`ip6tables`, degradação 15.3.4 `sinkhole_only`/DROP/IPv6 skip + `limited/limitations`, LinkDB real+overlay + backup `linkdb.tsv`, status JSON compatível + `implementation:"elf"`/`version`/`config`/`legacy`). CLI: `status|apply|restore|disable|off|linkdb-apply|linkdb-restore|linkdb-status|version`.
- **Config allowlist:** `/nvram/miragem/autostart.conf` root:root 0644, linha exata `miragemprivacy:/nvram/miragem/bin/miragem-privacy`; escrito atomicamente só pelo manager/root; linha/path inválido, symlink ou modo errado = fail-closed. Migração legada por `privacy.meta`+`privacy/enabled` quando config ausente (reutiliza backup); config existente vence. Na H536X `/nvram` é `noexec` e o owner yaffs volta a `app:app` após reboot: o boot valida/stageia root:root, normaliza só owner/gid da config antes da validação estrita e executa a cópia root-owned `/tmp/miragem/miragem-privacy`.
- **Boot:** `privacy_boot_autostart` substitui o `privacy_auto_apply` antigo nos dois `after_root.sh` (novo+legacy), só após root+superroot confirmados e depois do `apps.sh reapply`; falha do Privacy não derruba root/superroot/manager/SSH/DONE; boot nunca chama restore; sem execução dupla de `privacy.sh`. Bundle V2 passa a **31 arquivos** (`appx/miragem-privacy`), `REQUIRED_FILES`/`EXPECT_AFTER`/`verify_manifest` atualizados.
- **Manager/UI:** `tools/miragemd.c` ganhou `GET/POST /api/privacy` (valida root+superroot, grava config atomicamente, executa ELF com argv fixo e timeout, retorna status JSON); `/api/persistence` reporta `privacy.mode=elf/legacy`/`elf`/`config`/`legacy`. App **1.2.11** (`build_version=11`): Ajustes → Miragem Privacy (Ativar/Desativar e restaurar, status ativo/limitado/desligado/parcial/erro/legado, refresh, confirmação PT/EN) via `MiragemTask`.
- **Remoção do app antigo:** `tools/apps.sh` preserva LinkDB/backup ao remover `privacy` quando o serviço ELF/autostart está habilitado; mantém `linkdb-restore` legado fora disso.
- **Testes:** C host/fake rootfs (`tools/privacy/test_privacy.py`, `test_privacy.c`), lógica de boot shell (`test_privacy_boot.py`), Node/Studio (`privacy-elf.test.mjs`, suíte atualizada 84 testes), `test_release_split.py` (legacy 15.0.4 v1 x 15.3.4 v2, 31 arquivos/hashes). Docs PRIVACY/PERSISTENCE/INSTALL/STUDIO/README/app README atualizadas.
- **Correção pós-reteste 3940X2:** no modo `stamp_mode=classic` de `gx_bind_local.c`/`srpatch_soft.c`, a espera de `g_stamped` voltou a ser spin puro em userspace (`while (!S->g_stamped) { }`) até o victim estampar perto do timeout de ~3 s do futex, sem polling/`usleep` nem `SIGKILL` dos roles em falha (matar waiter/owner/K com `pi_mutex` sujo derrubava a TV no 4.9.185); o caminho CMA/v2 da H536X 15.3.4 permanece exatamente com a espera original (`usleep`/200000). Testes de contrato e docs ajustados; binários/ZIPs recompilados; reteste final no hardware 3940X2 fica com o contribuidor.
- **Validação TV H536X 15.3.4.2402 (192.168.18.76):** status ELF read-only = `privacy.sh` campo a campo; toggle via `/api/privacy` idempotente (config root 644, sem duplicar mounts/regras, backup `linkdb.tsv` md5 `db0f15a4...` preservado); 5 reboots controlados (boot ativo `PRIVACY elf rc=0 mode=config`, boot desabilitado/rollback `PRIVACY skip (desabilitado em autostart.conf)`, reativação e boot final ativo/limitado, root/superroot/manager/SSH, attempts=0); remoção do app Privacy 1.0.1 antigo sem restaurar LinkDB. Pendente: instalar app 1.2.11 via portal/Studio (senha do portal não manipulada), validação visual da nova linha de Ajustes e hardware 15.0.4/3940X2. Sem push/tag/release.

## Não lançado — revisão local do port 3940X2 (stamp_mode explícito + superroot clássico + artefatos)

- `stamp_mode` explícito no `kernels.json`/`target.env` (`v2`/CMA no H536X 15.3.4.2402; `classic` no 3940X2 16.0.4.853; ausente em env v2 antigo assume `v2`); removida a detecção por `access("/proc/CMA_threshold")`.
- `gx_bind_local.c`/`srpatch_soft.c`: caminho CMA/v2 da H536X preservado (ordem/timing/pin originais); modo clássico com espera do stamp restrita ao fast-path (ajustada após reteste 3940X2 para spin puro sem polling/`SIGKILL`, ver entrada acima); `pin(0)`/fallback CPU1 restritos ao modo clássico; `srpatch` ganhou fallback clássico para aplicar `grsec_lock=0` no 3940X2.
- `after_root.sh` só grava `DONE`/`install.done` com `findtask=0` e `lock=0` (e flags base 0); worker de persistência exige `findtask=0 lock=0 superroot=ok` e aborta em `SUPERROOT FAIL`.
- Binários ARM e ZIPs do app/Studio reconstruídos localmente; testes de contrato e docs sincronizados. Hardware 3940X2 não retestado nesta rodada (sem unidade local); H536X 15.3.4 testada em modo controlado sem reboot.

## Não lançado — Roku Express 4K 3940X2 / OS 16.0.4.853 (GhostLock v2 fallback clássico + fast-path) (2026-12-24)

- **Alvo novo `3940x2-16.0.4.853`** (Roku Express 4K 3940X2 / 3940BR2, Roku OS 16.0.4 build 853, `E4H.04E00853A`, kernel `4.9.185-grsec` ARMv7 sem KASLR, base `0xc0208000`/`_stext=0xc0300000`): adicionado a `kernels.json` (e cópias do app/Studio) com 23 offsets + bloco `superroot` (`grsec_block=0xc0a104d4`, `grsec_lock=0xc0a10530`, `lock_optional: true`, 12 flags por sysctl), `ghostlock_version: 2` e metadata específica (`model_ids: ["3940X2","3940BR2"]`, `model_numbers: ["3940BR2"]`, `model_names: ["ROKU EXPRESS 4K"]`). Offsets derivados de `/proc/kallsyms` + disassembly (o `fallback_kernel.py` não extrai o kallsyms embutido dessa imagem) e validados na TV; `ghost_buf=0xc0a1b84c` é placeholder válido (não escrito no fallback clássico).
- **`gx_bind_local.c`:** (1) v2 sem `/proc/CMA_threshold` detecta a ausência do proc e usa o stamp clássico de 16 B com o `pi_mutex` real do frame do futex (o kernel 4.9.185 do 3940X2 não tem `write_CMA_threshold_proc`); (2) `setup_fakelock()` roda antes da corrida, o `nice_tid()` é disparado imediatamente após o stamp em spin puro sem syscalls/logs na janela (fast-path) e o log da dança sai depois; (3) `main` pinada na CPU0 e victim na CPU1 quando há <3 CPUs online (CPU2/CPU3 em hot-unplug no Roku OS 16) ou se `pin(2)` falhar.
- **Validação TV 3940X2 (OS 16.0.4.853):** ParseJSON UAF com descoberta dinâmica em runtime → `u501sh` 2223; `gx_bind_soft` genérico v2: read `0xc0a102b4` → `a=2fe60000 b=2fe6e000`, esc com `uid=0`, `task->fs=init_fs`, `task->nsproxy=init_nsproxy` e filho escapado (o `rootagent_clean` parou em `copy_local_file`/`ETXTBSY` porque o rootagent do boot já rodava de `/tmp/rootx/ra6`; fluxo `srpatch`/`sroot_tool` do app não testado neste alvo); superroot (`grsec_lock=0` + 12 flags; `mount`/`/proc`/`dmesg`/`chmod` reais) e root+superroot persistentes no boot em 3 reboots reais seguidos com worker dedicado (hook `/nvram/SharedObjectNumPages` → `gx_bind_soft esc`, prova `/nvram/miragem_root_proof.txt` com `SUPERROOT=ok`). `lock_optional: true`.
- **App/Studio/testes/docs:** `data/targets/3940x2-16.0.4.853.{env,json}` e `kernels.json` sincronizados no app/Studio/site; `root_persist.sh` seleciona o alvo 3940x2 (`MODE=experimental`) pelo kernel/build; testes atualizados (instalador 3 alvos, `test_fallback_kernel.py`, Studio kernels/model/payload; suíte Node 76/76 sem falhas, 5 skips) e `docs/KERNELS.md`/README/CHANGELOG. **Não reconstruído neste PR:** `apps/miragem-roku/bin/gx_bind_soft` e `studio/www/resources/miragem-roku.zip` (rodar `tools/build_parsejson_app.py` com `arm-linux-gnueabi-gcc-14` antes de release). Sem tag/release.

## Não lançado — checagem de modelo/hardware antes de alvo/GhostLock (2026-12-24)

- **Problema:** o app casava alvo H536X só por OS/build/kernel; um aparelho de outro hardware (ex.: Element E450AC58R, HW `G000X`, mesmo Roku OS 15.0.4 build 5537) recebia payload/offsets H536X e travava/reiniciava.
- **Correção:** `kernels.json`/`brightscript_targets.json` (e cópias do app/Studio) agora trazem metadata específica: `model_ids` (`H536X`/`PTV24G5YR2CP`), `model_numbers` (`H536X`), `model_names` (`PTV24G5YR2CP`) e `hw_models: ["H000X"]` apenas informativo (**H000X sozinho não valida** — vários modelos Roku TV retornam H000X em `GetModel()`); sem `G000X`/Element; `target.env` leva `model_ids=`/`model_numbers=`/`model_names=`/`hw_models=`. O app lê `roDeviceInfo.GetModel()/GetModelDetails()/GetModelDisplayName()` + ECP `/query/device-info` **pelo IP da TV** (`model-number`/`model-name`/`friendly-model-name`/`vendor`/`hardware`), registra `model`/`hw`/`modelNumber`/`modelName` no diagnóstico e só usa alvo estático/fallback/legacy/offsets/GhostLock se OS/build/kernel **e** o par específico modelNumber+modelName casarem (normalização exata; vazio/genérico/ambíguo/ECP 403/offline é conservador). Modelo diferente (TCL com H000X, Element `G000X`/E450AC58R) ignora alvo H536X/legacy, avisa “modelo não validado / talvez compatível” e segue na descoberta dinâmica ParseJSON + coleta uid501 (`uname -a`/`/proc/version`/`/etc/build-info`), sem GhostLock/offsets estáticos até modelo específico+kernel+build baterem. Studio (`kernels/payload/autoport/persistence/updates`), `fallback_kernel.py` (`--model-ids/--model-numbers/--model-names/--hw-models`), `build_parsejson_app.py` e validadores de persistência/TV foram ajustados; H536X 15.0.4 legacy v1 e 15.3.4 v2 preservados. App segue 1.2.10 (manifest inalterado); testes com dispositivo simulado cobrem H536X v1/v2, TCL/H000X sozinho, G000X/Element e campos vazios/ECP offline sem GhostLock. Sem validação em TV/hardware nesta rodada; sem tag/release.

## Não lançado — H536X 15.3.4.2402 (GhostLock v2 + persistência V2 runtime-config) (2026-12-24)

- **Split explícito GhostLock v1 legacy x v2 + default/latest 15.3.4:** cada alvo de `kernels.json`/app agora tem `ghostlock_version` (`1` = H536X 15.0.4.5537/4.9.118/`04E05537A` validado v1 legacy; `2` = H536X 15.3.4.2402/`DDG.34E02402A` validado v2) e a raiz tem `default_target: "h536x-15.3.4.2402"`. `bin/target.env`/`bin/target.json` do ZIP e o default do Studio/instalador são o latest 15.3.4 v2; o app grava/instala **sempre** o `target.env`/`target.json` do alvo selecionado (15.0.4 recebe v1 sem os 5 campos v2 + binários legacy 1.2.0; 15.3.4 recebe v2 + binários genéricos) e os binários/scripts/Studio/`fallback_kernel.py` recusam v2 no 15.0.4, v1 fora do 15.0.4 e v2 sem `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`. O ZIP leva `data/targets/<id>.env|json` para `root_persist.sh`/`root_persist_tv.sh` escolherem pelo kernel/build real (15.0.4 -> `MODE=validated`; 15.3.4 -> `MODE=experimental`), ignorando override de outra build; `target_config.h` resolve `use_v2` por `ghostlock_version` (não pela mera presença de campos) e o `miragemd` valida a versão. Testes: contrato C (harness `target_config.h`), seleção PC/TV (`tools/test_release_split.py`), `tools/test_fallback_kernel.py`, Studio (payload/persistência/paridade H536X com v2 derivado) e instalador com 2 alvos/default 15.3.4. Sem tag/release/comentário em issue; sem hardware/TV nesta rodada.

- **Alvo novo `h536x-15.3.4.2402`** (H536X / Philco PTV24G5YR2CP, Roku OS 15.3.4 build 2402, `DDG.34E02402A_@20260822_18:59`, kernel 4.9.118 ARMv7 sem KASLR): adicionado a `kernels.json` com 23 offsets e bloco `superroot` derivados pelo `tools/fallback_kernel.py` (ELF exato, `todos=[]`), agora com os **5 campos GhostLock v2** (`ghost_buf=0x8088aa2c`, `init_task=0x80823400`, `init_fs=0x80831014`, `init_nsproxy=0x8082a948`, `panic_on_oops=0x8087d32c`) e `grsec_block=0x8081d50c`/`grsec_lock=0x8081d568`.
- **GhostLock v2:** fake `rt_mutex` via `/proc/CMA_threshold` (copia até 20 B para `ghost_buf`) + stamp `sendmmsg` de 40 B para o `rt_waiter`; escrita de `panic_on_oops=0`, `cred`/`real_cred`, `task->fs=init_fs` e `task->nsproxy=init_nsproxy` (alinha `mnt_ns` init para `mount` real). `target_config.h`, `gx_bind_local.c` e `srpatch_soft.c` exigem/validam os 5 campos em alvos não-legacy; o app Roku gera `target.env`/`target.json` runtime com todos os campos a partir de `kernels.json`.
- **Validação TV H536X 15.3.4.2402:** root real `uid=0`, `CapEff=0000003fffffffff`; escape de chroot; `SUPERROOT status findtask=0 lock=0 deny_mount=0 caps=0 deny_sysctl=0`; `mount("tmpfs")`/`/proc`/`dmesg`/`chmod`/`mknod`/`chroot` reais; manager 8090, SSH 22, bindsh 2222. Root persistente V2 **runtime-config/experimental** validado em reboot controlado: worker uid=501, `gx_bind_soft esc rc=0`, `srpatch step grsec_lock 1->0`, `sroot_tool bad=0`, `after_root.sh` `DONE`/`install.done`, `attempts=0`, hook restaurado e depois removido por `disable`.
- **`after_root.sh`:** `APPS reapply` limitado a 20 s (`setsid` + watchdog + `killall pluglist`) para o `pluglist` legado não travar o `DONE`/decisão do hook; `root_persist_tv.sh` prefere `target.env`/`target.json` runtime de `/tmp/miragem` ou `/tmp/appx` e `root_persist.sh` aceita overrides/coleta da TV; scripts validam os 5 campos v2 em alvos não-legacy.
- **Autoport/testes/docs:** `fallback_kernel.py` deriva os 5 campos v2 (com testes leves em `test_fallback_kernel.py`, incluindo contrato de `kernels.json`, `compare_with_known`, `make_target_entry`, `build_draft` e validação opcional contra ELF real); docs (`KERNELS`, `PORTING`, `INSTALL`, `SUPERROOT`, `PERSISTENCE`, `PARSEJSON-UAF`), README e `verified` atualizados. Sem tag/release, sem flash/MTD/U-Boot/update.

## Não lançado — root persistente V2 confiável no boot (2026-12-23)

- **Causa raiz (dupla):** (1) o `boot.sh` bloqueava o `rcS` por ~20 s aguardando o root; isso estoura o watchdog do boot e a TV reinicia no meio do GhostLock; (2) manter um wrapper `after_root.sh` (shell extra + espera/sleep) logo depois das 6 danças GhostLock do `gx` fazia o `srpatch`/`grsec_lock` (7ª dança) congelar a TV com alta frequência.
- **Correção:** `root_persist_boot.sh` retorna o `rcS` imediatamente e destaca o worker uid=501 (setsid); o worker aguarda settle (`uptime >= 45 s` + `/tmp/app_perf/start_app`), restaura o hook antes do `gx` (retry no próximo boot se o GhostLock travar), fecha os fds 0..127 exatamente como o app, fica 25 s quieto durante o GhostLock e monitora `install.done`/`STATUS uid=0`; ao sucesso zera `attempts`, restaura o hook e permanece como watcher uid=501 (a cada 15 s enquanto `ENABLED`). O bundle passou a executar o `after_root.sh` original **direto** pelo `rootagent_clean` (sem wrapper; `after_root_orig.sh` mantido como cópia). `tools/root_persist_tv.sh` gera o mesmo bundle sem `WRAPPER_TEXT`; docs e testes atualizados.
- **Validação TV H536X 15.0.4.5537:** 2 reboots controlados consecutivos (`sync; echo b > /proc/sysrq-trigger`) OK no primeiro boot: settle em uptime ~45 s, `SUPERROOT before lock=1` → `SRPATCH OK grsec_lock=0` → `SROOT_TOOL` → manager 8090/SSH 22 → `APPS reapply` (Doom/Privacy) → `PRIVACY auto apply rc=0` → `STATUS uid=0 findtask=0 lock=0` → `attempts=0`, hook restaurado, input final `tvinput.hdmi1` (Xbox); o 2º reboot incluiu troca de entrada via ECP (`Home`+`InputHDMI1`) durante o boot sem afetar o hook.

## v1.1.1 — 2026-12-23

### Correção — diagnóstico de persistência travado atrás do reapply no app (app Roku 1.2.10 + Studio 1.1.1)
- **Sintoma/causa:** em **Ajustes**, o root persistente V2 podia ficar em “Consultando persistência… / Diagnóstico não carregado” por 10–30 s (parecendo travado) porque o `POST /api/tweaks/run` de `status` entrava na fila única (`queueReq`) atrás do `POST /api/apps/reapply` automático do startup do app; no manager single-thread da TV o reapply bloqueia os demais requests enquanto reaplica Doom/Privacy.
- **Correção app Roku 1.2.10 (`build_version=10`):** `MiragemTask` dedicada `rpTask` para `status`/ativar/desativar persistência (fora da fila principal e do reapply), `handleRootPersistResult`/`onRpTaskPayload` com timeout e `rpTask` timeout no poll; carregamento imediato “Consultando persistência…” ao entrar em Ajustes; removido o `/api/apps/reapply` automático no startup (o `after_root.sh` já reaplica no boot/root) e adicionado **Reaplicar apps do registro** manual em Ajustes com estado/erro. Ativar/desativar continua com confirmação e sem reboot automático.
- **Validação TV H536X (sem reboot):** app 1.2.10 instalado via portal Digest (Install Success); abrindo Ajustes logo após o launch, `rootpersist status=enabled cap=validated can=true` apareceu em <5 s sem reapply automático no `apps.log`; refresh manual repetiu `status=enabled cap=validated can=true`; root/superroot (`0 0`), hook `/nvram/SharedObjectNumPages`, `MODE=validated`, `attempts=0`, Privacy (`enabled=1`, firewall 39/35, LinkDB real) e input `tvinput.hdmi1` (Xbox) preservados.
- **Testes/build:** testes atualizados (74/74 Node no Windows); build Windows 1.1.1 (NSIS 126.352.102 B SHA256 `F49721DA7A89146351059F9E75D1C3767E7E4163DD43DE3E8E5C9CCB54CB98AE`; portátil 163.967.927 B SHA256 `BB8CA5512487999521E10CDC2B6F4C748B31D0250E834A7DDD8362D2CF76ABE0`; `app.asar` 10.029.001 B SHA256 `6A7AEB221A3DA07B14359E1A7EBF1BE3C0CDDC6EDC20AFD18D474EE0CDDA9904`); app ZIP 3.472.635 B md5 `aeb6d1dac24385f7469560eab2583996` SHA256 `51a14e9d1a2724fef673e02d74d76374bc14165cfecf15b543895c32b0ca539c`; APK debug Android via workflow; release **v1.1.1** (tag `v1.1.1`).

## v1.1.0 — 2026-12-23

### Miragem 1.1.0 / app Roku 1.2.9 / Studio 1.1.0 — root persistente V2 portátil, Privacy auto e Loja no Studio
- **Root persistente V2 com detecção por capacidade (não só H536X):** `tools/root_persist_boot.sh` detecta o init script que lê `/nvram/SharedObjectNumPages`/chama `shared_object_alloc` e o caminho real do hook; valida o alvo pelo `MODE` + `target.env`/`target.json` empacotados. **H536X 15.0.4.5537 (`4.9.118`/`04E05537A`) continua sendo o único alvo validado** e usa exatamente o caminho legacy 1.2.0 (`MODE=validated`). Outros alvos derivados (`MODE=experimental`) usam os binários genéricos runtime-config + `target.env`/`target.json`/`kernels.json`/`targets.json`, com validação rígida (sem `TODO`, offsets hex32/faixas/arch/grsec/flags/apply) e abortam sem GhostLock se kernel/build não casarem. `tools/root_persist.sh` passou a montar o bundle a partir do `target.env` do ZIP (legacy só para H536X; experimental para derivados) e `check/enable` mostram `target=<id> mode=...`; `tools/root_persist_tv.sh` roda na TV via `POST /api/tweaks/run` (stage/status/enable/disable idempotentes, 30 arquivos/MANIFEST/MD5), com `restore_hook.sh` usando o hook detectado. **Estado de capacidade:** `validated` / `experimental` / `needs_port` / `unsupported`.
- **App Roku 1.2.9 (`build_version=9`):** nova opção em **Ajustes** para ativar/desativar root persistente V2 (estado real de hook/ENABLED/attempts/MANIFEST, capacidade/alvo, confirmação com avisos, sem reboot automático); usa `POST /api/tweaks/run` + `data/root_persist_{tv,boot,restore_hook}.sh` embutidos (fora de `bin/` para o bundle manter os 30 arquivos). Strings PT/EN e testes de regressão.
- **Miragem Privacy auto no boot:** `tools/roku_after_root.sh` e `tools/legacy_h536x/roku_after_root.sh` (e o bundle V2 do app 1.2.9) aplicam automaticamente `privacy.sh apply` (persistido em `/nvram/miragem/privacy/privacy.sh` ou extraído de `privacy.zip`) quando o Privacy está instalado e `enabled != 0`, com log em `/tmp/miragem/privacy-boot.log`; nunca chamam `restore`, não desmontam hosts/overlay e não bloqueiam o `DONE`.
- **Miragem Studio 1.1.0 (`versionCode 13`/`versionName 1.1.0`):**
  - **Wizard passo 6 pós-root:** diagnóstico de capacidade/target e opção de ativar root persistente (confirmação extra no modo experimental; `needs_port` explica que precisa derivar o port), opção de instalar o **Miragem Privacy** (catálogo), escolhas persistidas, tudo reconfigurável no Manager.
  - **Manager:** cards/botões de persistência (verificar/ativar/desativar) e Privacy (verificar/instalar), resumo da Loja.
  - **Nova aba Loja:** lê o catálogo GitHub `miragem-apps/index.json` (6 apps: Doom, Miragem NDK, Quake, Fruit Ninja, Half-Life/Xash3D e Miragem Privacy 1.0.2), detalhes/avisos, estados instalado/live/slot, escolha de slot apenas seguro/oculto (exclui protegidos/visíveis/voláteis/dev), download+md5/tamanho, upload `POST /api/store/package/<id>`, instalação `POST /api/apps/install/<id>?slot=...`, remoção `POST /api/apps/remove/<id>`, launch ECP, log/progresso e tratamento de offline/403/404/429/manager offline.
  - **`core/persistence.js` + `core/store.js`:** validação de `target.env` (`validateTargetEnvForDevice`), avaliação de capacidade, extração do script embutido no ZIP, ações via `/api/tweaks/run`, parse do catálogo/slots/status/ações; `miragemd` ganhou `GET /api/persistence` (read-only) e `manager.js` clientes correspondentes.
  - i18n PT-BR/EN/ES com **1437 chaves** (paridade testada).
- **Testes/docs/build:** novos testes `persistence-store.test.mjs` + regressões atualizadas para 1.2.9/1.1.0; `node tools/build_parsejson_app.py --no-compile` gera app 1.2.9 (ZIP final 3.472.060 B md5 `15f341cf12b21b3f0f49f192ff7dada8`, SHA256 `bc93b90de2152bbe56a8f9533a5f762848f9a4cce8ac8362b4e49ede706a4dfe`); `miragemd.arm` recompilado (md5 `50e897ee2f4e70325d8f87fdb7a5e3a9`); docs (`PERSISTENCE`, `PRIVACY`, `STUDIO`, `QUICKSTART`, `INSTALL`, README, `studio/README`) atualizadas para detecção por capacidade/H536X único validado/experimental. **74/74 testes Node no Windows**; build Windows 1.1.0 validado (NSIS 126.351.415 B SHA256 `A2F67238CDDA511D0E6AE5360B7EA4C6FEB0C15F802E0493AABC430372E15414`; portátil ZIP 163.967.434 B SHA256 `8BD035DEEA927B488BEF21AE1A5E8B7AF8C864F536ED6BF2701F56676849F7FA`; `app.asar` 10.028.425 B SHA256 `5B9A3AA4D70D21AB117CFEF67A7D907A2D747C280CC193B0B7FA406EDDEFFADE`) e **release v1.1.0 publicada** (tag `v1.1.0`: `miragem-roku.zip`, `Miragem-Studio-1.1.0-win-x64.exe`, `Miragem-Studio-1.1.0-win-x64-portable.zip`, APK debug Android via workflow `studio-android.yml`). Validação TV sem reboot: status real `validated`/hook ativo/Privacy instalado; helper Privacy apply sem restore; libs/scripts testados em `/tmp`; sem reboot e sem desativar root persistente.

## v1.0.11 — 2026-12-22

### Issue #2 — HTTP 403 em `/query/apps`: “Control by mobile apps” documentado + tratamento no Studio
- **Issue:** [#2](https://github.com/teogabrielofc/miragem/issues/2) (RJohnsonPGH):
  `/query/apps` retorna 403 por padrão quando **Control by mobile apps** não
  está em `Enabled`, e isso não era mencionado no quickstart/outros guias.
- **Documentação:** `README.md` (pré-requisito no topo, quickstart, troubleshooting),
  `docs/QUICKSTART.md`, `docs/INSTALL.md` (§3.3 “Troque HTTP 403 em
  `/query/apps`”), `docs/STUDIO.md` (§0 pré-requisito + comportamento),
  `docs/TESTERS.md`, `docs/SITE.md`, `studio/README.md` e `site/landing.html`
  (PT/EN/ES) agora explicam: na TV ative **Settings → System → Advanced system
  settings → Control by mobile apps → Network access → Enabled** (variantes:
  `External control → Network access`, `Mobile app control`; PT:
  Configurações → Sistema → Configurações avançadas do sistema → Controle por
  aplicativos móveis → Acesso à rede → Ativado). O 403 é **separado do dev
  mode/portal Digest (porta 80, senha `rokudev`)**: `POST /plugin_install`
  pode continuar funcionando, mas listar/confirmar apps, `keypress` e `launch`
  ECP podem falhar; se o launch ECP seguir bloqueado, abra o app Miragem
  manualmente na TV. `/query/device-info` pode responder normalmente.
- **Studio 1.0.11:** `core/ecp.js` marca `forbidden: true` em 403
  (`getDeviceInfo`, `getApps`, `getActiveApp`, `keypress/keydown/keyup`,
  `launch`); `core/discovery.js` adiciona card **Controle por apps móveis (ECP
  /query/apps)** e card do app Miragem em `warn` com orientação acionável
  (`ecpAppsForbidden`, `ecpAppsStatus`); `core/portal.js` para a verificação
  de `/query/apps` em 403 sem marcar falha no portal (`result.appsForbidden`/
  `launchForbidden`, `ok` preservado de `Application Received`); `core/onboarding.js`
  `canContinueAppStep()` permite avançar no passo 4 quando o app está atual ou
  `/query/apps` está 403; `app.js`/`index.html` mostram badges/logs/toasts e
  dicas no wizard; `scripts/test-tv.mjs` reporta `apps.forbidden/status/error`.
  i18n **PT-BR/EN/ES = 1268 chaves** idênticas (placeholders preservados).
- **Testes:** `tests/portal-discovery.test.mjs` (mock ECP `/query/apps` e
  `/launch` 403 + portal Digest continuando), `tests/i18n.test.mjs` (textos de
  403/Control by mobile apps nos 3 idiomas), `tests/updates-onboarding.test.mjs`
  (`canContinueAppStep` current/forbidden/erro/pendente). Windows/Node 24:
  **67/67**; Linux (sem fixture Semp): 66 pass + 1 skip. `build_site --check`,
  `build.mjs` e `check_site.mjs` OK.
- **Versões/artefatos:** app Roku **1.2.8 é o mesmo** (`miragem-roku.zip`
  3.178.802 B, md5 `b4d4e68f995f111526a05cca1ef8adcc`, SHA256 `8124adb74dc913ee3a3b1bada4c0b88fc240b5e82aeec975afe25ea21aa7b750`; sem mudança no app Roku);
  **Studio 1.0.11** (Android `versionCode 12`/`1.0.11`); build Windows
  instalador NSIS `126.042.147 B` SHA256 `6e72b868a2cf67e2724d69251dd3153e1e36c4cb431b8a3a4074d9c726a352cc`, portátil `163.649.587 B`
  SHA256 `5dc349dc6502b11a24edb8181015dcf5b733238758e6c9b438ebc2b7b94ba7f0`; `win-unpacked` 384.745.207 B, `app.asar` 9.622.652 B
  SHA256 `e32ddb04723b97707a36f09271bf74b8660a5a1e10109d2e62c61885b78152ab`; artefatos em `release-v1.0.11/`.
- **TV:** não tocada nesta correção; segue no estado anterior (root/superroot
  ativos, Miragem 1.2.8, Privacy 1.0.1 ativo com LinkDB real persistido, Doom
  em `696778`, input `tvinput.hdmi1`). Sem flash/MTD/update/reboot.
- **Observação:** a issue não foi comentada pelo Commander (o dono comenta);
  `/query/apps` 403 também pode aparecer em `Limited`/`Default`; a lista de
  variantes de menu por modelo/versão está documentada em `docs/INSTALL.md`.

## v1.0.10 — 2026-12-22

### Miragem Privacy 1.0.2 em repositório próprio (LinkDB persistente no NVRAM real) + app Roku 1.2.8 / Studio 1.0.10
- **App movido para repositório próprio:** `teogabrielofc/miragem-privacy`
  (<https://github.com/teogabrielofc/miragem-privacy>, commit inicial `2a0d3bd`, release **v1.0.2**
  <https://github.com/teogabrielofc/miragem-privacy/releases/tag/v1.0.2>) — repositório do app principal fica mais enxuto (sem
  `apps/miragem-privacy/`, `tools/privacy.sh`, `tools/build_privacy_app.py`,
  teste do app, pacote local e entrada `privacy` no `store/index.json`).
  `docs/PRIVACY.md` vira ponteiro/link para o novo repo; o catálogo remoto
  `miragem-apps` continua listando o app (commit `736c93e`, `privacy` 1.0.2).
- **Miragem Privacy 1.0.2:** `miragem-privacy.zip` **339.865 B**, md5
  `8da7fbccab5254f98c8d0b543b83d425`, SHA256 `9750563443ffd85401a05bd98fcd0c99398e72790bba78ca20879bcac4beb469` (16 arquivos, `build_version=2`).
  - **LinkDB agora é persistente no NVRAM real** (`/nvram/system.conf.db`,
    yaffs `/dev/mtdblock3`): `privacy.sh` cria um bind alias simples de
    `/nvram` em `/tmp/miragem/privacy/nvram-real` (bind simples não propaga o
    bind filho `/nvram/system.conf.db` do overlay do `apps.sh`), valida
    `yaffs`/`/dev/mtdblock3` pelo `mountinfo`, grava e confere as 11 chaves no
    **arquivo real** com `/bin/linkdbedit` e também na cópia overlay da sessão;
    desmonta só o alias no `trap EXIT` — não desmonta overlay/`/etc/hosts`.
    Backup original em `/nvram/miragem/privacy/backup/linkdb.tsv` (lido do DB
    real, preservado em reaplicações, validado antes de usar); `restore`
    devolve real+overlay aos valores originais; `status` traz `overlay_ok`,
    `real_ok`, `persisted`, `overlay_matched`, `real_matched`, `real_access`.
  - Firewall IPv4+IPv6 (72 regras) e hosts/DNS (16 domínios) continuam de
    sessão/RAM; LinkDB (ACR/DAI/AdID/voz/HbbTV/BT auto-update) sobrevive a
    reboot. O script persiste cópia em `/nvram/miragem/privacy/privacy.sh`.
  - **Validado na TV H536X:** alias real = yaffs `/dev/mtdblock3` inode 514
    (overlay = tmpfs inode 32609); `linkdb-apply` gravou 11/11 no real e no
    overlay, backup original preservado, idempotente; leitura pelo alias após
    remontar confirmou persistência real sem reboot; `linkdb-restore` devolveu
    real+overlay aos originais (idempotente) e reapply final deixou 11/11
    ativos (`persisted=true`, rechecagem com uptime ~2841 s); firewall/hosts
    permaneceram ativos; anotada oscilação transitória de um daemon Roku
    reescrevendo `Bluetooth/AuxDataAutoUpdate` (reaplicação idempotente
    corrigiu). **Sem reboot** (proibido); persistência pós-reboot real foi
    provada lendo o arquivo yaffs real.
- **Correção/hook no `tools/apps.sh`** (md5 `f59b543935f8ed10837a27442501c18f`,
  incluído no app Roku **1.2.8** `build_version=8`): `cmd_remove` chama
  `privacy_remove_linkdb` antes de apagar meta/pacote; para `id=privacy`, se
  houver backup LinkDB, executa `linkdb-restore` do
  `/nvram/miragem/privacy/privacy.sh` persistido (ou extraído de
  `data/privacy.sh` do ZIP) sem desmontar hosts/overlay, garantindo que
  remover o app não deixe as flags no NVRAM real. Validado estaticamente
  (`sh -n`/revisão; não removido app em uso na TV).
- **App Roku 1.2.8 + Studio 1.0.10** (`versionCode 11`): `miragem-roku.zip`
  **3.178.802 B**, md5 `b4d4e68f995f111526a05cca1ef8adcc`, SHA256 `8124adb74dc913ee3a3b1bada4c0b88fc240b5e82aeec975afe25ea21aa7b750`; suíte **65/65**
  Windows/Node 24 (teste do Privacy saiu junto com o app para o repo próprio);
  build Windows 1.0.10 instalador NSIS `126.039.339 B` SHA256 `aaa53e58043ba4257225cfcd3dfa9cf03d077a9b6cf7a397d472c10d745c60c4`,
  portátil `163.643.601 B` SHA256 `1aed58096a14bb3268698db9c0ab644735dbe3bcd38ad1162b73a9614c14d0af`; `win-unpacked` 384.717.974 B,
  `app.asar` 9.595.419 B SHA256 `268e507d94b2cc349514a6c9478d299f2e82beacfd49362798da5ef15aeae8a0`; artefatos em
  `release-v1.0.10/`.
- **TV H536X no fechamento:** root/superroot ativos, sem reboot desde a
  recuperação (~uptime 2841 s no teste do Privacy); firewall/hosts/LinkDB
  ativos no app Privacy instalado em `709724` (pacote 1.0.1 na TV; 1.0.2
  publicado no repo novo/Loja); Doom `live:true` em `696778`; Miragem em `dev`
  atualizado para 1.2.8 via portal Digest; input `tvinput.hdmi1` (Xbox).
  `privacy.sh` novo e LinkDB real persistente validados na TV; pendente apenas
  reinstalar o app Privacy 1.0.2 na TV se desejado (mesmo slot).
- **Limitações:** LinkDB real persiste até usar “Desativar e restaurar” ou
  remover o app com o hook do `apps.sh` 1.2.8+; firewall/hosts/DNS/root
  continuam de sessão. Restore completo ainda mexe em mounts de `/etc/hosts`
  e já coincidiu com reboot na validação (use janela de manutenção); DNS/SNI
  em texto claro não cobre DoH/ECH/IP fixo; sem teste físico de AirPlay/HomeKit
  com iPhone; sem flash/MTD/firmware/DRM. Runtime-config de kernel novo segue
  experimental e Semp S42R só offline.

## v1.0.9 — 2026-12-22

### Novo app Miragem Privacy 1.0.1 (“Dumb TV”) + app Roku 1.2.7 / Studio 1.0.9
- **Miragem Privacy 1.0.1** (`apps/miragem-privacy/`, BrightScript/SceneGraph
  puro, sem NDK/binário nativo; `id=privacy`): app separado para bloquear
  ACR/content recognition, telemetria/logs, anúncios, voz/áudio e atualização
  automática do Roku OS, mantendo apps/Loja/ECP/manager/SSH e casting local.
  - `tools/privacy.sh` (embutido como `data/privacy.sh`; agente root via
    `POST /api/tweaks/run` do `miragemd`, sem recompilar o manager):
    hosts/DNS em duas camadas (tmpfs sobre `/etc/hosts` e
    `/var/run/dnsmasq/etc/hosts` + `SIGHUP`) para 16 domínios; firewall
    iptables/ip6tables (cadeias `MIRAGEM_PRIVACY`/`MIRAGEM_PRIVACY6` em OUTPUT,
    SNI/Host/QUIC em texto claro, allowlist LAN/loopback/link-local/multicast);
    11 chaves oficiais do LinkDB (`ACR/*=false`, `AdIdTrackingDisabled=true`,
    `IsOptOutVoice=true`, `HbbTVDoNotTrack=true`, Bluetooth auto-update off) com
    backup/restore fiéis; preferência/backup persistente em
    `/nvram/miragem/privacy/`. Tudo em sessão/RAM (sem flash/MTD/firmware).
  - App com UI PT/EN/ES, estado/métricas (firewall, hosts/DNS, LinkDB, root),
    **Ativar/Reaplicar**, **Desativar e restaurar**, auto-aplicação ao abrir se
    `enabled=1`/auto, slot oculto seguro (validado em `709724`), entry na
    `store/index.json` e pacote `store/packages/miragem-privacy.zip`.
  - `miragem-privacy.zip` **337.930 B**, md5 `29fa309b906dea231dded4dfdbd1e142`, SHA256 `13028267384c3906643e6878aad5fe0ce422914dd52d31d51896185c86ba24f3`
    (16 arquivos; a validação ao vivo usou o build funcional `e2f2345...`, mesmo
    `privacy.sh`/regras; o pacote 1.0.1 difere no texto de versão/rodapé da UI).
- **Correção em `tools/apps.sh`** (md5 `1d0cab31ebb649fa26a25fd9ed4b44ee`):
  app BrightScript/SceneGraph em slot oculto de tema/screensaver recebe
  `SDKLauncherSupported=1` no attr vivo (`rawstr`) e no attr JSON (só não-NDK);
  `remove` ganhou fallback `rawstr` para restaurar chaves SSO (`avisos=0`).
  Isso corrige launch `503`/`EXIT_APP_ERROR` de apps SDK instalados nesses
  slots (usado pelo Miragem Privacy e por apps futuros).
- **App Roku 1.2.7** (`build_version=7`) com o `apps.sh` corrigido; **Studio
  1.0.9** (Android `versionCode 10`/`1.0.9`); testes `privacy-app.test.mjs`
  (estrutura/hashes/catálogo/agente) e suíte **69/69** no Windows/Node 24.
- **Validado na TV H536X (15.0.4.5537):**
  - Privacy instalado em `709724`, `live:true`; UI SceneGraph 1280×720; proteção
    ativa: 72 regras (38 IPv4 + 34 IPv6), 2 mounts hosts tmpfs, LinkDB 11/11;
    DNS/hosts bloqueia os 16 domínios (`127.0.0.2`/`::1`) e permite
    `api.roku.com`/`channels.roku.com`/`example.com`; payloads
    `liberty.logs.roku.com`/`sw-update.cs.roku.com` em TCP 80/443/QUIC sofrem
    reset/REJECT (contadores sobem) sem afetar `Host: example.com`; `rclogd`
    fica vivo; apply/restore idempotentes; toggle automático/desligado ok;
    `apps.sh remove` restaurou attr/attr JSON/slot com `avisos=0`.
  - Apps/ECP/SSH/casting: `+SBT` abriu via ECP (HTTP 200), ECP 8060, manager
    8090, SSH 22, shell 2222 e listeners locais de casting (AirPlay 7000/7250,
    DIAL/8080/8088/8089, SSDP 1900/udp, mDNS 5353/udp) ativos. Doom permaneceu
    em `696778`; Miragem em `dev` e apps originais preservados. Sem teste físico
    de AirPlay/HomeKit com iPhone real.
  - **Incidente honesto:** durante a validação a TV reiniciou inesperadamente
    duas vezes (uma durante um `restore`/unmount de hosts e outra numa tentativa
    de re-root), perdendo root/overlays de sessão; o fluxo foi recuperado pelo
    app Miragem/ParseJSON UAF e o estado final revalidado estável (uptime
    >12 min no fechamento). A causa não foi determinada; nada no script chama
    reboot/flash. Recomenda-se janela de manutenção para `restore`/reaplicação.
  - **Estado final TV:** `tvinput.hdmi1` (Xbox); root+superroot ativos; manager
    8090/SSH 22/2222 ativos; Miragem Privacy 1.0.1 ativo em `709724`; Doom
    `live:true` em `696778`; app Miragem **1.2.7** instalado via portal; proteção
    ativa (preferência `1`, backup LinkDB em `/nvram/miragem/privacy/`).
- **Testes/build:** `npm test` **69/69** (Windows/Node 24); build Windows 1.0.9
  instalador NSIS `126.038.504 B` SHA256 `bf0bc1dfe937b614a9907693b0b2d20d11e0521c80b8e24c9a9846c9b1205799`, portátil `163.643.871 B`
  SHA256 `3c11b539cf4065cace49f773df9f53c52cfc576b14d152319c9982e8f13c5e52`; `miragem-roku.zip` `3.179.144 B` md5 `975a95355df0e9de7b20bc606e61b916` SHA256
  `8c3754c20372fdd67140e80cfdef4c52de07dc89e353728d7aad1ab7aaee54fd`; `win-unpacked` 384.718.312 B, `app.asar` 9.595.757 B SHA256
  `d82dc994b6b63862bbc2705cc9e8b57a4b401395e6044e7d15be8c41396bb0ce`; artefatos em `release-v1.0.9/`. Relatório
  `brightscript-re/PRIVACY-APP.md`.
- **Limitações:** firewall/hosts/LinkDB/root são de sessão (pós-reboot: reativar
  root pelo Miragem e abrir o Privacy); DNS/SNI em texto claro não cobre
  DoH/ECH/IP fixo nem domínios novos fora da lista; ACR/DAI desligado via
  LinkDB sem validação visual em Settings nem captura de tráfego ACR; o app usa
  o endpoint root local já existente `/api/tweaks/run` (manager 8090 sem auth —
  use rede confiável); runtime-config de kernel novo segue experimental e Semp
  S42R só offline; sem flash/MTD/update de firmware.

## v1.0.8 — 2026-12-22

### Slot screensaver/tema ativo (5534): causa real do “Doom sai e o relógio volta”
- **Diagnóstico (TV H536X, root/superroot ativos):** a 1.0.7 reaplicava o app
  no slot registrado, mas o `5534` é o plugin **screensaver visível/ativo**
  (`m._c.has_screensaver=1`, sem `m.hidden=1`). Às 18:00 UTC o Roku reescreveu
  `/tmp/ipc/plugins/*.attr`/`repository.data` e `/nvram/plugins/5534.zip` com o
  pacote original do **Relógio analógico** (`md5 24ba32bf...`, `LastPluginRun=5534`),
  independente do root/overlay: `apps.sh status` voltou a `live:false` e o
  relógio substituiu o Doom. Reaplicar no mesmo `5534` só repetia o ciclo.
- **Correção:**
  - `tools/apps.sh` (md5 `92a6dc02d14291b92821615c83ed654b`):
    `attr_file_volatile`/`slot_attr_volatile`/`meta_slot_volatile` detectam
    theme/screensaver visível/ativo (sem `m.hidden=1`, via backup
    `original.attr.json` ou attr vivo); `is_safe_slot` e `list-slots` só marcam
    theme/screensaver **oculto** (`m.hidden=1`) como seguro; `install` recusa
    novo retag em slot screensaver/tema ativo (override
    `MIRAGEM_ALLOW_VOLATILE_SLOT=1`); `reapply` **migra** o app de slot volátil
    para slot oculto seguro (Auto → `696778`), preservando pacote/registro/LinkDB:
    remove restaura o original do slot antigo e instala no novo.
  - App Roku **1.2.6** (`build_version=6`, com `bin/apps.sh` novo) e Studio
    **1.0.8** (Android `versionCode 9`/`1.0.8`), testes `store-slot-regression`
    ampliados.
- **Validado na TV H536X:** migração `5534 -> 696778` (`remove` restaurou
  `Relógio analógico` em 5534; `install` retagou 696778 → Doom); `/query/apps`
  `696778 Doom`; Home/ECP/`launch/696778` sobem `doom_ndk` (processos vivos);
  attr JSON `m.title=Doom`/`m.ndk_app_path=/bin/doom_ndk`; zip view md5
  `1f362d8604a447bcf786130a12ac7e0f`; registry/meta `slot=696778`; 5534 ficou
  com o zip/attr original do relógio; ~7 min ocioso mantiveram 696778 Doom live
  (sem restauração); root/superroot ativos (`findtask=0`, `lock=0`); app 1.2.6
  instalado via portal Digest (`Install Success`, 3.178.090 B, md5
  `473939629f466740e1d0cb9273b4b8c4`); input final `tvinput.hdmi1` (Xbox); sem flash/MTD/update/reboot.
- **Testes/build:** `npm test` **65/65** (Windows/Node 24); build Windows 1.0.8
  instalador NSIS `126.037.912 B` SHA256 `d51b40a383a2c6d472a150414e6f6d6d65f66cb6b842becb6405543fa57ca5a3`, portátil `163.642.903 B`
  SHA256 `20a23cc6556add6d7d361848ace15298fdcc655b62864d5f678c34e9544eaaaf`; `miragem-roku.zip` `3.178.090 B` md5
  `473939629f466740e1d0cb9273b4b8c4` SHA256 `3ef7d21b00238859f890f92fabc2232108bcaaa5c62a1b5c9d6dec31040520c9`; `win-unpacked` 384.717.258 B,
  `app.asar` 9.594.703 B SHA256 `6a4d8eb96299adc64d2667ea4f8b67e765bfaa085bdb8d354b117d7afc8a56b2`; artefatos em
  `release-v1.0.8/`. Relatório `brightscript-re/STORE-SLOT-BUG3.md`.
- **Observação:** slots ocultos seguros (`m.hidden=1`, ex. `696778`) são o alvo
  recomendado; instalar em screensaver/tema ativo (ex. `5534`) não é suportado
  porque o Roku restaura o original. Runtime-config para kernel novo segue
  experimental/sem hardware; Semp S42R só offline.

## v1.0.7 — 2026-12-22

### Persistência/reaplicação de apps pós-reboot/root (app Roku 1.2.5 + Studio 1.0.7)
- **Causa real do “Doom some e o relógio volta”:** não era timer/restore
  periódico; a sessão anterior tinha terminado com **reboot/ciclo de energia**
  (boot ~07:10 UTC; root/manager subiram de novo às 17:03 ao abrir o app
  Miragem 1.2.4). Como retag/overlays/NDK são de sessão (RAM/tmpfs), `5534`
  voltou ao relógio original. O problema real: o `after_root.sh` da 1.2.4
  (legacy H536X) **não reaplicava** os apps do `registry.json`/`.meta`; o app
  1.2.4 no manager não pedia reaplicação; `apps.sh status/install` confundiam
  o ID `5534` original (relógio) com o Doom instalado (`status` dizia
  `live:true`; `install` pulava retag só porque o ID homônimo existia); `remove`
  não tratava “app não aplicado na sessão”.
- **Correção:**
  - `tools/apps.sh`: `app_is_applied` valida o attr vivo (título SSO/`has_ui`/
    `usingBytecodeURL`) para distinguir app instalado do slot original
    homônimo; `install`/`status` (`live` real)/`remove` usam a checagem; remove
    sem app aplicado não mexe no attr; novo `reapply` idempotente dos `.meta`
    habilitados (`miragem` primeiro, converge meta antigo `*mir`); otimização
    do chroot do `SdkLauncher`/fast-path do watcher NDK.
  - `tools/roku_after_root.sh` + `tools/legacy_h536x/roku_after_root.sh`:
    persistem `/nvram/miragem/apps.sh` e executam `apps.sh reapply` após
    superroot/manager/SSH; `tools/miragemd.c`/`miragemd.arm` (md5
    `59fc3c2c…`) expõem `POST /api/apps/reapply`.
  - App Roku **1.2.5** (`build_version=5`): ao abrir no manager com root
    online chama `/api/apps/reapply` uma vez por execução (tag `reapply`);
    mantém Loja filtrada (`Automático`/slots ocultos seguros) + **Abrir app**.
  - Studio **1.0.7** / Android `versionCode 8`/`1.0.7`; testes e docs;
    `miragem-roku.zip` **3.177.376 B**, md5
    `ceb893453c6663132de32ed839c6e84b`, SHA256 `ee9b70a2…`.
- **Validado na TV H536X:** estado pós-boot/root sem app aplicado →
  `POST /api/apps/reapply` = `reapplied:1/failed:0`; `/query/apps` `5534 Doom`;
  HomeScreenVisibleTileOrder/attr/zip view Doom; `live:true`; `launch/5534`
  sobe `doom_ndk`. Reapply repetido → `already=true`, sem duplicar. Abrir app
  `dev` **1.2.5**/Home/trocar input/relançar mantém Doom em `5534` (`reapply
  doom slot=5534 ok already=true`). `remove` live restaura `Relógio analógico`
  em memória/attr JSON e remove `5534`; reinstalar restaura Doom/live. App
  1.2.5 instalado via portal (`Install Success`, 3.177.376 B, md5 acima).
- **Estado final TV:** Doom installed/live em `5534`; `+SBT` original; `dev`
  1.2.5; root/superroot ativos (`F/L/M=0`); manager/apps.sh atualizados;
  input `tvinput.hdmi1` (Xbox); sem travar.
- **Testes/build:** **65/65** Windows/Node 24; build Windows 1.0.7 NSIS
  `126.036.522 B` SHA256 `7d7f0023…` e portátil `163.642.274 B` SHA256
  `e1f61af0…`, `app.asar` 9.593.989 B SHA256 `6cc140e9…` (versão 1.0.7/app
  1.2.5/ZIP `ceb89345…`). Relatório `STORE-SLOT-BUG2.md`.
- **Observação:** retag/overlays/NDK continuam de sessão por design; após
  reboot/queda de root os slots voltam aos originais até reativar root/abrir o
  Miragem 1.2.5 (que agora reaplica automaticamente; `/api/apps/reapply` leva
  ~5 s na H536X, chamado em background). Runtime-config para kernels novos
  segue experimental/sem hardware; sem flash/MTD/update.

## v1.0.6 — 2026-12-22

### Correção do bug de instalação em slots da Loja/Home (app Roku 1.2.4 + backend)
- **Causa raiz (backend `tools/apps.sh`/`miragemd`, não no `MiragemScene.brs`):**
  o `install` retagava o slot para um ID novo `<slot>mir` (ex.: `767936mir`,
  `696778mir`), invisível para Home/ECP/`/query/apps` — o tile original sumia e
  o app instalado não aparecia; o `remove` restaurava o ID. Além disso, o
  `SdkLauncher` roda em chroot com bind próprio de `/nvram`, fora dos overlays
  de `/nvram/plugins`/`system.conf.db`; `id_order_ok` comparava IDs
  numericamente no `awk` (`'55545' > '5534'`), fazendo o relógio cair no
  fallback de mesmo ID (por isso só o relógio funcionava); `remove` não
  restaurava `description` longa, attr JSON `/tmp/ipc/plugins/*.attr` nem
  symlinks zip/`.unloaded`; buffers de `/api/apps*` no `miragemd` eram pequenos.
- **Correção:** retag com o **mesmo ID do slot**; `id_order_ok` lexicográfico;
  overlays espelhados no chroot do `SdkLauncher`; `title`/`description` em SSO
  ≤15 B preservando buffers; attr JSON sincronizado/restaurado; symlinks
  originais restaurados; auto-heal de buffers legados; limpeza dos mounts;
  `miragemd.c`/`miragemd.arm` com buffers de 32/64 KiB. Loja restrita a
  `Automático` + slots ocultos seguros, com linha **Abrir app** e textos PT/EN.
- **Validado na TV H536X:** instalar/remover Doom em `+SBT (767936)` restaura
  `+SBT`/description original; oculto `696778` instala/lança tile na Home;
  `5534` (relógio) instala/lança/remove OK (`avisos=0`), persistindo após
  launch/Home/input; **Doom ficou instalado/live em 5534** (estado que o dono
  deixou), `+SBT`/tema `696778` originais, root/superroot ativos.
- **Testes:** **65/65** Windows/Node 24 (novo `store-slot-regression.test.mjs`);
  build Studio **1.0.6** Windows NSIS `126.035.224 B` SHA256 `c1bc9e52…` e
  portátil `163.640.665 B` SHA256 `0a7584a2…`; Android `versionCode 7`/`1.0.6`.
- **App Roku 1.2.4:** `miragem-roku.zip` **3.175.926 B**, md5
  `860c3406780c6b6f1fcdb1bb7c1e48a4`; instalado via portal na TV e validado
  com root ativo (manager/loja carregam os 5 apps, `dev 1.2.4`, sem crash;
  input restaurado para `tvinput.hdmi1`; `/nvram/incoming/dev.zip` = ZIP novo,
  root/superroot ativos `F/L/M=0`; Doom live no relógio 5534).
- Docs atualizados (`apps/miragem-roku/README.md`, `docs/MIRAGEM-ROKU-APP.md`,
  `docs/STUDIO.md`, `docs/BOOTSTRAP.md`, `docs/NDK-APPS.md`, `docs/NDK-SEM-DEV.md`,
  `docs/MULTI-PLUGIN-POC.md`, `studio/README.md`); relatório
  `brightscript-re/STORE-SLOT-BUG.md`.

## v1.0.5 — 2026-12-21

### Correção do freeze H536X + H536X legacy + runtime-config para kernels novos
- **Causa raiz do freeze na 1.0.4/1.2.1–1.2.2:** o watcher capturou
  `/tmp/appx/after.log` na porta 2222 (`brightscript-re/STUDIO-1.0.5.md`): o
  root/`gx_bind_soft` funcionava (`esc uid=0`), mas o **`srpatch` recompilado**
  parava no meio da dança GhostLock de `grsec_lock` (`[ghost] ... requeue=-1
  e=35` sem `chain trigger=0`/`ghost rc`), e ~4 s depois a TV congelava/caía
  (watchdog). Também contribuíam: `tcfg_matches_defaults` não reconhecer o
  `target.env` H536X (19 flags vs 25), `sroot_tool` usar ordem de `apply`
  diferente da validada e `gx_bind_soft` separar as leituras de
  `rq_curr`/`rq_idle` (corrida extra).
- **Correção:** para o alvo H536X validado, o app Roku **1.2.3**
  (`manifest build_version=3`) usa os **binários/script legacy 1.2.0** embutidos
  em `bin/legacy_h536x/` (`gx_bind_soft` produção 1.2.0 md5
  `99f5bbc5174afe917fd04425ad389003`, `srpatch` validado md5 `68fb42c4…`,
  `sroot_tool` md5 `8fe1ddc5…`, `after_root.sh` 1.2.0 com
  `--no-prim --allow-lock`). Os binários **runtime-config** (`target.env` +
  `target_config.h`; `--no-prim` restaurado, default H536X corrigido, leitura
  única `rq_curr+rq_idle`) continuam para alvos novos/testadores.
- **Validado na TV H536X (boot frio sem root → app 1.2.3 → ParseJSON UAF):**
  sem freeze; 2222 abriu ~18,8 s e 8090 ~21,7 s após Select; `after.log`:
  `srpatch grsec_lock` → `chain trigger=0 e=0` → `OK`, `sroot_tool DONE
  uid=0 bad=0`; `root:true`, superroot `F=0 L=0 M=0`, manager 8090, SSH 22,
  2222/2320 abertos, `Home`/relaunch sem travar; `/nvram/incoming/dev.zip` =
  ZIP novo (3.172.534 B, md5 `536bdfe819ec38f2334d8fda66ea48f8`).
- **App Roku 1.2.3:** `miragem-roku.zip` **3.172.534 B** md5
  `536bdfe819ec38f2334d8fda66ea48f8`, 58 arquivos, inclui `legacy_h536x` e o
  caminho runtime-config/`autoApplyRoot`.
- **Miragem Studio 1.0.5:** refinamentos de payload/runtime-config + app 1.2.3;
  **62/62 testes** Windows/Node 24; build Windows NSIS `126.031.591 B` SHA256
  `fe86c022…` e portátil `163.637.611 B` SHA256 `040ef28a…`; Android 1.0.5
  (`versionCode 6`); release v1.0.5 com `miragem-roku.zip`, Studio Windows e
  APK Android.
- **Limitações:** o caminho **runtime-config para kernels novos continua não
  validado em hardware** (primeiro teste pode causar panic/reboot; aviso na
  UI/docs); H536X validado usa legacy; SquashFS/bzip2/lzo/lz4 do autoport
  continuam com limites; root/superroot de sessão.

## v1.0.4 — 2026-12-21

### Payload GhostLock runtime-config + testadores (Studio 1.0.4 / app Roku 1.2.1)
- **C runtime-config:** novo `exploit/parsejson/target_config.h`; `gx_bind_local.c`
  (`gx_bind_soft`), `srpatch_soft.c` (`srpatch`) e `sroot_tool.c` leem offsets,
  `grsec_block`/`grsec_lock`, flags e `apply` de `target.env` em `/tmp/appx`,
  com fallback H536X e **bloqueio de config incompleta/inválida/TODO**; parser
  validado em host (aceita H536X, rejeita inválido/TODO). Binários ARM
  recompilados (`apps/miragem-roku/bin`).
- **App Roku 1.2.1** (`miragem-roku.zip` **2.536.890 B**, md5
  **`f57d7389d30ec3e8bde63eae78fd9f77`**): `MiragemScene.brs` com
  `autoApplyRoot`, aceita `bin/kernels.json` dinâmico + `bin/target.env`/
  `bin/target.json`; fluxo ParseJSON UAF/GhostLock automático no lançamento.
- **Studio 1.0.4 (`core/payload.js` + UI wizard/Manager):**
  - valida o alvo derivado (sem `TODO`, coerência de faixas/grsec);
  - **Gera payload e tenta root**: monta `miragem-roku.zip` **em memória** com
    `kernels.json`/`target.env`/`target.json`/`config.json autoApplyRoot=true`,
    instala via portal Digest (senha obrigatória), lança o app, acompanha
    root/superroot/manager/SSH; se falhar/timeout salva `test-result.json` e
    abre issue de teste no GitHub (labels `teste-de-tv,kernel-port`, redigida);
  - **aviso de risco** (offset errado em kernel novo pode causar panic/reboot,
    só na própria TV, sem flash/MTD/update/reboot); nunca executa com offsets
    incompletos;
  - i18n **1243 chaves** PT-BR/EN/ES; guia [`docs/TESTERS.md`](docs/TESTERS.md);
  - **62/62 testes** no Windows/Node 24 (inclui payload/runtime-config/
    test-result + paridade H536X/Semp); build Windows 1.0.4 (NSIS
    `125.401.174 B` SHA256 `4a4266a9…`; portátil `163.005.599 B` SHA256
    `c97e13f4…`); Android `versionName 1.0.4`/`versionCode 5`.
- **Limitação principal:** payload compilado/validado estaticamente e parser
  testado em host, **sem execução em TV/emulador ARM** nesta entrega; a TV
  H536X de referência ficou intocada. Primeiro teste em kernel novo ainda tem
  risco de panic — daí o guia de testadores/relatório/issue.
- Site/README/docs atualizados para **v1.0.4**; assets da release com
  `miragem-roku.zip` 1.2.1, Studio Windows 1.0.4 e APK Android.

## v1.0.3 — 2026-12-21

### Miragem Studio 1.0.3 — porte JS completo do `fallback_kernel.py`
- **`studio/www/core/kernel_engine.js`** (mesmo codebase PC/Electron + Android/WebView, sem Python): kallsyms embutido base-relative, ELF32, uImage com CRC header+dados, AImage, gzip/LZMA/XZ, zImage, TAR/manifest, AES-128-CBC IV zero/PKCS7 para `update.roku`; disassembly **Thumb-2 com Capstone 5 WASM** (`www/vendor/capstone.js` + `www/resources/capstone.wasm`, CSP `wasm-unsafe-eval`) + leitura de `ctl_table`/literais.
- **Paridade com o Python:** H536X 15.0.4.5537 (kernel real) — **18 offsets + superroot** (`grsec_block 0x8091e518`, `grsec_lock 0x8091e574`, 25 flags) idênticos, `todos=[]`, `known_compare exact_match=true`; **Semp S42R** (`update.roku.tcl.roku`, 499.906.672 B; AES→TAR em ~38 s no Windows) — manifest/checks e main/rescue com offsets/superroot/flags idênticos (main 25 flags; rescue 26 com `harden_ptrace 0x4`).
- **Scan MTD inteligente** via uid 501 (`READCHUNK` só cabeçalhos + seção `kind=0x18`, sem dump completo; fallback streaming CRC), `inspectUpdateRoku`/`inspectTarUpdate`/`inspectLocalFile`, `makeTargetEntry`, `compareWithKnown`, `writePortOutputs`; autoport/UI geram `kernels.generated.json`/`port-report.json`/`update_roku_analysis.json` no schema do Python, sem `TODO` nos campos que o Python deriva.
- **UI/i18n/docs:** autoport mostra `superrootDerived`/`derivedAll`/`staticReady`, evidências e status **“Port pronto estático; validar na TV/gerar payload”**; PT-BR/EN/ES com **1213 chaves**; `studio/README.md`, `docs/STUDIO.md`.
- **Testes:** **57/57** no Windows/Node 24 (inclui paridade real H536X/Semp com fixtures locais; nova suíte `kernel-engine.test.mjs`).
- **Builds 1.0.3:** Windows NSIS `125.373.466 B` SHA256 `5bf9feb5…`; portátil `162.972.410 B` SHA256 `89bc01c9…`; Android 1.0.3 (`versionCode 4`); CI desktop/Android e artefatos v1.0.3.
- **Limitações honestas:** GhostLock/`gx_bind_soft` não é compilado nem executado pelo Studio; validação em hardware continua obrigatória; SquashFS no núcleo é best-effort (PC externo); uImage bzip2/lzo/lz4 sem decoder JS; APK via Actions; sem flash/MTD write/update.

### Site / docs / release
- Landing/gerador/instalador, `README.md`, `docs/*.md` e README do Studio em **v1.0.3** (port JS/Capstone, paridade, 57/57); assets da release v1.0.3 com `miragem-roku.zip` (app 1.2.0), Studio Windows 1.0.3 e APK Android.

## v1.0.2 — 2026-12-21

### Miragem Studio 1.0.2
- **Visual Miragem:** tema claro/aconchegante do Miragem (creme/rosa-lilás/azul
  acinzentado, `#372a40`, `#4b3a55`, `#2f7d5b`, `#a3505f`, cartões claros) no
  lugar do dark/roxo; `theme-color` atualizado.
- **Logo oficial:** wordmark `miragem` em minúsculas nos headers (sem “M”
  maiúsculo/recorte); ícones/splashes Windows e Android gerados do logo oficial
  (`assets/logo.png`, Parisienne).
- **Assistente guiado de primeira vez** (6 passos): boas-vindas + idioma →
  como ativar dev mode/portal (sequência do controle; senha `rokudev` sem
  padrão) → conectar por IP/scan + senha (vazia/obrigatória, só localStorage) →
  instalar/atualizar o app Miragem via portal Digest → verificar suporte
  (suportada: “abra o app Miragem na TV e pressione o botão para aplicar o
  root”, poll até manager/root; kernel não validado: texto positivo explicando
  que o Miragem funciona e que o Studio pode coletar via uid 501 e preparar o
  port) → concluir no **Manager** do Studio.
- **Retorno:** se não é primeira vez, pede **IP + senha** e vai direto ao
  Manager; no Manager há botão **Refazer passo a passo** (reabre o wizard).
- **Atualizações:** detecta app Miragem ausente/desatualizado vs
  `miragem-roku.zip` 1.2.0 e oferece/executa **Atualizar app Miragem** pelo
  portal; verifica GitHub Releases e mostra aviso/link/asset quando há versão
  nova do Studio (não auto-substitui o binário).
- **Autoport guiado com retry seguro:** aguarda/conecta ao `u501sh` 2223, coleta
  kernel/MTD read-only (Firmware/Boot/Kernel/Rescue), analisa
  ELF/uImage/gzip/xz, gera `kernels.generated.json`/`port-report.json` e só
  relança o app se o alvo for conhecido/validado/payload compatível; nunca roda
  GhostLock com offsets derivados não validados. Struct/BTF/DWARF e bloco grsec
  ainda ficam `TODO` quando não deriváveis; interface exporta/abre issue/PR.
- **i18n:** ~1200 chaves em PT-BR/EN/ES (paridade/placeholders); **50/50
  testes** no Windows/Node 24 via runner cross-platform
  `studio/scripts/run-tests.mjs` (não executa `scripts/test-tv.mjs` no CI).
- **Builds:** Windows 1.0.2 validado (NSIS `124.646.812 B` SHA256
  `bf96f61e…`; portátil `161.883.047 B` SHA256 `26ac707b…`); Android
  `versionName 1.0.2`/`versionCode 3`; Linux/Windows/macOS no workflow
  `studio-desktop.yml` — **macOS unsigned** (`identity: null`,
  `hardenedRuntime/gatekeeperAssess/notarize: false`, `CSC_IDENTITY_AUTO_DISCOVERY=false`;
  liberar no Gatekeeper).
- **CI:** `studio-android.yml` usa SDK pré-instalado do runner (corrige
  `sdkmanager tools`); `studio-desktop.yml` roda o runner de testes explícito,
  gera AppImage Linux, NSIS/portable Windows e DMG/ZIP macOS unsigned, com
  artifacts `miragem-studio-desktop-*`.

### Site / docs / release
- Landing/gerador/instalador e `docs/*.md` atualizados para **v1.0.2**
  (assistente, tema/logo, atualizações, autoport, builds unsigned, 50/50);
  `README.md` reformulado com downloads/novidades.
- Assets da release **v1.0.2**: `miragem-roku.zip` (app Roku 1.2.0, 2.514.963 B,
  md5 `00b380036951806a7f562541c56752c1`), `Miragem-Studio-1.0.2-win-x64.exe`,
  `Miragem-Studio-1.0.2-win-x64-portable.zip`, e APK/Linux/macOS gerados pelos
  workflows.
- Limites mantidos: root/superroot/SSH de sessão; GhostLock/offsets ainda por
  kernel (Semp S42R offline, não validada em TV); update do Studio abre
  download (não troca binário em execução); sem flash/MTD/U-Boot/update.

## v1.0.1 — 2026-12-21

### Corrigido / alterado

- **Segurança (Miragem Studio):** removida a senha real do portal dev que
  estava hardcoded em código, defaults, locales, testes, `scripts/test-tv.mjs`
  e docs. O campo inicia **vazio e obrigatório**, fica só no `localStorage` do
  usuário; `probePortal`/`installZipViaPortal` recusam senha vazia;
  `test-tv.mjs` exige `--password`/`ROKU_PORTAL_PASS` (sem senha, só pulo do
  portal em modo read-only). Testes do Studio atualizados para senha fictícia:
  **43/43** (Windows/Node 24) e build Windows refeito sem a string.
- **App Roku `Miragem 1.2.0` (`miragem-roku.zip`, 2.514.963 B, md5
  `00b380036951806a7f562541c56752c1`):**
  - **Tweaks removido** do menu/telas/handlers/textos (`nav` agora Início,
    Sistema, Controle, Loja, Ajustes).
  - **Loja de apps de verdade** como no Ginga: catálogo `apps` do GitHub
    (`https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`),
    sem IP local/default `192.168.18.150:8800`; resolve `packages/*.zip` do
    repo, detalhes/avisos/versão, seleção de slot livre (Automático/oculto),
    instalação/remoção real via manager (`/api/store/repos`, `/api/store`,
    `/api/store/package/<id>`, `/api/apps`, `/api/apps/slots`,
    `/api/apps/install/<id>`, `/api/apps/remove/<id>`) com
    `MiragemTask` `AsyncGetToFile`/`AsyncPostFromFile` (binário cru);
  - **Auto idioma** via `roDeviceInfo.GetCurrentLocale()`: locale `pt*` → PT;
    qualquer outra (EN/ES/…) → EN; override manual AUTO/PT/EN em Ajustes;
  - **Logo/identidade corrigidos** (`images/*`, splashs, ícones, fundos,
    `make_assets.py` com Parisienne/paleta Miragem) proporcionais;
  - validado na TV: Instalar/remover app real (Miragem NDK, 2.293.189 B +
    restore do slot `291714mir → 291714`), 5 apps do GitHub na loja, idioma
    auto `pt_BR→pt`, `dev.zip` atualizado (md5 acima).
- **Site** (`site/landing.html`, `site/template.html`, `site/index.html`,
  `app/installer.html`, `docs/SITE.md`) atualizado para **v1.0.1** em PT/EN/ES,
  com os dois métodos, Studio, autoport uid501, Semp offline e links de
  download da release (`miragem-roku.zip`, instalador/portátil Studio 1.0.1);
  checks (`build_site --check`, `build.mjs`, `check_site`) ok.
- **Docs** (`docs/*.md`, `docs/QUICKSTART.md` etc.) alinhados à 1.0.1 (dois
  métodos, Studio, loja GitHub, auto idioma, autoport uid 501, senha sem
  padrão).
- **Miragem Studio 1.0.1**: rebuild Windows (NSIS + ZIP portátil) com o
  `miragem-roku.zip` 1.2.0 e a logo nova embutidos; assets anexados à release
  `v1.0.1`: `miragem-roku.zip`, instalador/portátil Studio 1.0.1 e **APK
  Android** (`Miragem-Studio-1.0.1-android-debug.apk`, gerado no
  `studio-android.yml`; builds Linux/macOS via `studio-desktop.yml`).

### Limitações mantidas
- GhostLock/offsets de kernel seguem específicos por build; Semp S42R segue
  derivado offline e **não validado em TV** (`os`/`KASLR`/modelo `TODO`).
- Root/superroot/SSH são de sessão; sem flash/MTD/U-Boot/update; firmware e
  dumps fora do repo.

## v1.0.0 — 2026-12-21

**Marco 1.0:** o Miragem deixa de depender só do Ginga/Brasil e ganha app
portátil (PC + celular) e autoport de kernel. Root + superroot seguem de sessão
(sem flash/MTD/U-Boot/update); offsets de kernel continuam por build (agora com
automação via shell uid 501).

### Adicionado

- **Miragem Studio (`studio/`)**: app portátil com **mesmo codebase** para PC
  (Electron) e celular (Capacitor/Android, APK via GitHub Actions) — descoberta
  da TV na LAN/ECP, instalação do app Miragem por `POST /plugin_install`
  (Digest/multipart), guia/fluxo Ginga preservado, status/manager 8090,
  coleta/dump **somente leitura** via `u501sh` (2223), análise de kernel/dump e
  geração de `kernels.json`/patch, envio para GitHub (issue/PR via API, com
  dry-run e redação de token/IP/serial/MAC; nunca firmware/dumps) e **i18n
  PT-BR / EN / ES** (seletor persistido + detecção de idioma). Validado com
  **42/42 testes Node** (Windows/Node 24) e build PC Windows (Electron 45.8.2:
  `Miragem Studio.exe`, instalador NSIS e ZIP portátil; APK Android via
  Actions). Detalhes em `studio/README.md`, `docs/STUDIO.md` e
  `brightscript-re/STUDIO-APP-CONT.md`.
- **Kernel só com uid 501 + autoport (`tools/fallback_kernel.py`)**:
  - confirmado na TV H536X que uid 501 lê `/dev/mtdblock_*` (grupo `app`);
    o kernel fica em `Firmware` dentro do container AImage `imgARMcCprod`
    (seção `kind=0x18`, uImage gzip em `0x4598100`); `--scan-mtd Firmware`
    leu **4,36 MB em ~7,2 s** via `READCHUNK` read-only, sem root, e extraiu o
    kernel Linux 4.9.118;
  - solver automático (kallsyms embutido, uImage/CRC, ELF, gzip/xz/lzma,
    AImage/TAR/squashfs, disassembly Capstone Thumb-2 + `ctl_table`) deriva os
    18 offsets + bloco `superroot`/grsec; **H536X/Firmware bate exato** com
    `kernels.json` (`h536x-15.0.4.5537`); Rescue H536X corrigido (kallsyms
    próprio, sem misturar `live_syms`);
  - `--update-roku`/`--kernel`/`--analyze-dump`/`--emit-json` + `tools/test_fallback_kernel.py`;
    relatório e JSONs em `brightscript-re/fallback/{h536x-mtd-u501,semp-s42r-update}/`;
  - **`update.roku.tcl.roku` (Semp S42R)**: AES-128-CBC (IV zero/PKCS7, chave
    pública) → TAR com `MLG.14E38300A` (main, build-info `DDG.14E38300A`) e
    `MLG.14R38300A` (rescue); kernels Linux 4.9.118 de 2026-08-05 extraídos e
    todos os offsets/superroot derivados estaticamente (`role=main`/`rescue`) —
    **não validado em TV**; `os` semântico/modelo S42R/`kimage` ficam `TODO` e
    ~401 MB finais do TAR (`SFYR`) são opacos. Ver `docs/KERNELS.md` §2.1 e
    `brightscript-re/KERNEL-AUTOPORT-CONT.md`.
- **ParseJSON UAF portátil (sem Ginga)** no app `apps/miragem-roku`:
  descoberta **dinâmica em runtime** (F4/split-UAF → `roString`/`roByteArray`/
  base ELF `libBrightScript` → GOT `strtod` → libc `system` via ELF32/
  `DT_GNU_HASH`), `brightscript_targets.json` opcional/fallback; app unificado
  instalador+manager, mantendo os **dois métodos** (Ginga + ParseJSON UAF) e o
  fluxo Ginga 100% preservado; fallback seguro uid 501 (`u501sh` 2223) para
  kernel desconhecido. Evidências/TV: `brightscript-re/MIRAGEM-PORT-CONT.md`.

### Mantido / limites

- Sem flash/MTD/U-Boot/update de firmware; root/superroot/SSH/manager de
  sessão; `/nvram/incoming` real e válido; dados/apps preservados.
- GhostLock/GOT do kernel seguem específicos por kernel; Semp S42R é port
  estático ainda sem validação em hardware; métodos exigem dev mode/sideload
  (ParseJSON) ou Ginga+PC (Ginga).

## v0.6.0 — 2026-12-20

### Descoberta dinâmica/portabilidade (atualização 2026-12-21)

- **Descoberta completa em runtime integrada ao app** (`MiragemScene.brs`,
  funções `dyn*`): `discovery_class.json` (p11b sem último `"a":""`, lote de
  64 buffers/retry) -> `classHigh3`; `discovery_split.json` (N=1024, bigkey
  único, pós-parse 64 buffers `R` + pré-hold/drain, reader fake `roString`
  reutilizável) -> `roString`/`roByteArray`/base ELF do `libBrightScript`;
  `discovery_fake_lib.json`/`discovery_fake_libc.json` (fake `roByteArray`
  full-overwrite com classe descoberta, janela dinâmica sem byte zero) ->
  ELF32/ARM (`PT_DYNAMIC`, rel.plt/rel, dynsym/dynstr) -> GOT `strtod` ->
  base libc + `DT_GNU_HASH` -> `system` -> `SetEntry` na GOT + `Val(cmd)` +
  restauração. Reader split é limpo antes do próximo parse; teardown/Home sem
  crash. `brightscript_targets.json` virou **opcional/fallback**.
- **Evidências TV:** boot frio final sem root -> descoberta dinâmica ->
  uid501 -> GhostLock -> root/superroot/manager/SSH (`dyn ok ... libBrightScript=
  0x43e40000 ... GOT strtod=0x43ea462c ... libc=... system=...`,
  `after_root DONE`, `manager status ok=true root=true`); teste com
  `targets.json` e `bin/targets.json` vazios -> `bsTargets=0`,
  `target=runtime-dynamic`, fallback uid501/2223; Home/exit com
  `EXIT_USER_NAV`. ZIP final 2.327.219 B md5
  `33134b57eccff8ce827346e0a5f3d49b` (53 arquivos).
- **Limitações:** premissas estruturais do parser/classes/fake e glibc,
  JSON rejeita `\u0000` (campos do fake precisam de 4 bytes não-zero), janela
  de ~16 MB por fake, lookup `GNU_HASH` (sem SysV hash), split-UAF mitigado/
  testado nesta TV mas não garantia formal entre builds; GhostLock/kernel
  continuam específicos de `kernels.json` com fallback uid501. Detalhes em
  `brightscript-re/MIRAGEM-PORT-CONT.md` §8. (Histórico das primitivas
  anteriores: §7.)

### Adicionado

- **Porte do exploit ParseJSON UAF para o Miragem** (`exploit/parsejson/`):
  app Roku BrightScript unificado `apps/miragem-roku` (instalador + manager)
  que detecta root, oferece os métodos **ParseJSON UAF** (sem Ginga; RCE
  uid501 → GhostLock local `gx_bind_soft` → `rootagent_clean` destacado →
  `srpatch`+`sroot_tool` superroot → `miragemd` 8090 + Dropbear SSH 22 +
  `bindsh` 2222) e **Ginga** (guia/polling do fluxo existente preservado).
- `brightscript_targets.json` (layout libBrightScript/libc por build do OS),
  validação de alvo em runtime (`roDeviceInfo`/kernel/build/arch com logs no
  8085) e **falha segura**: kernel/build desconhecido não roda GhostLock;
  sobe `u501sh` (uid501, porta 2223) para coleta.
- `tools/fallback_kernel.py` + `u501sh`: coleta via uid501 (`/proc/version`,
  `/etc/build-info`, `/proc/kallsyms`, `/proc/mtd`, libs), teste de acesso a
  `/proc/kcore`/`/dev/mtd*`/`/boot`, dump MTD **somente leitura**
  (`READCHUNK`), análise `--kernel`/`--update-roku` e `kernels.draft.json`.
- `tools/build_parsejson_app.py` + `tools/roku_after_root.sh` e binários
  soft-float empacotados no ZIP dev (inclui SSH/manager/loja); docs
  atualizadas (`apps/miragem-roku/README.md`, `docs/INSTALL.md`,
  `docs/PORTING.md`, `docs/KERNELS.md`, `docs/MIRAGEM-ROKU-APP.md`,
  `docs/SUPERROOT.md`, relatório `brightscript-re/MIRAGEM-PORT-CONT.md`).

### Mantido (compatibilidade)

- Fluxo **Ginga** 100% preservado: `exploit/gx_bind.c`, `exploit/gx.c`,
  `tools/auto_root.py`, `tools/start_servers.sh`, `tools/install_manager.sh`,
  `app/installer.html` e `kernels.json` sem alteração de comportamento.
- Sem flash/MTD/U-Boot/update de firmware; root/superroot/SSH/manager de
  sessão; `/nvram/incoming` real e válido; `brightscript-dump` intocado.

## v0.5.0 — 2026-12-19

### Adicionado

- **SSH/SCP/SFTP na TV**: Dropbear 2026.95 estático (musl ARMv7) na porta **22**
  com autenticação por **chave pública** (opcional, sem prompt para as
  ferramentas) e **senha root** (senha default **`miragem`**, hash SHA-512
  `$6$` em `/nvram/miragem/ssh/shadow` via patch próprio do Dropbear — sem
  alterar `/etc/passwd`/`/etc/shadow` da Roku), host key Ed25519 gerada e
  persistida na TV, e servidores mínimos de **SFTP v3** (`scp` moderno/`sftp`)
  e **SCP legado** (`scp -O`). Binários, fontes, patch de build, licença e
  script reproduzível em `tools/ssh/`; detalhes em `docs/SSH.md`.
- **Troca de senha prática**: `tools/ssh_setup.sh --password 'nova'` (ou
  `ROKU_SSH_PASSWORD=...`), que persiste o novo hash em
  `/nvram/miragem/ssh/shadow` sem sobrescrever senha custom em reinstalações, e
  comando na TV `sh /nvram/miragem/ssh/start.sh --set-password 'nova'`
  (helper `cryptpw.arm`). Sem reiniciar o Dropbear para aplicar.
- Persistência em `/nvram/miragem/ssh` (binários/chaves/`start.sh`), restauração
  em `/tmp/miragem/ssh` e início automático via `tools/ssh_setup.sh` chamado
  por `install_manager.sh`, `miragem_bootstrap.sh` e `start_servers.sh`.
- `tools/tvtransport.py`: camada comum SSH/SCP com fallback automático para o
  protocolo legado 2222/2323. `tvcmd.py`, `tvput.py`, `tvget.py`, `tvsh`,
  `apps.sh`, `screen*.sh`, `zipapp.sh`, `miragem_cli.py` e o pacote USB passam a
  usá-la; uploads são atômicos (temporário + `mv`) e preservam modo do arquivo.
- `neofetch` POSIX (BusyBox ash, `tools/ssh/neofetch.sh`) no HOME do SSH
  (`/tmp/miragem/ssh/home/neofetch` / `neofetch.sh`) e no PATH da sessão
  (`bin/neofetch`), restaurado de `/nvram/miragem/ssh/neofetch` pelo `start.sh`.

### Mantido (compatibilidade)

- O exploit continua subindo `bindsh 2222` e o agente `ra6 2323` como fallback
  (e o `auto_root.py`/gerenciador seguem usando a 2222 legada; ver
  `docs/SSH.md` § Limitações). Nada de flash/MTD/U-Boot/reboot.
- Correções no fluxo de instalação: `install_manager.sh` não deixa o
  `miragemd` parado em loop de `set -e` e substitui executáveis em uso de forma
  atômica.

## v0.4.5 — 2026-11-20

### Corrigido

- **auto_root**: `port_up(port, host)` agora aceita o IP da TV. A v0.4.3
  chamava `port_up(2222, tv_ip)` mas a função ainda tinha só um argumento,
  gerando `TypeError` no watcher e impedindo a instalação automática de
  `target.env`/helpers após o root.
- Sem esse bug, o pós-root do instalador instala o gerenciador completo e o
  gate do superroot funciona de primeira.

## v0.4.4 — 2026-11-19

### Corrigido

- **Sem depender de `kernels.json` na TV/PC**: o instalador leva o catálogo
  embutido (`__TARGETS__`) e, depois do root, envia o alvo escolhido para
  `POST /api/superroot/target/<id>/<build>/<kernel>/<lock>/<0|1>`. O
  `miragemd` grava o `target.env` na hora, então o gate do superroot funciona
  mesmo se o `install_manager.sh`/`kernels.json` não estiverem disponíveis.
- O servidor continua validando o **build/kernel reais** da TV antes de
  aplicar; alvo errado continua bloqueado.
- Instalador/USB atualizados com o push do alvo após o root.

## v0.4.3 — 2026-11-19

### Corrigido

- **Pós-root confiável**: o `auto_root.py` agora checa a **2222 da TV**
  (`tv_ip:2222`, não `127.0.0.1`) e tem um watcher independente do agente que
  roda o `install_manager.sh` assim que o root sobe. Isso instala
  `target.env`/`kernels.json` e os helpers; antes o gerenciador abria sem
  `target.env` e dizia “kernel sem superroot”.
- O gate do superroot passa a funcionar já no primeiro install; o DLNA também
  (helpers presentes).

## v0.4.2 — 2026-11-19

### Corrigido

- **Gerador USB**: agora pede o **IP do PC** e grava
  `window.MIRAGEM_PC="..."` dentro do instalador do pacote antes de zipar.
  O campo é obrigatório (IPv4) junto com o MANIFEST.
- **Instalador**: usa o IP gravado, **esconde o campo** e mostra o aviso
  “IP já configurado no gerador”. Resolve o caso da TV sem teclado/entrada de
  texto no Ginga. Pacotes gerados antes desta versão continuam pedindo IP;
  gere de novo no site/gerador.
- Teste `test_installer.mjs` cobre IP gravado, campo escondido e aviso.

## v0.4.1 — 2026-11-19

### Adicionado

- **Gate de superroot por alvo**: `install_manager.sh` gera
  `/tmp/miragem/target.env` + `/tmp/miragem/kernels.json`; `GET /api/targets`
  serve o catálogo, `GET /api/superroot` expõe `target`, `supported`,
  `build_ok`, `kernel_ok`, `match` e `lock_addr`. O apply recusa kernel sem
  superroot, build/kernel fora do alvo, lock diferente do alvo e confere
  `chroot_findtask=0` no fim. A UI desabilita/avisa.
- **Instalação automática pós-root**: `auto_root.py` roda
  `install_manager.sh` quando a 2222 sobe — o instalador USB passa a deixar
  `miragemd` + helpers + UI + `fbserve` + `target.env` prontos, corrigindo o
  DLNA que falhava por helpers ausentes. O servidor 47193 passa a servir o
  `miragemd` atual.
- UI do pendrive atualizada: instalador **85.993 B** e gerenciador **76.003 B**
  (linha Tela no PC + gate do superroot).

### Notas

- DLNA segue por sessão (`usbonly=0` + bind) e é reaplicado pelo gerenciador.
- Tema completo continua bloqueado no 15.0.4 desvinculado (ver v0.4.0).

## v0.4.0 — 2026-11-17

### Adicionado

- **Tela no PC com controle**: `tvscreen.py --control` mapeia o teclado para
  ECP (setas, Enter, Backspace, Esc=Home, volume, play/stop, canais). A janela
  usa Tk; `--ecp URL` permite o relay `:8092` quando a rede bloqueia o 8060.
- **Modo 16 bpp**: `fbserve -16` / `SCREEN_BPP=16` converte BGRX→RGB565 na TV;
  os tiles caem pela metade (2 B/pixel). O viewer decodifica via PIL (`BGR;16`)
  com fallback puro Python; `--shot` continua PNG.
- **Gerenciador**: linha **Tela no PC** em *Ajustes → Sessão (runtime)* com
  status (porta/bpp) e botões Iniciar/Parar (`GET /api/screen`,
  `POST /api/screen/start|stop`); `install_manager.sh` instala o `fbserve` em
  `/tmp/miragem/fbserve`.
- `docs/SCREEN.md`: tabela de teclas, modo 16 bpp, uso pelo gerenciador,
  exemplos e troubleshooting.

### Notas

- **Temas**: a investigação no 15.0.4.5537 mostrou que o `SGThemeManager`
  limpa `SGThemeUrl`/`SGThemeName`/`SGThemeVersion` no boot e a UI de TV
  desvinculada não expõe papéis de parede/packs; o override em
  `/nvram/BrandTheme` não foi honrado (removido no boot). Tema completo segue
  dependente de conta/loja ou de um MITM do catálogo.
- Ativação em um clique (superroot + ZIP + DLNA) segue como próximo update.

## v0.3.0 — 2026-11-16

### Adicionado

- **Tela no PC (mirror)**: `tools/fbserve.c`/`fbserve.arm` lê a UI (`/dev/fb1`)
  por `mmap`, respeita o double buffer (`yoffset`) e envia só os tiles 64×64
  alterados por TCP 2331 (protocolo `FBS2`, sem áudio). `tools/tvscreen.py`
  mostra no PC (ffplay ou Tk) e salva PNG (`--shot`); `tools/screen.sh` faz
  push/start/stop/shot. Limite: só a UI (fb1); vídeo (`fb0`) não aparece
  (`docs/SCREEN.md`).
- **App custom (ZIP)** por sessão: `tools/zipapp.sh` (`push`, `apply`,
  `status`, `restore`), helpers na TV (`zipapp_apply.sh`, `mqfd`, `ecp`) e
  `tools/zipapp_sample/`. Preserva o manifest/token do slot, monta o ZIP via
  ZipMountServer, invalida `mod_cache/<id>.*`, mata só o `SdkLauncher` do app
  e lança por ECP (relay `tools/ecp_relay.py` na 8092 quando o loopback dá 403).
- **DLNA no USB Media Player (2213)** por sessão: bind do manifest
  (`usbonly=0`) + cold start seletivo, `tools/rmp_dlna.sh` e endpoints no
  gerenciador (`/api/dlna`, `/api/dlna/apply|restore`).
- **Superroot no gerenciador**: botão em *Ajustes → Superroot → Sessão
  (runtime)* (`POST /api/superroot/apply/...`), `srpatch` persistido em
  `/nvram/miragem` e restaurado por `install_manager.sh`; suporte a
  `grsec_lock`/sysctl e a `lock_optional`/endereço do `kernels.json`.
- Gerenciador: endpoints `/api/zipapp` e `/api/zipapp/apply|restore/<slot>`;
  UI PT/EN/ES para ZIP, DLNA e superroot; verificação de `grsec_lock` por
  sysctl (evita falso negativo).
- Docs: `docs/SCREEN.md`, `docs/SUPERROOT.md`, `docs/RMP-DLNA.md`; README com
  status, estrutura e uso das ferramentas; `api/manager.js` publica
  `fbserve.arm`, `screen.sh`, `tvscreen.py` e os helpers.

### Corrigido

- Ordem do restore do superroot (gate antes de caps/lock).
- Superroot respeita `lock_optional` e o endereço do alvo no catálogo.
- `install_manager.sh` reinstala `miragemd`/UI a cada root e evita binário
  antigo servido pelo instalador (porta 47193).

## v0.2.0 — 2026-11-15

### Adicionado

- **Superroot** (`srpatch`): desliga as travas do grsecurity por boot
  (`chroot_findtask`, `grsec_lock`), com bloco `grsec` no `kernels.json`,
  documentação de portabilidade e `docs/PORTING.md`.
- Gerenciador: tela de superroot, botão de aplicar e persistência do
  `srpatch` em `/nvram/miragem`.

### Corrigido

- Ajustes de logo/banner e navegação do site/gerador.

## v0.1.0 — 2026-11-15

### Adicionado

- Publicação inicial: instalador USB (Ginga) + gerador de pacote no navegador,
  landing PT/EN/ES, rotas `/installer`, `/manager`, `/gerador`,
  `/kernels.json` e API de payload/catálogo no Vercel.
- Gerenciador local (`miragemd`, porta 8090) com status, `tvsh` on/off,
  plugins e modo desenvolvedor; shell root em TCP 2222 (`tools/tvsh`).
- Toolchain ARM, scripts de servidores no PC e documentação de instalação,
  portabilidade, kernels e aspectos legais.
