# Kernels suportados

Registro das builds de kernel em que o **GhostLock** tem offsets confirmados.
O arquivo de dados é **`kernels.json`** (raiz do repositório).

O Miragem roda no **Roku OS 15.0.4/15.3.4** por dois caminhos: em **TVs Roku com
Ginga/DTV Play** (fluxo original) e, **sem Ginga**, pelo app Roku **ParseJSON
UAF** (`miragem-roku.zip`, `Miragem 1.2.10`, dev mode/sideload). O registro tem
duas entradas verificadas na TV no **H536X / Philco PTV24G5YR2CP**, kernel
**4.9.118 ARMv7** sem KASLR: **15.0.4.5537** (build `G1G.04E05537A`, caminho
legacy 1.2.0) e **15.3.4.2402** (build `DDG.34E02402A`, GhostLock v2 —
`ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops` — validado em
root, superroot e reboot real com persistência V2 runtime-config/experimental).
Outras builds entram como novas entradas em `kernels.json` (basta portar o
GhostLock — `docs/PORTING.md`, com autoport via uid 501); até lá, o
app/instalador deve recusar o GhostLock em kernel desconhecido (e o app
ParseJSON abre o fallback uid 501 `u501sh` 2223 para coleta/port).

> O root persistente pós-boot V2 (**Miragem v1.1.1 / Studio 1.1.1 — em
> app Roku 1.2.10)** foi validado em reboot real na H536X 15.0.4.5537
> (`4.9.118`/`04E05537A`, `MODE=validated` **GhostLock v1 legacy**) e na
> **H536X 15.3.4.2402** (`4.9.118`/`34E02402A`, `MODE=experimental`
> runtime-config com `target.env` v2); `boot.sh` valida kernel/build/MD5 e
> aborta em alvo diferente. Ver [`PERSISTENCE.md`](PERSISTENCE.md).
>
> **Split explícito GhostLock v1 x v2:** cada alvo de `kernels.json` traz
> `ghostlock_version` (`1` = legacy v1, **somente** H536X 15.0.4.5537;
> `2` = GhostLock v2, **somente** alvos não-legacy como H536X 15.3.4.2402).
> O alvo `default_target` do registro é **`h536x-15.3.4.2402`** (último/latest):
> `bin/target.env`/`bin/target.json` do app e o default do Studio são v2
> 15.3.4, enquanto o app grava/instala `target.env`/`target.json` do **alvo
> selecionado** por OS/build (15.0.4 recebe sempre o v1 legacy, sem os 5 campos
> v2; 15.3.4 recebe o v2 com os 5 campos). `data/targets/<id>.env|json` guarda
> cada alvo para a persistência escolher pelo kernel/build real, e os binários
> `target_config.h`/scripts recusam v2 no 15.0.4 ou v2 sem os 5 campos.
>
> **Checagem de modelo específico (H000X sozinho NÃO basta):** H536X exige o
> par `model_numbers: ["H536X"]` + `model_names: ["PTV24G5YR2CP"]` (comparados
> normalizados, sem substring) contra `roDeviceInfo.GetModelDetails()/
> GetModelDisplayName()` e ECP `/query/device-info` **pelo IP da TV**
> (`model-number`/`model-name`/`friendly-model-name`). `GetModel()` retornou
> `H000X` na H536X, mas vários modelos Roku TV retornam `H000X`; por isso
> `model_ids` do H536X é `["H536X","PTV24G5YR2CP"]` e `H000X` fica só em
> `hw_models` (informativo, nunca aprova sozinho). `modelNumber`/`modelName`
> vazios/ambíguos ou ECP 403/offline = não confirmado => bloqueia alvo
> estático/legacy/GhostLock. Caso real de incompatibilidade: Element E450AC58R
> com HW `G000X` (e TCL com `H000X` + modelNumber/modelName próprios) no mesmo
> Roku OS 15.0.4 build 5537 **não** pode receber payload/offsets/legacy H536X —
> o app ignora o alvo H536X, avisa “modelo não validado / talvez compatível” e
> segue na descoberta dinâmica ParseJSON + coleta uid501 (`uname -a`/`kernel
> raw`/build), sem GhostLock até modelo específico+kernel+build casarem com um
> alvo validado. `target.env` inclui `model_ids=`/`model_numbers=`/
> `model_names=`/`hw_models=` e os validadores (app/Studio/persistência/TV)
> recusam env sem modelo ou com modelo divergente.

