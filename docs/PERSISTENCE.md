# Root persistente pós-boot (V2) — Miragem 1.1.1 / Studio 1.1.1 / app 1.2.10

> **Disponível na Miragem v1.1.1, app Roku 1.2.10 e Studio 1.1.1.** Recurso
> **opcional** com **detecção por capacidade** (não por modelo fixo).
> Validados em reboot real na TV **H536X / Philco PTV24G5YR2CP, kernel 4.9.118**:
> **Roku OS 15.0.4 build 5537** (`G1G.04E05537A`, `MODE=validated`/legacy
> 1.2.0) e **15.3.4 build 2402** (`DDG.34E02402A`, GhostLock v2,
> `MODE=experimental` runtime-config com `target.env`/`target.json` e os 5
> campos v2). No **Roku Express 4K 3940X2/3940BR2, OS 16.0.4 build 853,
> kernel 4.9.185-grsec**, root+superroot persistentes foram validados em 3
> reboots reais com worker dedicado do port (GhostLock v2 `stamp_mode=classic`
> sem `/proc/CMA_threshold`); o bundle padrão foi revisado na mesma linha
> (`stamp_mode` explícito, fallback clássico em `gx_bind_soft`/`srpatch` e
> `after_root` só declara sucesso com `findtask=0`+`lock=0`). Outras TV/builds onde o mecanismo exista entram como
> **experimental/derivado** (`experimental`), somente com
> `target.env`/`target.json` derivados e validados (sem `TODO`), com aviso de
> risco e confirmação explícita; se não houver payload coerente o estado é
> **`needs_port`** e o botão não ativa.
>
> Por padrão root/superroot/manager/SSH continuam **de sessão** e se perdem no
> reboot; com o hook ativo eles são restaurados automaticamente no boot. O
> firewall/hosts do Miragem Privacy continua de sessão, mas o **Privacy agora
> é um ELF nativo integrado** (`tools/privacy/`, app 1.2.11): o boot lê
> `/nvram/miragem/autostart.conf` (allowlist), valida e executa
> `/tmp/miragem/miragem-privacy apply` após root+superroot (`apply`, sem
> `restore`); ver [`PRIVACY.md`](PRIVACY.md).
>
> **Split GhostLock v1/v2 e alvo default:** o `target.env` tem
> `ghostlock_version` explícito. **v1 legacy** = `ghostlock_version=1`, somente
> H536X 15.0.4.5537 (`MODE=validated`, binários legacy 1.2.0, sem os 5 campos
> v2); **v2** = `ghostlock_version=2`, somente alvos não-legacy como H536X
> 15.3.4.2402 (`MODE=experimental` runtime-config, exige os 5 campos
> `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`). O default/
> latest do ZIP (`bin/target.env`/`bin/target.json`) é 15.3.4 v2, mas o app
> grava/instala o env do **alvo selecionado** (15.0.4 sempre recebe v1) e o ZIP
> traz `data/targets/<id>.env|json` de cada alvo; PC/TV escolhem pelo
> kernel/build real e **recusam** mistura (v2 no 15.0.4, v1 fora do 15.0.4,
> v2 sem os 5 campos, ou env de outra build). Alvos v2 trazem `stamp_mode`
> (`v2`/CMA no H536X 15.3.4.2402; `classic` no 3940X2 16.0.4.853); ausente em
> env v2 antigo assume `v2`. Na H536X 15.3.4.2402 o gate
> continua conservador: `state=experimental` (confirmar risco), embora o reboot
> real já tenha sido validado nessa build. O `target.env` também carrega
> `model_ids`/`model_numbers`/`model_names`/`hw_models` e os validadores
> (`payload.js`, `persistence.js`, `root_persist.sh`/`root_persist_tv.sh`) exigem
> o par H536X (`model_numbers=H536X` + `model_names=PTV24G5YR2CP`, sem `H000X`
> genérico/`G000X`/`E450AC58R`); o app só gera/instala o env depois de confirmar
> o modelo específico.