> **EN (short):** `kernels.json` is the supported-kernel registry. Miragem runs
> on Roku OS 15.0.4/15.3.4 via Ginga/DTV Play or, without Ginga, via the
> ParseJSON UAF app (dev mode/sideload); verified entries cover the H536X
> (Roku OS 15.0.4.5537 and 15.3.4.2402, Linux 4.9.118, armv7, no KASLR).
> Other builds only need the GhostLock ported (uid-501 autoport). The
> installer/exploit must select the entry that matches the device's reported
> OS/build (and, when available, the extracted kernel) and **refuse to run
> GhostLock on an unknown kernel**.

## 1. Schema (`schema: 1`)

```json
{
  "schema": 1,
  "updated": "AAAA-MM-DD",
  "default_target": "h536x-15.3.4.2402",
  "targets": [
    {
      "id": "h536x-15.0.4.5537",
      "ghostlock_version": 1,
      "model": "H536X / PTV24G5YR2CP",
      "model_ids": ["H536X", "PTV24G5YR2CP"],
      "model_numbers": ["H536X"],
      "model_names": ["PTV24G5YR2CP"],
      "hw_models": ["H000X"],
      "os": "15.0.4.5537",
      "build": "G1G.04E05537A",
      "kernel": "4.9.118",
      "arch": "armv7",
      "kimage": "no KASLR",
      "verified": ["read", "root", "chroot-escape"],
      "offsets": { "...": "0x..." }
    }
  ]
}
```

| Campo | Tipo | Uso |
|---|---|---|
| `id` | string | chave estável; use `<modelo>-<os>` em minúsculas (ex.: `h536x-15.0.4.5537`) |
| `ghostlock_version` | int | **obrigatório no alvo**: `1` = GhostLock v1 legacy (somente `h536x-15.0.4.5537`/4.9.118/`04E05537A`, sem os 5 campos v2) ou `2` = GhostLock v2 (demais alvos, exige os 5 campos v2) |
| `default_target` | string (raiz) | `id` preferido/default/latest (hoje `h536x-15.3.4.2402`); o app/Studio/persistência ainda escolhem pelo OS/build/kernel real da TV |
| `model` | string | modelo comercial / codinome que a TV reporta |
| `model_ids` | array | **obrigatório**: IDs de modelo aceitos (normalizados; H536X = `["H536X","PTV24G5YR2CP"]`; **não** usar `H000X` genérico). OS/build iguais **não** bastam; sem interseção explícita ou modelo vazio/genérico o alvo é recusado. |
| `model_numbers` / `model_names` | array | **obrigatórios no H536X**: par específico `["H536X"]` + `["PTV24G5YR2CP"]` (ECP/roDeviceInfo model-number+model-name; ambos precisam casar; vazio/ambíguo/ECP offline bloqueia). |
| `hw_models` | array | informativo (ex.: `["H000X"]`); **sozinho nunca aprova alvo** (vários modelos retornam H000X). `G000X`/Element proibido em H536X. |
| `os` | string | versão do Roku OS, como em `/etc/BUILD_PLID` ou no update |
| `build` | string | build interno do OS (opcional, mas recomendado) |
| `kernel` | string | `uname -r` / versão do Linux |
| `arch` | string | arquitetura (`armv7`, `aarch64`, ...) |
| `kimage` | string | propriedade do kernel: `no KASLR`, `KASLR`, ... |
| `verified` | array | o que foi testado nessa build: `read`, `root`, `chroot-escape` |
| `offsets` | object | tabela abaixo; valores hex em string para não perder formatação |

### 1.1 `offsets`

Todos os valores são hexadecimais de 32 bits (ARMv7). Endereços absolutos são
do espaço do kernel (`0x80000000`+); os demais são offsets de campo.

| Chave | Símbolo / campo | Onde é usado |
|---|---|---|
| `_stext` | início do kernel | sanidade / base |
| `init_cred` | `init_cred` | escrita `task->cred` / `real_cred` |
| `tcp_wmem_data` | campo `data` do sysctl estático `tcp_wmem` | leitura 4+4 via `/proc/sys/net/ipv4/tcp_wmem` |
| `__per_cpu_offset` | `__per_cpu_offset[0]` | achar a `runqueue` da CPU 0 |
| `runqueues` | `runqueues` (link) | base da `rq` |
| `rq_curr` | `rq->curr` | task atual (alvo da escalada) |
| `rq_idle` | `rq->idle` | `init_task`; de onde sai `init_fs` |
| `task_fs` | `task->fs` | escape do chroot (`task->fs = init_fs`) |
| `task_nsproxy` | `task->nsproxy` | validação de `mnt_ns->root` |
| `task_real_cred` | `task->real_cred` | escalada |
| `task_cred` | `task->cred` | escalada |
| `fs_root` | `fs->root` (path: mnt, dentry) | validação do chroot |
| `mnt_namespace_root` | `mnt_namespace->root` | `current_chrooted()` |
| `rb_erase` | `rb_erase` | alvo do primitivo de escrita |
| `current_chrooted` | `current_chrooted` | lógica do escape |
| `page_offset` | `PAGE_OFFSET` | validação de ponteiros |
| `task_size` | `TASK_SIZE` | validação de ponteiros |
| `thread_size` | `THREAD_SIZE` | validação de stack |
| `ghost_buf` | buffer estático de 20 B (`write_CMA_threshold_proc`) | GhostLock v2: fake `rt_mutex`/lock via `/proc/CMA_threshold` |
| `init_task` | `init_task` | GhostLock v2: `task->fs`/`nsproxy` do init (`rq->idle`) |
| `init_fs` | `init_task.fs` | escape do chroot (`task->fs = init_fs`) + `chrooted` |
| `init_nsproxy` | `init_task.nsproxy` | alinhar `task->nsproxy` ao `mnt_ns` init (mount real) |
| `panic_on_oops` | `panic_on_oops` | GhostLock v2: zerar via stamp para não panicar em oops |

### 1.1.1 Split explícito GhostLock v1 legacy x GhostLock v2

- **GhostLock v1 legacy (`ghostlock_version: 1`)** é o caminho validado na
  **H536X 15.0.4.5537** (`4.9.118`/`04E05537A`): usa os binários/`after_root.sh`
  **legacy 1.2.0** (`bin/legacy_h536x/`/`tools/legacy_h536x/`, md5 preservados)
  com `target.env` v1 explícito (`ghostlock_version=1`, 18 offsets clássicos,
  **sem** `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`). É
  o único alvo aceito como v1; `target_config.h` recusa `ghostlock_version=2`
  ou qualquer campo v2 no 15.0.4.
- **GhostLock v2 (`ghostlock_version: 2`)** é o caminho validado na **H536X
  15.3.4.2402** (`DDG.34E02402A`): exige os cinco campos adicionais
  `ghost_buf`, `init_task`, `init_fs`, `init_nsproxy` e `panic_on_oops`
  (endereços hex32 na faixa do kernel, `ghost_buf` alinhado a 4) além dos 18
  clássicos, e usa os binários genéricos runtime-config. O `target_config.h`,
  os scripts de persistência, o app, o Studio (`payload.js`/`kernel_engine.js`)
  e o `fallback_kernel.py` **recusam** v2 sem `ghostlock_version=2` ou sem
  qualquer um dos 5 campos, e recusam `ghostlock_version=1` fora do 15.0.4.
  Esses campos são necessários para o fake `rt_mutex` via
  `/proc/CMA_threshold`, escritas de credenciais/namespace e `panic_on_oops=0`
  sem panicar a TV. Evidência da H536X 15.3.4.2402: `ghost_buf=0x8088aa2c`,
  `init_task=0x80823400`, `init_fs=0x80831014`, `init_nsproxy=0x8082a948`,
  `panic_on_oops=0x8087d32c` (derivados pelo `fallback_kernel.py`, `todos=[]`,
  e validados em root+superroot+reboot real nessa build).