## 1. Como o mecanismo é detectado (capacidade, não modelo)

A checagem é **somente leitura** e procura o mecanismo real na TV:

- init script que lê `/nvram/SharedObjectNumPages` e chama `shared_object_alloc`
  (por padrão `/etc/init.d/S20nvram_sharedobject`, ou `grep` em
  `/etc/init.d/*` por `SharedObjectNumPages` + `shared_object_alloc`);
- caminho do arquivo de hook lido pelo init script (extraído do script, ex.:
  `/nvram/SharedObjectNumPages`; fallback seguro para o caminho padrão);
- `/nvram` montado em `yaffs` **rw**;
- `/bin/busybox` com `setsid`, `su`/`su app` disponíveis e (informativo)
  `/tmp/app_perf/start_app`.

O diagnóstico combina isso com o alvo do dispositivo (kernel `uname -r`,
`/etc/build-info`) e o payload disponível (`bin/target.env`, `bin/target.json`,
`kernels.json`/`targets.json`, ou o alvo derivado pelo autoport do Studio):

| Estado | Significado | Pode ativar? |
|---|---|---|
| `validated` | Mecanismo presente + alvo validado **H536X 15.0.4.5537** (`4.9.118`/`04E05537A`); bundle usa legacy 1.2.0 validado | Sim (confirmação normal) |
| `experimental` | Mecanismo presente + `target.env`/`target.json` derivados, coerentes com kernel/build reais, sem `TODO`/campos inválidos; inclui a H536X 15.3.4.2402 (GhostLock v2, validada em reboot real como runtime-config) | Só com confirmação explícita de risco (freeze/bootloop; limite 3 tentativas) |
| `needs_port` | Mecanismo presente, mas sem payload/offsets válidos para este kernel/build | Não — derive o port no Studio/autoport (`docs/PORTING.md`) |
| `unsupported` | Mecanismo ausente nesta TV/build (ou alvo sem semântica de hook) | Não |

O app Roku 1.2.10 (Ajustes) e o Studio 1.1.1 (wizard passo 6 e card do Manager)
mostram esse diagnóstico, o estado real (`hook`, `ENABLED`, `attempts`,
`MANIFEST.md5`, `mode`, `target_id`) e só oferecem ativar quando o estado é
`validated` ou `experimental`.

> **Honestidade técnica:** o hook (`S20nvram_sharedobject` +
> `SharedObjectNumPages`) pode existir em outras builds Roku OS 15.0.4, mas o
> **payload GhostLock/offsets/superroot** é específico de kernel/build. Só o
> arquivo existir não garante root: em outra build é preciso derivar
> `target.env`/`target.json` (runtime-config) e validar o alvo; o boot
> **aborta sem GhostLock** se o `target.env` não casar exatamente com kernel e
> build reais, se houver `TODO` ou se as faixas/relações de grsec estiverem
> inválidas.

## 2. Bundle V2 portátil (31 arquivos)

O bundle fica em `/nvram/miragem/rootpersist/` e é montado **na TV** pelo app
1.2.10 (`pkg:/bin` + `pkg:/data` ou `/nvram/incoming/dev.zip`) ou pelo PC
(`tools/root_persist.sh`, que lê o app `miragem-roku.zip`); os dois caminhos
geram o mesmo conjunto de **31 arquivos** em `appx/` (inclui
`miragem-privacy`) + `boot.sh`,
`restore_hook.sh`, `MANIFEST.md5`, `SOURCE.txt` e `MODE`:

- `MODE=validated` (alvo H536X 15.0.4.5537 validado, GhostLock v1): usa
  exatamente o caminho **legacy H536X 1.2.0**
  (`bin/legacy_h536x/{gx_bind_soft,srpatch,sroot_tool}` + `after_root_orig.sh`
  legacy com `privacy_boot_autostart`/ELF) e o `target.env` v1 do 15.0.4
  (`ghostlock_version=1`, sem campos v2) de
  `data/targets/h536x-15.0.4.5537.env`/`.json`, com os MD5 críticos validados
  (`gx_bind_soft 99f5bbc5...`, `srpatch 68fb42c4...`,
  `sroot_tool 8fe1ddc5...`, `rootagent_clean 4b7efae4...`,
  `after_root_orig.sh` com o hash novo do hook Privacy ELF). O default v2 do
  ZIP nunca é usado no 15.0.4.
- `MODE=experimental` (alvo derivado; **H536X 15.3.4.2402 validado assim em
  reboot real**): usa os binários **genéricos runtime-config** de `bin/`
  (`gx_bind_soft`, `srpatch`, `sroot_tool`, `rootagent_clean`, `after_root.sh`
  runtime-config) + `target.env` **v2 explícito** (`ghostlock_version=2` e os 5
  campos `ghost_buf`, `init_task`, `init_fs`, `init_nsproxy`, `panic_on_oops`),
  `target.json` do mesmo id, `kernels.json`, `targets.json`; `after_root.sh`
  vira `after_root_orig.sh` e é copiado de volta para `after_root.sh` (executado
  direto pelo rootagent, sem wrapper). O `target.env` é validado de forma rígida
  (mesmas regras de `validateDerivedTarget` do Studio: `ghostlock_version=2`
  obrigatório, os 5 campos v2, offsets hex32, faixas, `arch` ARM,
  `supported=1`, `superroot.apply/flags`, sem `TODO`/`_todos`,
  `grsec_lock == grsec_block + flag.grsec_lock`); `target.json` precisa ser do
  mesmo id; qualquer divergência com o kernel/build reais **rejeita o bundle**.
- Em ambos os modos o `after_root.sh` (original legacy/runtime, também
  preservado como `after_root_orig.sh`) roda direto pelo `rootagent_clean`; o
  `restore_hook.sh` e o watcher ficam por conta do worker uid=501. `boot.sh` é
  o mesmo V2 com detecção dinâmica do init script/hook e validação por modo.

## 3. Como funciona no boot

```
S20nvram_sharedobject (rcS, uid=501)
  → lê /nvram/SharedObjectNumPages (hook)
  → /bin/sh /nvram/miragem/rootpersist/boot.sh
  → boot.sh: detecta mecanismo/hook, valida MODE + target.env contra kernel/build
  → destaca o worker (setsid) e RETORNA o rcS na hora (não bloqueia o boot)
  → worker: espera settle (uptime >= 45 s + /tmp/app_perf/start_app)
  → copia o bundle para /tmp/appx (chmod 700) e restaura o hook (retry se travar)
  → fecha fds 0..127 como o app e roda gx_bind_soft esc (validated: legacy; experimental: runtime-config)
  → GhostLock → rootagent_clean → after_root.sh ORIGINAL direto (sem wrapper)
  → srpatch/sroot_tool → manager 8090, SSH 22/2222
  → apps.sh reapply (apps do registro)
  → Privacy ELF: privacy_boot_autostart após root+superroot confirmados:
      stage /nvram/miragem/bin/miragem-privacy (root:root 0755 + md5)
      normaliza owner de /nvram/miragem/autostart.conf (yaffs volta app:app)
      valida config allowlist (fail-closed) e binário ELF ARM estático
      copia /tmp/miragem/miragem-privacy (noexec em /nvram) e executa apply
      (ou migração legada se config ausente + privacy.meta/enabled ativos)
  → worker monitora /tmp/appx/install.done, zera attempts (=0), restaura o hook
    e fica como watcher uid=501 recriando o hook a cada 15 s enquanto ENABLED
```