- **GhostLock v2 com `stamp_mode` explícito (`v2`/CMA x `classic`/16 B):**
  cada alvo v2 declara `stamp_mode` em `kernels.json`/`target.env`: `v2`
  (padrão histórico, H536X 15.3.4.2402, usa `/proc/CMA_threshold` e
  `ghost_buf` real) ou `classic` (Roku OS 16.0.4.853 / 4.9.185-grsec, sem
  `write_CMA_threshold_proc`, usa stamp clássico de 16 B
  `tree_entry.__rb_parent_color = alvo-4`, `rb_right = valor`, `rb_left = 0`,
  mantendo `waiter->task/lock/prio` do frame real do futex). `stamp_mode`
  ausente em target.env v2 antigo assume `v2`; o código NÃO decide pelo
  `access("/proc/CMA_threshold")`. `ghost_buf` continua obrigatório no schema
  como placeholder válido no modo clássico (não é escrito).
  No modo clássico o victim pode cair para CPU1 com <3 CPUs online (CPU2/CPU3
  em hot-unplug no Roku OS 16) ou se `pin(2)` falhar; a main fica na CPU0 e a
  espera do `g_stamped` é spin puro em userspace até o stamp (o victim só
  retorna perto do timeout de ~3 s do `FUTEX_WAIT_REQUEUE_PI`), sem
  `usleep`/polling/`SIGKILL` na janela nem em falha. No modo CMA da H536X o
  timing/ordem validados são preservados (`setup_fakelock` após o stamp,
  espera original com `usleep`, victim em CPU2, sem `pin(0)` global da main).
  `srpatch_soft.c` usa a mesma regra para o superroot (`grsec_lock` via
  GhostLock clássico no 3940X2).
- **Seleção/default:** o app casa kernel/arch/OS/build e grava/instala o
  `target.env`/`target.json` **do alvo escolhido** antes do GhostLock (inclusive
  no 15.0.4 legacy); `bin/target.env`/`bin/target.json` do ZIP e o
  `default_target` priorizam o latest **15.3.4.2402 v2**, e
  `data/targets/<id>.env|json` mantém os dois alvos para a persistência PC/TV
  escolher pelo kernel/build real (nunca mistura v1/v2).

### 1.2 `superroot`

**Obrigatório** para um port/alvo válido junto com os offsets do root (veja o
gate em `docs/SUPERROOT.md` §1.1: o gerenciador devolve `ok:false` /
`mode:"blocked"` se o alvo não tiver `superroot`, se build/kernel não conferir
ou se `grsec_lock` divergir). Descreve como desligar as travas do
**grsecurity** nessa build; os offsets de `flags` são **relativos a
`grsec_block`** (o bloco de flags escrito no boot por `grsecurity_init`).

```json
"superroot": {
  "method": "ghostlock-u32-write",
  "grsec_block": "0x8091e518",
  "grsec_lock": "0x8091e574",
  "apply": ["chroot_caps", "chroot_deny_mount", "chroot_deny_sysctl", "..."],
  "flags": { "chroot_findtask": "0x18", "chroot_deny_mount": "0x20", "...": "..." },
  "left_enabled": ["chroot_deny_fchdir", "chroot_deny_pivot", "tpe", "grsec_lock"],
  "verified": ["mount", "proc", "dmesg", "chmod", "mknod", "chroot", "unix", "shmat"],
  "lock_optional": true,
  "note": "escrever 0 (u32) em grsec_block+offset, uma variavel por corrida"
}
```

| Campo | Uso |
|---|---|
| `method` | como aplicar (`ghostlock-u32-write`) |
| `grsec_block` | base do bloco de flags (`.data`) |
| `grsec_lock` | endereço de `grsec_lock` (fica ligado; bloqueia sysctl) |
| `apply` | lista de flags desligadas pelo `srpatch` |
| `flags` | nome → offset relativo à base |
| `left_enabled` | o que fica ligado de propósito |
| `verified` | o que já foi medido funcionando |
| `lock_optional` | `true` **somente** se a escrita de `grsec_lock=0` via GhostLock + sysctl (modo rápido lock/apply) foi validada na TV; ausente/false usa `apply/races` |

Regras de teste (aprendidas na prática): **uma flag por corrida**, escrever
**0**, validar pelo **sysctl** e pelo efeito (`mount`, `dmesg`, `/proc`) — não
use a leitura pela primitiva, porque ela escreve **duas** palavras
(`*(alvo)=valor` e `*(valor)=alvo-4`) e corrompe o vizinho. Veja
[`SUPERROOT.md`](SUPERROOT.md).

## 1.3 `brightscript_targets.json` (ParseJSON UAF) e descoberta em runtime

Além de `kernels.json` (GhostLock/kernel + superroot), o método **ParseJSON
UAF** tinha uma tabela própria: **`brightscript_targets.json`** (copiada para o
app como `pkg:/targets.json`), que registra por build o layout do
`libBrightScript.so`/libc (`base`, classes `roString`/`roByteArray`, GOT
`strtod`/índices, `fake_buf_base`, md5/build-id, `system_minus_strtod`) e o
grooming N=256. **Atualização 2026-12-21:** a tabela virou **opcional/fallback**.
O app executa primeiro a **descoberta dinâmica em runtime** (sem tabela):
`discovery_class.json` (p11b sem `"a":""` final + lote de 64 `roByteArray`
para ler `classHigh3`), `discovery_split.json` (N=1024 + bigkey único -> fake
`roString` reutilizável), varredura da página de classes (`roString` ->
`roByteArray`), base ELF do `libBrightScript` descendo do ponteiro de nome,
fake `roByteArray` full-overwrite (`discovery_fake_lib.json`/
`discovery_fake_libc.json`), parse ELF32/ARM (`PT_DYNAMIC`, `DT_JMPREL`/`DT_REL`,
`dynsym`/`dynstr`) para achar a GOT de `strtod`, base da libc + `DT_GNU_HASH`
para `system`, `SetEntry` na GOT + `Val(cmd)` + restauração. Na TV H536X
15.0.4.5537 isso foi validado no boot frio (`dyn leak=...`, `dyn ok ...
libc=... system=...`, `after_root DONE`, `manager status ... root=true`) e no
teste com `targets.json={}` (`bsTargets=0`, `target=runtime-dynamic`, fallback
uid501/2223). Se a descoberta falhar e houver entrada de tabela, o app tenta o
payload de tabela; sem alvo/validação bloqueia antes de escrever. Premissas e
limitações (layout do parser/classes/fake, JSON sem NUL, janela ~16 MB,
`GNU_HASH`; kernel/GhostLock ainda por kernel em `kernels.json`) estão em
`brightscript-re/MIRAGEM-PORT-CONT.md` §8 e `docs/PORTING.md` §0.

Depois do shell uid 501, o app confere o **kernel** separadamente contra
`kernels.json`:

- `VERSION` (`/proc/version`) e `UNAME` (`uname -a`): precisa conter
  `kernel` (`4.9.118`) e `arch` (`armv7`);
- `BUILD` (`/etc/build-info`): precisa conter o sufixo depois do ponto do
  `build` do alvo (`G1G.04E05537A` → `04E05537A`); `/etc/BUILD_PLID` (`DD`)
  não é versão de OS e não é usado como tal;
- `os` do alvo (`15.0.4.5537`) contra `roDeviceInfo`/ECP (`15.0.4` +
  build `5537`).

Qualquer divergência loga os valores crus e o motivo no console 8085
(`MIRAGEM: target ... osOk=... buildOk=...`, `MIRAGEM: kernel target ...
kernelOk=...`) e **não** executa o GhostLock: abre o fallback uid 501 (porta
2223) para `tools/fallback_kernel.py` (ver `docs/PORTING.md` §0). Em loopback
o `GET 127.0.0.1:8060/query/device-info` retorna 404 neste firmware; o app
loga o motivo e segue com `roDeviceInfo.GetOSVersion()` (que na TV retorna
`build="5537"`, `major="15"`, `minor="0"`, `revision="4"`).