- O `Application` apaga `/nvram/SharedObjectNumPages` ~9 s após o boot
  (`VirtualMemorySettings::Init`); por isso o hook é one-shot. **Não bloqueie o
  rcS**: atrasar o boot em ~20 s estoura o watchdog da TV (a TV reinicia no
  meio do GhostLock e perde o root). O `boot.sh` apenas destaca o worker
  (setsid) e retorna; o worker (uid=501) aguarda o boot/Application assentarem
  (`uptime >= MIRAGEM_RP_SETTLE_UPTIME`, default **45 s**, e
  `/tmp/app_perf/start_app`).
- O worker restaura o hook imediatamente **antes** do `gx_bind_soft`, para que
  um freeze/panic no GhostLock (watchdog) deixe o hook ativo para o próximo
  boot tentar de novo (limitado por `attempts`). O `gx_bind_soft` é chamado
  exatamente como no app (fecha todos os fds 0..127, `setsid`, sem wrapper) e
  o worker fica ~25 s em silêncio durante o GhostLock (a corrida futex/PI é
  sensível a carga/ruído de scheduler).
- O `rootagent_clean` executa o **`after_root.sh` original direto** (o mesmo
  arquivo do app, sem wrapper/shell extra). Antes, o wrapper extra + o
  `srpatch` como 7ª dança GhostLock logo após as 6 do `gx` faziam a TV
  congelar com alta frequência; sem wrapper o `srpatch`/superroot sobe no
  primeiro boot. O worker monitora `install.done` + `STATUS uid=0`, grava
  `attempts=0`, restaura o hook e permanece em background como **watcher
  uid=501** (recria o hook a cada 15 s enquanto `ENABLED` existir; cobre também
  um restart do Application que apague o arquivo).
- `attempts` persiste e limita a **3 tentativas** (anti-bootloop); em sucesso
  volta a 0 pelo worker. Logs persistentes em `last-boot.log`,
  `last-boot-gx.log`, `last-boot-rootagent.log`, `last-boot-after.log`,
  `boot-diag.log` e `last-boot-srpatch-pre.log` (quando houver).
- **Privacy ELF no boot:** `tools/roku_after_root.sh` e
  `tools/legacy_h536x/roku_after_root.sh` chamam `privacy_boot_autostart`
  somente com root+superroot confirmados (`findtask=0`, `lock=0`, flags),
  depois de `apps.sh reapply`. Lê `/nvram/miragem/autostart.conf` (linha exata
  `miragemprivacy:/nvram/miragem/bin/miragem-privacy`, root:root 0644;
  inválido/symlink/modo errado = fail-closed). Como `/nvram` é `noexec` na
  H536X, valida o binário armazenado e copia para `/tmp/miragem/miragem-privacy`
  root:root 0755 antes de executar `apply` com timeout 20 s e log em
  `/tmp/miragem/privacy-boot.log`/`after.log`. Sem config, se
  `privacy.meta`+`privacy/enabled` legados estiverem habilitados, roda em modo
  legado reutilizando o backup; config existente (mesmo desabilitada) vence.
  O auto apply antigo via `privacy.sh` foi removido; falha do Privacy nunca
  derruba root/superroot/manager/SSH/`DONE` e o boot nunca chama `restore`.

## 4. Como usar

### 4.1 Pelo app Roku 1.2.10 / Studio 1.1.1 (na TV)

- **App Roku:** *Ajustes → Root persistente pós-boot (V2)* mostra estado,
  capacidade/alvo e permite **Ativar/Desativar** com confirmação (aviso de SSH
  automático, próximo boot e reversão; sem reboot automático). A ação usa
  `/api/tweaks/run` do `miragemd` (root) com `data/root_persist_tv.sh` do
  próprio app, que faz stage a partir de `pkg:/bin`/`pkg:/data` ou do ZIP
  instalado, valida MANIFEST/MD5 e cria/remove o hook de forma idempotente.