## 2. Estado atual (honesto)

- **Roku Express 4K 3940X2 / 3940BR2, OS 16.0.4.853 (build `E4H.04E00853A`,
  kernel `4.9.185-grsec`, armv7, sem KASLR, base `0xc0208000`/`_stext=0xc0300000`):**
  validado em read (`0xc0a102b4` → `a=2fe60000 b=2fe6e000`), root e escape de
  chroot (`uid=0`, `task->fs=init_fs`, `task->nsproxy=init_nsproxy`, filho
  escapado) com o `gx_bind_soft` genérico v2; superroot (`grsec_lock=0` via
  GhostLock + 12 flags por sysctl; `mount`/`/proc`/`dmesg`/`chmod` reais) e
  root+superroot persistentes no boot validados com o worker dedicado do port
  em 3 reboots reais seguidos (hook `/nvram/SharedObjectNumPages` → worker →
  `gx_bind_soft esc`; prova em `/nvram/miragem_root_proof.txt`). O kernel
  **não tem `/proc/CMA_threshold`**: o `gx_bind_soft` usa o fallback
  clássico de 16 B descrito em §1.1.1; `ghost_buf=0xc0a1b84c` é placeholder
  (não é escrito). O `fallback_kernel.py` não derivou o kallsyms embutido
  nesta imagem (endereços `0xc0...` fora da faixa `0x80000000` que o parser
  espera), então os offsets foram derivados de `/proc/kallsyms` + disassembly
  e validados na TV. `lock_optional: true` (escrita de `grsec_lock=0` via
  GhostLock clássico + 12 flags por sysctl validada no port). Observação:
  esse kernel tem `futex_wait_requeue_pi` com o `rt_waiter` no mesmo layout de
  stack do H536X (o stamp de 16 B casa); no teste do `esc` genérico original o
  `rootagent_clean` parou em `copy_local_file` (`ETXTBSY`, pois o rootagent do
  boot já rodava de `/tmp/rootx/ra6`). A revisão local adicionou `stamp_mode`
  explícito, fallback clássico também no `srpatch` e, após reteste do
  contribuidor no 3940X2, spin clássico puro em userspace (sem polling/`usleep`
  nem `SIGKILL` em falha), com o caminho CMA/v2 da H536X preservado.
  **Diagnóstico do reteste `srpatch` clássico:** o `srpatch` antigo
  (`115de2efb022a5d09f85c57c137889db`, polling/`usleep` na janela do stamp)
  podia falhar calado no modo clássico (`chain trigger=0 e=0` mas alvo não
  muda), enquanto o `gx_bind_soft` novo (`1068bae3...`) funcionava; o binário
  novo atual é `srpatch 70db2c12f387e0426c36624ae8be3888` /
  `gx_bind_soft 97f24d72e1a3b050cc46ef97ac4c666b` (ZIP `74ea3720...`). Os
  binários agora têm `version`/`--version` e logam no startup
  `rev=2026-12-24-classic-spin+diag1 bin_md5=<md5 do proprio executavel>`
  (além de uid/euid/cpus/classic e falhas de `pin` com fallback de CPU), e o
  timeout clássico do futex usa `timespec` de 32 bits via
  `syscall(__NR_clock_gettime, ...)` (kernel 4.9) em vez do layout time64 da
  glibc; o caminho CMA/v2 da H536X mantém o timeout original. Para retestar,
  confirmar `md5sum` de **todos** os caminhos que possam ser executados
  (`pkg:/bin/srpatch`, `/tmp/appx/srpatch`, `/tmp/miragem/srpatch`,
  `/nvram/miragem/srpatch`) e conferir a linha `[srpatch] rev=... bin_md5=...`
  no `after.log`/stderr antes de rodar `srpatch step ... --no-prim` em boot
  limpo; reteste final do bundle padrão no hardware 3940X2 segue pendente do
  contribuidor.
- **H536X 15.3.4.2402 (build `DDG.34E02402A`):** validado em root,
  superroot, escape de chroot e root persistente V2 runtime-config em reboot
  real (manager 8090/SSH 22/2222, `attempts=0`, hook restaurado/desativado);
  `kernels.json` traz os 23 offsets e o bloco `superroot` derivados pelo
  `fallback_kernel.py`.
- `kernels.json` é a **fonte de verdade** para novas builds; o bloco
  `superroot` (base do grsec + `grsec_lock` + flags + `lock_optional`) é
  **obrigatório** junto com os offsets do root.
- O app Roku 1.2.10 seleciona o alvo por kernel/build e **sempre** grava/instala
  `target.env`/`target.json` do alvo escolhido: na H536X 15.0.4.5537 usa o v1
  legacy (`ghostlock_version=1`, sem campos v2) + binários/`after_root.sh`
  legacy 1.2.0; na H536X 15.3.4.2402 gera o v2 (`ghostlock_version=2` + os 5
  campos) e usa os binários genéricos (`bin/gx_bind_soft`, `bin/srpatch`,
  `bin/sroot_tool`, `bin/after_root.sh`). O default/latest do ZIP é 15.3.4 v2;
  a persistência escolhe `data/targets/<id>.env|json` coerente com o
  kernel/build real (15.0.4 -> `MODE=validated`; 15.3.4 -> `MODE=experimental`).
- `exploit/gx.c` e `exploit/gx_bind.c` ainda compilam os offsets como `#define`
  (`K_INIT_CRED`, `K_TCPWMEM_DATA`, ...). Trocar a tabela exige recompilar o
  RLD; ainda **não** existe um passo de build que leia `kernels.json`
  automaticamente para gerar o binário.
- **App Roku `Miragem 1.2.10` (ParseJSON UAF):** depois do shell uid 501, o app
  confere kernel/build/OS na TV contra `kernels.json` (veja §1.3) e, em
  mismatch, **não roda o GhostLock**; sobe `u501sh` 2223 para o PC coletar/port
  com `tools/fallback_kernel.py`.
- **Instalador Ginga (`app/installer.html`):** a página não lê o kernel da TV.
  Ela pergunta ao host (`GET http://HOST:PORT/status`), que deve responder
  `{"uid500":true,"os":"15.0.4.5537","kernel":"4.9.118","supported":true}`.
  Sem endpoint, o instalador mostra "não foi possível confirmar o kernel" e
  abre a lista de alvos (`/api/targets`/`__TARGETS__`); com `supported:false`,
  bloqueia o GhostLock e pede o port. Esse endpoint no host continua **não
  implementado** (`tools/auto_root.py`/`miragemd` reportando OS/build/kernel);
  a lista de alvos em `/installer` cobre o caso. Contrato em `docs/SITE.md` §5.

## 2.1 Autoport estático (`tools/fallback_kernel.py`)

`tools/fallback_kernel.py` automatiza a coleta e a derivação de um alvo novo
sem root (uid 501) e sem gravar `kernels.json`:

- **Na TV (uid 501, somente leitura):** `--scan-mtd Firmware` lê via
  `READCHUNK /dev/mtdblock_Firmware` apenas os cabeçalhos AImage e a seção
  `kind=0x18` (uImage), valida CRC32 de cabeçalho e dados, descomprime
  (gzip/lzma) e analisa o vmlinux; no H536X 15.0.4.5537 foram 4,36 MB em
  ~7,2 s, com match exato contra `kernels.json`. `--dump-mtd` continua
  disponível para dump completo read-only (com `--chunk-size`/`--max-bytes` e
  progresso) e `--analyze-dump` analisa o dump. Boot/Rescue não são o kernel
  principal (Boot tem falsos `uImage`; Rescue é alternativo).
- **Offline:** `--update-roku` detecta/decripta o container externo
  AES-128-CBC (IV zero, PKCS7, chave pública Unixtract), lê o TAR →
  `manifest` → AImage → uImage (CRC) → vmlinux; `--kernel` aceita
  ELF/vmlinux/uImage/zImage/gzip/lzma/AImage/dump. A análise usa kallsyms
  embutido (fallback `/proc/kallsyms` apenas para o kernel principal/Firmware),
  disassembly Thumb-2 com **Capstone** e `ctl_table` para `tcp_wmem` e grsec.