- **Studio:** wizard passo 6 pergunta se quer ativar persistência (com o
  diagnóstico `validated`/`experimental`/`needs_port`/`unsupported`); o
  **Miragem Privacy agora é ELF integrado** e deve ser ativado em
  **Ajustes do app Miragem** (o fluxo antigo de instalar o app `privacy` do
  catálogo é legado/deprecado). O Studio usa o mesmo caminho
  (`POST /api/tweaks/run` com `data/root_persist_tv.sh` extraído do ZIP
  embutido; status preferencial via `GET /api/persistence` do `miragemd` novo
  com fallback para o script; `GET /api/persistence` é somente leitura).

### 4.2 Pelo PC (SSH root na 22)

```sh
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh status
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh stage
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh check
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh enable --confirm-enable
# reinicie a TV manualmente quando quiser (o enable NÃO reinicia)
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh disable
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh purge --confirm-purge
```

- `stage` escolhe o `target.env` coerente com kernel/build reais da TV
  (`data/targets/*.env` ou override runtime validado; nunca usa override de
  outra build), valida versão GhostLock/faixas/grsec e o `target.json` do mesmo
  id, envia o bundle e não ativa o hook. `check` mostra
  `target=<id> mode=validated|experimental kernel=<...>`, `mechanism_present`,
  init/hook detectados, manifest e `boot.sh --check/--selftest` como uid=501.
- `enable --confirm-enable` exige staging válido, grava o hook (faz backup
  `.pre` se já existir), grava `ENABLED` e zera `attempts`. **Não reinicia.**
- `disable` remove o hook somente se for o nosso (ou restaura `.pre`), remove
  `ENABLED`; `purge` apaga o staging só com o hook desativado.

### 4.3 Script TV direto (diagnóstico/automação)

`tools/root_persist_tv.sh status|stage|enable|disable` imprime um único JSON
(`state`, `target_id`, `mode`, `hook`, `persist_state`, `attempts`,
`manifest_ok`, `files`, checks do mecanismo e `privacy`). `enable` em modo
`experimental` exige `MIRAGEM_RP_ALLOW_EXPERIMENTAL=1` (o app/Studio só envia
depois da confirmação); usa overrides `MIRAGEM_RP_*` para testes isolados em
`/tmp` sem tocar no hook real.

## 5. Validação real e limites

- **H536X 15.3.4.2402 (`DDG.34E02402A`, GhostLock v2, runtime-config/experimental, validado em reboot real 2026-12-24):**
  `stage` + `enable --confirm-enable` + reboot controlado (`sync; echo b >
  /proc/sysrq-trigger`): worker uid=501 aguardou settle (~45 s), copiou o
  bundle v2 para `/tmp/appx`, restaurou o hook e rodou `gx_bind_soft esc`
  rc=0; `after_root.sh` original direto → `SUPERROOT before lock=1` →
  `srpatch step grsec_lock --no-prim --allow-lock` (`1 -> 0`) → `sroot_tool`
  (12 flags `apply`, `bad=0`) → manager 8090/SSH 22 → `APPS reapply` limitado
  a 20 s (rc=137; `pluglist` antigo não casa com `Application` desta build e
  era encerrado sem travar o `DONE`) → `PRIVACY auto skip` → `STATUS uid=0
  findtask=0 lock=0` → `DONE`/`install.done` → worker `SUCCESS`,
  `attempts=0`, hook restaurado (com o ELF integrado, reboot real em
  2026-12-24 mostrou `PRIVACY elf rc=0 mode=config` e estado ativo/limitado;
  boot desabilitado mostrou `PRIVACY skip (desabilitado em autostart.conf)`).
  Confirmado `mount(tmpfs)` real em `mnt_ns`
  init (`4026531840`), `/proc/1`, `dmesg`, `chmod`/`mknod`/`chroot`; depois
  `disable` removeu hook/ENABLED e deixou `attempts=0`. Offsets v2 em
  `kernels.json` (derivados por `fallback_kernel.py`, `todos=[]`).