- **Saídas:** `collect.json`, `kernels.draft.json` (compat), e quando há kernel
  `kernels.generated.json` + `port-report.json` (hashes, evidências e TODOs).
  Requisito opcional: `capstone` no PC; sem ele o script roda, avisa e deixa os
  offsets como `TODO`. O alvo gerado nasce `_draft`/`verified: []` — offsets
  são estáticos e precisam de validação na TV antes do PR. Testes leves das
  peças: `python3 tools/test_fallback_kernel.py` (uImage CRC/header+data,
  AImage/blob, manifest/TAR, roles, AES→TAR se `cryptography` existir).
- **Semp S42R (`update.roku.tcl.roku`):** análise offline derivou main/rescue
  (main `MLG.14E38300A` / build-info `DDG.14E38300A`, 4.9.118, uImage gzip
  `0x4771100`; rescue `MLG.14R38300A`, LZMA `0xd4b100`) e todos os 18 offsets
  + superroot do main e do rescue; **OS semântico/modelo/KASLR ficam TODO, o
  alvo nasce `_draft`/`verified: []`/`lock_optional: false` e não foi validado
  em TV**. Ver `brightscript-re/KERNEL-AUTOPORT-CONT.md` e
  `brightscript-re/fallback/semp-s42r-update/` (sem firmware no repo).

## 2.1.1 Validação na TV (obrigatória antes do PR)

- H536X/Firmware validado: `python3 tools/fallback_kernel.py --host <tv>
  --port 2223 --scan-mtd Firmware --out DIR` (somente leitura via
  `READCHUNK`; 4,36 MB em ~7,2 s; match exato 18 offsets + superroot).
- Dump completo opcional: `--dump-mtd <Nome> --chunk-size <1..8> --max-bytes`
  e análise offline com `--analyze-dump`/`--kernel`.
- `--verified read,root,chroot-escape` e `--superroot-verified
  mount,proc,dmesg,...` documentam o que passou na TV; `--lock-optional` só se
  o modo rápido `apply/lock` foi validado.
- `--emit-json` grava cópia do JSON gerado; o script nunca edita
  `kernels.json` sozinho.

## 3. Regra de seleção (para instalador e exploit)

1. Leia a build reportada pelo aparelho (ex.: `/etc/BUILD_PLID`,
   `/etc/build-info`, versão do OS no ECP). **Não** confie em
   `SoftwareUpdate/CurrVersion` no LinkDB: é só um valor gravado e não muda a
   versão real.
2. Procure em `kernels.json` a entrada cujo `os` (e `build`, quando existir)
   casa com o reportado. `model` sozinho **não** basta: o mesmo modelo pode
   receber builds diferentes.
3. Se o kernel extraído do update estiver disponível, confirme `kernel`,
   `build` e `arch` antes de usar.
4. Sem entrada que case: **não rode o GhostLock**. Mostre
   "kernel não suportado - veja docs/PORTING.md e envie o update.roku para
   portar". Um offset errado escreve em memória arbitrária e pode dar panic
   ou corromper a TV.
5. Uma build nova entra via PR: offsets preenchidos, leitura/escrita testadas,
   modelo/OS informados. Veja `.github/PULL_REQUEST_TEMPLATE.md`.

## 4. Adicionar uma build

O passo a passo (com o prompt para um agente) está em **`docs/PORTING.md`**.
Resumo:

1. Obtenha o `update.roku` da própria TV (https://tvupdate.roku.com/).
2. Extraia o kernel e rode `python3 tools/fallback_kernel.py --update-roku update.roku --out DIR` (ou `--host <tv> --port 2223 --scan-mtd Firmware --out DIR` via uid501 read-only); revise `port-report.json` e `kernels.generated.json` (TODO explícitos não são chutes).
3. Porte o gatilho e valide `read`, `root`, o escape do chroot e o `superroot` na TV.
4. Preencha a entrada em `kernels.json` e abra o PR.

Nada de firmware, `.pkg`/`.jwt`, chaves ou dumps no repositório. O PR leva só a
tabela e o log de teste.