- **Gate do `miragemd` (`/api/persistence`):** o campo `target_validated` continua
  `true` apenas para o H536X 15.0.4.5537 legacy (`4.9.118`/`04E05537A`); na
  H536X 15.3.4.2402 ele retorna `experimental`/`payload_available:true`
  (`can_enable:true`) porque o bundle é runtime-config (confirmação explícita
  de risco), mesmo já validado em reboot real.
- **H536X 15.0.4.5537 (validado em reboot real, V2):** **2 reboots
  controlados consecutivos OK no primeiro boot** (`sync; echo b >
  /proc/sysrq-trigger`, 2026-12-23): worker uid=501 com settle em uptime ~45 s,
  `gx_bind_soft esc` rc=0, `after_root.sh` original direto →
  `SUPERROOT before lock=1` → `SRPATCH step grsec_lock` → `[step] OK:
  grsec_lock = 0` → `SROOT_TOOL` → manager 8090/SSH 22 → `APPS reapply` (Doom +
  Privacy) → `PRIVACY auto apply rc=0` (firewall/LinkDB 11/11) → `STATUS uid=0
  findtask=0 lock=0` → worker `SUCCESS`, `attempts=0`, hook restaurado. No
  segundo reboot houve troca de entrada via ECP (`Home` + `InputHDMI1`) durante
  o boot sem afetar o hook; input final `tvinput.hdmi1` (Xbox).
- **Limite conhecido do GhostLock:** a corrida futex/PI é sensível a
  carga/timing; se um boot congelar, o watchdog reinicia a TV e o hook (restaurado
  antes do `gx`) tenta de novo até `attempts` (3). No H536X, rodar o `srpatch`
  depois das 6 danças do `gx` (wrapper antigo) aumentava muito a taxa de
  freeze; o caminho sem wrapper + settle foi validado 2/2 no primeiro boot.
- **Outras builds/TVs:** **não validadas**. O código suporta detecção de
  mecanismo + bundle experimental runtime-config e a H536X 15.3.4.2402 foi
  validada assim, assim como o 3940X2 16.0.4.853 com worker dedicado e
  `stamp_mode=classic`; **não** prometemos que qualquer Roku 15.x/16.x
  funcione: sem
  `target.env`/offsets derivados o estado é `needs_port` e o hook não é
  ativado. O primeiro teste em kernel novo pode causar panic/freeze (use
  apenas na sua TV).
- **SSH root automático:** com o hook ativo, SSH 22/bindsh 2222 sobem em todo
  boot; rede confiável. Nenhum segredo novo é embutido (a chave/senha
  persistida em `/nvram/miragem/ssh` é a já existente).
- **Rollback:** `disable`/botão Desativar remove/restaura o hook e desliga o
  restaurador; próximo boot volta ao comportamento stock. Sem
  flash/MTD/U-Boot/firmware em nenhum passo.
- **O que não persiste:** firewall/hosts do Miragem Privacy continuam de
  sessão (reaplicados no boot pelo ELF via `autostart.conf`); LinkDB do Privacy
  é persistente no NVRAM real; apps do registro são reaplicados em sessão pelo
  `apps.sh reapply`. Na H536X o owner dos arquivos em `/nvram` volta para
  `app:app` após reboot (yaffs); o `after_root` normaliza apenas owner/gid de
  `autostart.conf` antes da validação e faz staging root:root do binário.
- **Versões/artefatos:** app Roku **1.2.10** (`build_version=10`), Studio
  **1.1.1** (`versionCode 14`/`versionName 1.1.1`) na release **v1.1.1**
  (`miragem-roku.zip` 3.472.635 B md5 `aeb6d1dac24385f7469560eab2583996`;
  Windows exe/portátil e APK debug Android). O `miragemd.arm` ganhou
  `GET /api/persistence` (read-only) e o app 1.2.10 leva
  `data/root_persist_{tv,boot,restore_hook}.sh`; em Ajustes o diagnóstico usa
  `rpTask` dedicada e o reapply de apps ficou manual (`Reaplicar apps do registro`).
