# Porting do GhostLock para outro kernel

Este documento explica como portar o **GhostLock (CVE-2026-43499)** do Miragem
para outro modelo/build de Roku. Ele foi escrito para ser entregue a um agente
de IA junto com o `update.roku` da **sua** TV: copie o bloco
[PROMPT](#3-prompt-para-o-agente-copie-o-bloco) e preencha os `<...>`.

> **EN (short):** Miragem targets **Roku TVs on OS 15.0.4/15.3.4** via
> **Ginga/DTV Play** or, without Ginga, via the **ParseJSON UAF** app
> (`miragem-roku.zip`, dev mode/sideload); verified reference builds are the
> **H536X / Philco PTV24G5YR2CP** on **15.0.4.5537** (legacy path) and
> **15.3.4.2402** (GhostLock v2 runtime-config path), Linux **4.9.118** ARMv7,
> **no KASLR**. Only the GhostLock kernel offsets are model/build-specific. To
> port to another kernel: get that TV's own `update.roku` (or read
> `Firmware` read-only via uid 501 with `tools/fallback_kernel.py
> --scan-mtd Firmware`), extract the kernel, find the offsets listed in
> `exploit/README.md`, port the trigger in `exploit/gx.c`, validate
> read/write on the device, and open a PR adding a `kernels.json` entry. A
> port is only valid with **both** the root offsets **and** the mandatory
> grsecurity/superroot flag block in `kernels.json`; a different build needs
> different offsets and a wrong write can panic the TV.

## 0. Duas tabelas e a base `0x43e40000` (ParseJSON UAF vs GhostLock)

> **Split GhostLock v1 x v2 (obrigatório):** `kernels.json` marca cada alvo com
> `ghostlock_version`: **`1` = v1 legacy, somente H536X 15.0.4.5537**
> (`4.9.118`/`04E05537A`, binários legacy 1.2.0, `target.env` sem os campos v2);
> **`2` = GhostLock v2, somente alvos não-legacy como H536X 15.3.4.2402**
> (`DDG.34E02402A`, binários genéricos runtime-config, exige os 5 campos
> `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`). O
> `default_target`/default/latest é **`h536x-15.3.4.2402`**; o app Roku grava o
> `target.env`/`target.json` do alvo casado por OS/build (15.0.4 sempre v1;
> 15.3.4 sempre v2) e `target_config.h`/persistência/Studio/autoport recusam
> v2 no 15.0.4, v1 fora do 15.0.4 ou v2 sem os 5 campos. Ao portar um kernel
> novo (não-15.0.4), gere `ghostlock_version: 2` com os 5 campos derivados;
> `_draft`/`TODO` bloqueiam o GhostLock.
>
> **Modelo específico antes de alvo estático:** cada alvo precisa de metadata
> explícita; H536X exige o par `model_numbers=["H536X"]` +
> `model_names=["PTV24G5YR2CP"]` (além de `model_ids` `H536X`/`PTV24G5YR2CP`;
> `hw_models=["H000X"]` é só informativo porque **H000X sozinho não valida** —
> vários modelos Roku TV retornam H000X em `GetModel()`). O app lê
> `roDeviceInfo.GetModelDetails()/GetModelDisplayName()` e ECP
> `/query/device-info` pelo IP da TV; `modelNumber`/`modelName` vazios ou ECP
> 403/offline bloqueiam alvo estático. Só aplica alvo estático/legacy/offsets/
> GhostLock quando OS/build/kernel **e** modelo específico casam. Para outro
> hardware (ex.: Element E450AC58R/HW `G000X`, ou TCL com `H000X` + modelNumber
> próprio, no mesmo OS 15.0.4 build 5537) o app avisa “modelo não validado /
> talvez compatível”, usa a descoberta dinâmica ParseJSON + coleta uid501
> (`uname -a`, `/proc/version`, `/etc/build-info`) e bloqueia GhostLock/offsets
> estáticos até modelo+kernel+build baterem com alvo validado. Para portar outro
> modelo, informe `--model-ids/--model-numbers/--model-names`/inclua os campos
> no alvo; nunca inclua IDs de hardware incompatível.

Portar para outra TV/build envolve **duas superfícies independentes** (visão
didática do achado em [`PARSEJSON-UAF.md`](PARSEJSON-UAF.md)):

1. **GhostLock (kernel)** — `kernels.json`: `init_cred`, `tcp_wmem`,
   `runqueues`, offsets de `task_struct`/`fs_struct`, e o bloco
   `superroot`/grsec. Depende do **kernel** (Linux 4.9.118 neste H536X).
2. **ParseJSON UAF (libBrightScript + libc)** — `brightscript_targets.json`:
   base do `libBrightScript.so`, ponteiros das classes `roString`/`roByteArray`,
   endereço/índice da GOT `strtod`, `fake_buf_base`, e o delta
   `system-strtod` da libc. Depende da **build do Roku OS** (libBrightScript e
   libc mudam entre builds/modelos).

### A base `0x43e40000` pode mudar de TV para TV?

**Sim, os endereços absolutos do exploit podem mudar** — e por isso o app
**descobre classes/base ELF/GOT/libc em runtime** antes de explorar; a tabela
`brightscript_targets.json` virou **opcional/fallback** (2026-12-21). Evidências
desta build (H536X, 15.0.4.5537):

- `libBrightScript.so` é `ET_DYN` **pré-linkado** com `p_vaddr` fixo
  (`0x43e40000`, `p_align 0x10000`, entry `0x43e40000`) e é mapeado sempre no
  mesmo endereço em processos diferentes (`/proc/2356/maps` do Application e
  `/proc/5978/maps` do SdkLauncher: `43e40000-43e95000` + RW em `43ea4000`);
  md5 `d85ec9eaab71ff9f1878833a6aae6370`, build-id
  `19c70998223d2e42ad3106b1591a1df81b7c59b2`. As demais libs Roku também têm
  endereços fixos; o **ASLR** (`randomize_va_space=2`) fica para a libc
  (`/lib/libc.so.6` em `0x6592c000`/`0x6e8fb000` conforme o processo; md5
  `a55707fabe932947752ae595cbaf07e3`, build-id
  `76a9119f752e80ad11a9b12e82b2b32ad0e0d1ad`).
- O layout fixo é do **binário** `libBrightScript.so` da build, não uma
  garantia entre builds: um Roku OS diferente (ou modelo com libs diferentes)
  pode ter outro binário/libBrightScript com outra base de link, outros
  offsets de `.text`/`.rodata`/`.data`, outras classes (`roString`/`roByteArray`)
  e outra GOT (`strtod`) — e outra libc (delta `system-strtod` diferente).
  O mesmo vale para o SdkLauncher carregar a mesma lib extraída do
  `/lib/libBrightScript.so` da TV; no H536X 15.0.4.5537 os endereços usados são:
  `base 0x43e40000`, `roString 0x43eaf0e4`, `roByteArray 0x43eaf440`,
  `scratch 0x43eaffd8`, `fake_buf 0x43e52148`, `GOT strtod 0x43ea462c`
  (`idx_dw=84281`, `idx_byte=337124`), `delta=0x5d78`, grooming N=256.
- **Validação/falha segura**: o app tenta primeiro a descoberta dinâmica
  (seções seguintes) e valida ELF/classes/GOT `strtod`/base libc/símbolo
  `system` antes de qualquer escrita; se a descoberta falhar e houver uma
  entrada compatível em `brightscript_targets.json`, usa o payload de tabela
  como fallback. O kernel só é aceito se `kernel` (`4.9.118`), `arch`
  (`armv7`), sufixo do build (`04E05537A` em `/etc/build-info`) e OS casarem
  com `kernels.json`; mismatch = **não** roda o GhostLock, sobe fallback uid501
  (`2223`). Para outro kernel, porte o GhostLock/`superroot` em
  `kernels.json` + `gx_bind_soft` (o ParseJSON UAF em si não depende mais da
  tabela nesta build). Exemplos de sufixo: `04E05537A` (15.0.4) e `34E02402A`
  (15.3.4).

### Descoberta dinâmica em runtime (2026-12-21)

O app agora **descobre em runtime** (sem depender de `brightscript_targets.json`;
a tabela é opcional/fallback, e `debugForceDiscovery=true` continua forçando o
caminho dinâmico para testes):

1. `discovery_class.json` (p11b sem o último `"a":""`): split-UAF + lote de 64
   `roByteArray` de 9 B sobre o chunk `A`; lê `classHigh3` do `roString`
   (`0x43eaf05a` nesta build, com validação/retry).
2. `discovery_split.json` (drain JSON N=1024 + bigkey único por chamada):
   cria um fake `roString` **reutilizável**; 64 buffers de 16 B capturam o
   remainder `R`, e o `dataPtr` é trocado sem novo `ParseJSON`.
3. Varredura do bucket de 256 B da classe (`classHigh3 << 8`, **sem exigir
   alinhamento 4K**; em 15.0.4 coincide com página 4K) acha `roString`
   (`0x43eaf0e4`) e percorre a lista `+4` até `roByteArray` (`0x43eaf440`);
   o ponteiro de nome leva à base ELF do `libBrightScript.so`
   (`0x43e40000`) descendo páginas.
4. `discovery_fake_lib.json` / `discovery_fake_libc.json` (namespaces de chaves
   frescos, placeholder `FAKEPLACEHOLDER00`): criam fake `roByteArray` com
   classe descoberta, `domain=page+1`, `bufBase` dinâmico (janela <=16 MB, sem
   byte zero), `lastUsed=0x00ffffff`; pré-hold 4096 strings 30 B antes do
   `ParseJSON`.
5. O app lê ELF32/ARM em BRS (`PT_DYNAMIC`, `DT_SYMTAB/STRTAB/JMPREL/REL/
   GNU_HASH`), resolve a GOT de `strtod` pelo nome no `dynstr`, chama
   `Val("1")` para resolver o binding e lê `strtod`; depois cria a janela libc
   em torno de `strtod`, acha o ELF da libc descendo páginas e resolve
   `system` via lookup `DT_GNU_HASH`.
6. `SetEntry` grava `system` na GOT de `strtod`, executa `Val(cmd)` (uid501) e
   restaura a GOT. O reader split é liberado com segurança antes do próximo
   parse (`dynCleanupReader`), evitando crash no Home/teardown.

**Limitações/premissas:** funciona sem tabela nesta build H536X 15.0.4.5537
(testado no boot frio e com `targets.json` vazio em `debugSkipGhostlock`); para
outra build depende do mesmo UAF/split/layout de classe `roString`/`roByteArray`
e de `GNU_HASH` na libc (não há lookup `DT_HASH` SysV implementado), de campos
do fake sem byte zero (JSON rejeita `\x00`) e de padding gravável em
`domain=page+1`; `lastUsed=0x00ffffff` limita cada janela a ~16 MB; o kernel
continua específico (`kernels.json`/GhostLock) com fallback uid501. Se a
descoberta validada falhar, o app bloqueia sem escrever (ou usa a tabela se
presente). Detalhes/evidências: `brightscript-re/MIRAGEM-PORT-CONT.md` §8.

**Relato de campo 16.0.4 build 853 (issue #3) — histórico e validação posterior no Express 4K:** em Roku OS 16.0.4 build 853 (sem entrada na tabela, descoberta
pura), o relato de campo inicial mostra `dynLeak` estável (`classHigh3=0x455D9B`,
bucket `0x455D9B00` **256B-alinhado e não 4K-alinhado**, `roString` em
`0x455D9BD4`) e reader funcionando, porém com leituras curtas/NUL
(**NUL-terminado**: trunca no primeiro `0x00`; header contíguo de 12 B pode
virar 4 B; região ~30% legível), walk
`[+4]=next`/`[+8]=name` terminando em `short_header`/`name_ptr_invalid` e app
kill antes de GOT/kernel write (causa do kill é hipótese). No Express 4K
(`3940BR2`/`3940X2`, `E4H.04E00853A` build 853) o padrão se repetiu:
`leak=0x440B9B5A`, `page=0x440B9B00`, `roString=0x440B9BD4`, walk `steps=2`,
`lastNext=0x440B9B48`, `lastName=0x440A2240`, `short_header(4B<NUL?)`; o app
ficou vivo e nada de kernel foi tocado, e numa segunda tentativa na mesma
sessão o leak virou P-spray `0x5050505A` (rejeitado explicitamente). As
leituras deslocadas `+1/+2` são sufixos exatos de `+0`:
**endereço-relativas confirmadas**. A correção de header abaixo foi **validada
no 3940X2/3940BR2 (16.0.4.853, issue #3)** com descoberta dinâmica, GhostLock
v2 `stamp_mode=classic`, root/escape/superroot e persistência em 3 reboots
(worker dedicado; alvo em `kernels.json`); **outras builds/modelos 16.x seguem
não validados** — **não atualize outras TVs para 16.x para testar**. A main tem a correção que
reconstrói o header de 12 B relendo no endereço seguinte a cada leitura curta
(tratando leitura vazia como `0x00`, sem cruzar a página 4K; se a leitura
original já vier completa é no-op no caminho 15.0.4/15.3.4), restringe
ponteiros à mesma região de 1 MB, valida o nome antes do `next` (aceita
`next=0` com `namep` válido), rejeita o P-spray e registra `hdrRaw12/hdrRec`/
`hdrPage`, layout (`w0/w1/w2`, `prev-4`, `name` em `+8`, big-endian só na
mesma página 4K) e `reader raw0/+1/+4` (`MIRAGEM: dyn diag`), sem escrita.
Isso foi validado no **3940X2/3940BR2 16.0.4.853** pelo PR #4 (descoberta
dinâmica até `u501sh` e cadeia GhostLock/superroot); o caminho `fallback_kernel.py`
continua sem derivar automaticamente o kallsyms `0xc0...` dessa imagem. O
relato original também pedia confirmar `previous` e endianness nos
experimentos passivos; a validação posterior no 3940X2 preserva essa nota
histórica.
Detalhes:
[`PARSEJSON-UAF.md`](PARSEJSON-UAF.md) §5.

### Fallback uid 501 (kernel/build desconhecido), autoport e coleta do kernel

Quando o ParseJSON UAF funciona (build do OS reconhecida) mas o kernel/build
não casa com `kernels.json`, o app **não executa o GhostLock**: sobe
`/tmp/appx/u501sh 2223` (uid=501) e mostra as instruções. O `u501sh` aceita
TCP linha a linha (`PING`, `ID`, `STAT`, `GET`, `HEAD`, `READCHUNK`, `EXEC`,
`PUT`, `QUIT`). Tudo que o port automático faz na TV é **somente leitura**
(`READCHUNK` em `/dev/mtdblock_<Nome>`, `GET/HEAD/EXEC` de leitura); nunca
escreve MTD, não usa `update.roku` da TV e não precisa de root/SSH.

**Kernel só com uid 501 (confirmado no H536X 15.0.4.5537):** o kernel em
execução está na partição **`Firmware`** (`/dev/mtdblock_Firmware`),
container **Roku AImage `imgARMcCprod`**, seção **`kind=0x18` (uImage)** em
`0x4598000` (header uImage em `0x4598100`, gzip em `0x4598140`): uImage
`Linux 4.9.118`, **4.357.398 B comprimidos → 9.986.048 B crus**, SHA-256
`c3ccd36c8703ea44b22b0a847397aee6e4f34fad3fb46a1acbacc08c916caee1`. O
comando `--scan-mtd Firmware` lê apenas 8 cabeçalhos AImage (256 B cada) + a
seção do kernel = **4,36 MB em ~7,2 s** via uid501. `Boot` não contém kernel
direto (os magics `uImage` são falsos; CRC rejeita) e `Rescue` contém um
uImage LZMA alternativo (não é o kernel normal em execução). Para dump
completo read-only de partição use `--dump-mtd NOME` (com `--chunk-size`,
`--max-bytes` e progresso).

Comandos principais do PC (compatível com o fluxo antigo `--host/--port`):

```sh
# coleta + autoport direto da partição Firmware via uid501 (somente leitura)
python3 tools/fallback_kernel.py --host <tv> --port 2223 --scan-mtd Firmware --out DIR

# dump completo read-only (opcional) e análise depois
python3 tools/fallback_kernel.py --host <tv> --port 2223 --dump-mtd Firmware --analyze-dump --out DIR

# offline: update.roku (decripta AES-128-CBC externo, IV zero, PKCS7, TAR -> AImage -> uImage)
python3 tools/fallback_kernel.py --update-roku update.roku --out DIR   --target-id <id> --model '<modelo>' --build <build> --os-version '<os ou TODO>'

# offline: kernel isolado (ELF/vmlinux, uImage, zImage/gzip/lzma, AImage ou dump MTD)
python3 tools/fallback_kernel.py --kernel arquivo --system-map System.map --out DIR

# testes leves das peças (CRC/AImage/manifest/roles; não precisam de firmware):
python3 tools/test_fallback_kernel.py
```

O `fallback_kernel.py --help` lista todas as opções (`--scan-mtd`,
`--dump-mtd`, `--analyze-dump`, `--chunk-size` 1..8 MiB, `--max-bytes`,
`--emit-json`, `--verified`, `--superroot-verified`, `--lock-optional` etc.).
Requisitos do PC: `capstone` para o solver Thumb-2 (sem ele o script avisa e
deixa `TODO`); `cryptography` ou `openssl` para o AES do `update.roku`.
O script salva `collect.json` + `kernels.draft.json` (compatibilidade) e, quando
há kernel analisado, **`kernels.generated.json`** (schema 1, pronto para
revisão/PR) + **`port-report.json`** (hashes, seções AImage/uImage, evidências
do método de cada offset e TODOs). Ele **não grava `kernels.json`** sozinho.
Deriva automaticamente `_stext`, `init_cred`, `tcp_wmem_data`,
`__per_cpu_offset`, `runqueues`, `rb_erase`, `current_chrooted`, offsets de
`rq/task/fs/mnt_namespace`, `thread_size`, `page_offset`, `task_size` e o bloco
`superroot` (`grsec_block`, `grsec_lock`, flags da `ctl_table` em
`proc_dointvec_secure` inclusive `romount_protect`) usando o kallsyms embutido
(ou `/proc/kallsyms` da TV apenas como fallback/validação para o kernel
principal/Firmware), disassembly Thumb-2 com **Capstone** e leitura de
`ctl_table`/literais; onde a derivação não é segura grava `TODO` explícito
(requisito no PC: `capstone` instalado; sem ele o script roda, avisa e deixa
os offsets `TODO`). O resultado é **estático**: um alvo novo continua com
`verified: []`/`_draft` até teste na TV (`read`, `root`, `escape`,
`superroot`) — não há validação de hardware automática.

O que foi medido como uid 501 nesta TV (H536X, 15.0.4.5537):

| Recurso | uid 501 |
|---|---|
| `/proc/version`, `uname -a`, `/etc/build-info`, `/etc/BUILD_PLID` (`DD`), `/proc/cmdline` | ✅ lê (build real em `/etc/build-info`; `/etc/BUILD_PLID` é só `DD`) |
| `/proc/kallsyms` | ✅ lê com endereços completos (`kptr_restrict=0`), ~3,1 MB; tem símbolos de função (`_stext=0x80100000`, `rb_erase=0x802ea430`, `current_chrooted=0x801e86c8`), **sem** símbolos de dados (`init_cred`, `runqueues`, …) |
| `/dev/mtd*`, `/dev/mtdblock*` | ✅ `crw-rw---- root:app` / `brw-rw---- root:app` (gid 501): `HEAD`/`READCHUNK` leem (Firmware/Boot/Rescue/PC; `--scan-mtd Firmware` lê só a seção do kernel); apenas **leitura** — nunca escrever/flash |
| `/proc/mtd`, `/proc/modules`, `/proc/self/maps`, `/lib/libBrightScript.so`, `/lib/libc.so.6` | ✅ lê (libs com mesmos md5 da tabela) |
| `/proc/kcore`, `/boot`, `/proc/config.gz` | ❌ não existem neste chroot/kernel |
| `/proc/iomem` | ⚠️ lê, mas endereços vem zerados |
| `/proc/<pid do app>/maps` a partir do shell | ❌ `Permission denied` no `cat /proc/$PPID/maps` (o `/proc/self/maps` do próprio shell lê) |

**Semp S42R (`update.roku.tcl.roku`) — análise offline, NÃO validada em TV:**
o arquivo de 499.906.672 B é AES-128-CBC/IV zero/PKCS7 com a chave pública do
formato Unixtract (`2A54A530E009A3DC03FBC35E23A2C10D`), decripta para TAR com
`manifest` + `MLG.14E38300A` (main) + `MLG.14R38300A` (rescue), mfr
`miami_tcl_multiple_latam`; os hashes dos membros conferem com o manifest. O
main é AImage com seção uImage gzip em `0x4771000`/payload `0x4771100` →
vmlinux 4.9.118 de 2026-08-05 (raw SHA-256 `f2c43d566bbeb581...`), build-info
`DDG.14E38300A` (`20260805 21:14`); o rescue é uImage LZMA em `0xd4b000`.
`fallback_kernel.py` derivou os offsets do GhostLock e o superroot do main e do
rescue; para a Semp `os` semântico/modelo exato/KASLR ficam `TODO` e **nada
foi testado em hardware** — ver `brightscript-re/KERNEL-AUTOPORT-CONT.md` e
`brightscript-re/fallback/semp-s42r-update/`. Para o kernel completo na
H536X, prefira o `update.roku` da **própria TV** ou o `--scan-mtd Firmware`
acima; recompile o `gx_bind_soft` do port (`exploit/parsejson/gx_bind_local.c`
tem os offsets do H536X; `exploit/gx.c` é a referência do GhostLock) e aponte
a(s) entrada(s) de `brightscript_targets.json`. O `u501sh` fica ativo enquanto
o app do instalador estiver aberto; reiniciar a TV apaga root/shell/manager
(sessão).

## 1. O que é específico da build

O Miragem é feito para TVs Roku no **Roku OS 15.0.4**, por dois caminhos
independentes do kernel: **com Ginga/DTV Play** (entrypoint original, Brasil)
ou **sem Ginga**, pelo app **ParseJSON UAF** (`miragem-roku.zip` no slot `dev`,
dev mode/sideload; `Miragem 1.2.10`). O que é compartilhado entre os aparelhos:

| Parte | Compartilhado? |
|---|---|
| Entrypoint **Ginga/DTV Play** (app em `ginga/installed/<id>/`) | ✅ sim, em TVs com Ginga |
| Entrypoint **ParseJSON UAF** (app Roku `miragem-roku.zip` no slot `dev`) | ✅ sim, em TVs com dev mode/sideload (**não** precisa de Ginga nem dos servidores PC no root) |
| Estágio Chromium 104 (CVE-2023-3079) até **uid 500** | ✅ apenas no fluxo Ginga, em builds 15.0.4 com o mesmo navegador |
| Descoberta dinâmica do ParseJSON UAF (`libBrightScript`/GOT `strtod`/libc `system`) | ✅ em runtime no app Roku; `brightscript_targets.json` é opcional/fallback |
| Agente/gerenciador (`miragemd`, `tvsh`, SSH) | ✅ sim |
| **Offsets do GhostLock** (`init_cred`, `tcp_wmem`, `runqueues`…) e **superroot** | ❌ **por kernel/build** (`kernels.json`) |

O kernel **não** é genérico: os offsets abaixo valem só para o build de
referência (o único verificado até agora):

| Item | Valor |
|---|---|
| Modelo | Roku **H536X** / Philco **PTV24G5YR2CP** |
| Roku OS | **15.0.4.5537** (build `G1G.04E05537A`) |
| Kernel | **Linux 4.9.118** `#2 SMP PREEMPT armv7l` (MStar mt5867) |
| Arquitetura | ARMv7 (32 bits) |
| KASLR | **não** (imagem carregada em endereço fixo) |
| `_stext` | `0x80100000` |
| vmlinux | privado, **não** versionado (o build do update é a fonte) |

**H536X / 15.3.4.2402 (build `DDG.34E02402A`, validado em 2026-12-24):** mesma
família H536X, kernel 4.9.118 ARMv7 sem KASLR, `_stext=0x80100000`; GhostLock
v2 em `kernels.json` com os 5 campos adicionais (`ghost_buf=0x8088aa2c`,
`init_task=0x80823400`, `init_fs=0x80831014`, `init_nsproxy=0x8082a948`,
`panic_on_oops=0x8087d32c`), `grsec_block=0x8081d50c`,
`grsec_lock=0x8081d568`. Foram validados root, escape de chroot, superroot
(`findtask=0`/`lock=0`, `mount(tmpfs)` real) e root persistente V2
runtime-config (`MODE=experimental`) em reboot real. `fallback_kernel.py`
deriva os 23 offsets + superroot do ELF/update exato; **não** reutilize os
offsets da 15.0.4 nesta build.

O GhostLock usa endereços absolutos (`init_cred`, `tcp_wmem`, `runqueues`) e
offsets de `task_struct`/`fs_struct` (`task->cred`, `task->fs`, ...). Mudou o
kernel, mudou o layout: os offsets antigos escrevem em memória arbitrária e
podem dar **panic** ou corromper a TV. A tabela completa está em
`exploit/README.md` e em `kernels.json` (entrada `h536x-15.0.4.5537`).

## 1.1 Portar é **duas** coisas: root e superroot — ambos **obrigatórios**

O mesmo GhostLock serve para o root e para o **superroot** (desligar as travas
do grsecurity: `mount`, `/proc` completo, `dmesg`, `chmod +s`, `mknod`…). Se o
kernel é novo, você precisa dos dois conjuntos de endereços:

| Conjunto | O que é | Onde vai |
|---|---|---|
| **root** | `init_cred`, `tcp_wmem`, `runqueues`, offsets de `task_struct`/`cred`/`fs` | `kernels.json` → `offsets` |
| **superroot** | bloco de flags do grsecurity (`chroot_findtask`, `chroot_deny_mount`, `chroot_caps`, …) | `kernels.json` → `superroot` |

**Um port só é completo e válido com os DOIS conjuntos** (offsets do root **e**
bloco de flags do grsecurity/superroot em `kernels.json`). O superroot é
**obrigatório** para o Miragem (não é extra opcional): o bootstrap multi-app/NDK
depende dele para `mount`/bind, `/proc` completo e as demais operações liberadas.
Sem o bloco do grsec o root funciona, mas o Miragem fica incompleto: o
gerenciador **recusa aplicar e bloqueia** (`ok:false`, `mode:"blocked"`) se o
alvo não tiver bloco `superroot`, se o build/kernel não conferir ou se o endereço
de `grsec_lock` divergir — veja o gate em [`SUPERROOT.md`](SUPERROOT.md) §1.1.

O portador/agente deve **entregar e validar** o bloco `superroot` (base do bloco
grsec + offset de cada flag, com evidência: `ctl_table`, stores de
`grsecurity_init` e xrefs). Um endereço errado pode derrubar a TV (a corrida já
é instável por si) — por isso o guia pede os dois e a validação é passo a passo.
Detalhes e a lista do H536X: [`SUPERROOT.md`](SUPERROOT.md).

**Ativação automática no Miragem:** no startup, o Miragem habilita root e
superroot sozinho — o agente de auto-root (`tools/auto_root.py`) sobe o root
(uid=0, shell 2222) e em seguida chama o gerenciador no modo rápido
(`POST /api/superroot/apply/lock/<grsec_lock>`, com fallback para
`apply/races`) usando o alvo de `kernels.json`; o `srpatch` fica persistido em
`/nvram/miragem/srpatch` (sobrevive ao reboot). O estado é **por boot**: nada
persiste entre reinícios e o superroot é reaplicado a cada start. O bootstrap
multi-app/NDK depende do superroot e, quando o Miragem inicia, reaplica
somente apps já instalados no registro (não instala NDK automaticamente). Os limites de segurança continuam os mesmos: sem flash/MTD/U-Boot, sem
burlar firmware/DRM, sem reboot sem aprovação do dono, permanecendo no 15.0.4
(veja §6).

Como achar o bloco no kernel novo: localize a `ctl_table` do grsecurity
(entradas de `0x24`, nomes `chroot_*`, handler `proc_dointvec_secure`),
confirme com as stores de `grsecurity_init` no boot e com os xrefs
(`gr_handle_chroot_mount`, `chroot_caps`/`GR_CHROOT_CAPS`,
`gr_handle_chroot_sysctl`). Anote base + offset de cada flag.

## 2. Obtenha o kernel da sua TV

1. Peça o update da **sua própria TV** em <https://tvupdate.roku.com/> (o site
   pede modelo/serial e entrega o `update.roku` correspondente). Se o fluxo da
   TV baixar o arquivo, ele também pode ser capturado no PC/proxy durante a
   checagem de atualização.
2. Guarde o `update.roku` original; **não** altere nem faça flash dele.
3. Opcional: extraia o kernel antes de entregar ao agente (`binwalk`,
   `unsquashfs`, `ubi*`, `dd`). O container varia por geração; o agente deve
   identificar o formato e dizer onde parou se não achar.
4. Confira a versão **reportada pela TV** (`/etc/BUILD_PLID`,
   `/etc/build-info`, `uname -a`). `SoftwareUpdate/CurrVersion` no LinkDB não
   serve: é um valor gravado, não a versão real.

## 3. PROMPT para o agente (copie o bloco)

Copie o bloco abaixo, preencha os `<...>` e entregue junto com o `update.roku`.
Ele assume um agente com acesso ao repositório e a uma TV na mesma rede.

```text
Você é um agente de engenharia reversa e desenvolvimento C/ARM. Trabalhe em um
fork do repositório Miragem e porte o GhostLock (CVE-2026-43499) para o kernel
da MINHA TV. É pesquisa no próprio aparelho: nada de firmware ou dados de
terceiros no repositório.

CONTEXTO DO PROJETO
- Build de referência (verificada): Roku H536X / Philco PTV24G5YR2CP, Roku OS
  15.0.4.5537 (build G1G.04E05537A), Linux 4.9.118 ARMv7 (MStar mt5867), sem
  KASLR, _stext 0x80100000.
- O Miragem roda no Roku OS 15.0.4 em TVs com Ginga (fluxo original) e sem
  Ginga (app ParseJSON UAF `miragem-roku.zip`, dev mode/sideload); só os
  offsets do GhostLock mudam por kernel. Meu kernel está em anexo/à mão:
  extraia dele e porte (ou use o autoport `tools/fallback_kernel.py` via
  uid501, se disponível).
- Cadeia: (a) Ginga: foothold uid=500 (Chromium 104 + CVE-2023-3079) ->
  GhostLock; ou (b) ParseJSON UAF (app dev sideload; descoberta dinâmica de
  classes/ELF/GOT strtod/libc system em runtime) -> GhostLock. Em ambos:
  task->cred = init_cred e task->fs = init_fs (escape do chroot) -> agente
  root/PTY.
- Fontes: exploit/gx.c, exploit/gx_bind.c, exploit/rootagent.c,
  exploit/README.md, apps/miragem-roku/README.md, docs/RE.md, docs/PORTING.md,
  docs/KERNELS.md, docs/SUPERROOT.md e kernels.json.
- A tabela de offsets do alvo atual está em kernels.json
  (id h536x-15.0.4.5537). NÃO reuse esses valores em outro kernel. Portar exige
  os DOIS conjuntos: offsets do root E bloco superroot (flags do grsecurity).
- Superroot é OBRIGATÓRIO para o Miragem (bootstrap multi-app/NDK precisa de
  mount, /proc completo etc.). Port sem o bloco superroot é inválido; o
  gerenciador recusa e bloqueia (docs/SUPERROOT.md §1.1).
- No startup, o Miragem habilita root e superroot automaticamente (auto-root +
  apply/lock rápido no gerenciador, srpatch persistido em /nvram/miragem/srpatch;
  estado por boot, reaplicado a cada start).

ENTRADA
- update.roku da MINHA TV: <caminho do arquivo>.
- Modelo / OS / build reportado pela TV: <modelo> / <versao> / <build>.
- (Opcional) vmlinux/AImage já extraído: <caminho>.

TAREFAS
1. Identifique a build. Extraia o update.roku (procure squashfs, UBI, cpio;
   ferramentas: binwalk, unsquashfs, ubidump, dd). De /etc/BUILD_PLID e
   /etc/build-info tire modelo, versão do OS e build. Confirme arquitetura e
   versão do kernel. Se o kernel não estiver no container, diga exatamente
   onde parou e o que falta.
2. Extraia o kernel (vmlinux ELF, AImage ou zImage). Se for zImage, localize o
   payload descomprimido e reconstrua uma imagem endereçável para análise.
   NÃO faça flash de nada.
3. Ache os símbolos/offsets usados pelo exploit:
   _stext, init_cred, tcp_wmem (campo data do sysctl estático),
   __per_cpu_offset, runqueues, rq->curr, rq->idle, task->fs,
   task->nsproxy, task->real_cred, task->cred, fs->root,
   mnt_namespace->root, rb_erase, current_chrooted, PAGE_OFFSET,
   TASK_SIZE, THREAD_SIZE.
   Use nm/readelf/objdump/gdb + DWARF/BTF quando houver; senão, assinatura de
   código e strings. Explique o método de cada offset.
4. Confirme que o bug existe nesse kernel. Compare kernel/futex.c e
   kernel/locking/rtmutex.c (linhagem 4.9.x) com o alvo: FUTEX_CMP_REQUEUE_PI,
   FUTEX_WAIT_REQUEUE_PI, pi_blocked_on e a cadeia
   rt_mutex_dequeue -> rb_erase. Se o kernel já tiver o fix, PARE e reporte.
5. Porte o gatilho. Ajuste syscalls/ABI ARM, offsets de task_struct, endereços
   estáticos e validações em exploit/gx.c (e gx_bind.c). Mantenha o fluxo:
   leitura 4+4 -> root -> escape do chroot -> fork -> agente. Deixe os offsets
   numa tabela (C ou JSON), não espalhados no meio do código. Em alvo
   não-legacy, inclua os 5 campos GhostLock v2 (`ghost_buf`, `init_task`,
   `init_fs`, `init_nsproxy`, `panic_on_oops`) e valide `mount` real com
   `task->nsproxy = init_nsproxy` (`docs/KERNELS.md` §1.1.1).
6. Valide na TV, nesta ordem:
   a) leitura: `run /tmp/gx_new.rld read <addr>` e confira o 4+4;
   b) root: `run /tmp/gx_new.rld root`, confira uid=0 e o shell em 2222
      (tools/tvsh);
   c) escape: `run /tmp/gx_new.rld esc`, confira o root real e o agente.
   Observe a sessão root já aberta (tvsh). NÃO reinicie a TV para testar: cada
   dança deixa futex presos e o reboot perde o root.
7. Porte o **superroot** também (mesmo GhostLock, outra tabela) — é
   OBRIGATÓRIO, não opcional: o Miragem precisa dele para o bootstrap
   multi-app/NDK (mount, /proc completo etc.) e o gerenciador bloqueia alvos
   sem o bloco superroot. Localize a ctl_table do grsecurity (entradas de
   0x24, nomes chroot_*, handler proc_dointvec_secure), confirme com as stores
   de grsecurity_init no boot e com os xrefs gr_handle_chroot_mount /
   gr_handle_chroot_sysctl / chroot_caps (GR_CHROOT_CAPS). Anote base + offset
   de cada flag (chroot_findtask, chroot_deny_mount, chroot_caps,
   chroot_deny_chmod, chroot_deny_mknod, chroot_deny_unix, chroot_deny_shmat,
   ...) incluindo grsec_lock (e o campo lock_optional), e teste uma por vez
   com exploit/srpatch.c. Valide o bloco superroot de fato (findtask=0) antes
   de dizer que o port está pronto. Veja docs/SUPERROOT.md §1.1 e §5.
8. Entregue patch + evidência:
   - versão/build do kernel e como você a obteve;
   - tabela de offsets preenchida no formato de kernels.json, com o método,
     incluindo OBRIGATORIAMENTE o bloco `superroot` completo (base do grsec +
     offset de cada flag, com evidência);
   - log de teste (comandos + saída de read/root/esc/superroot, sem dados
     sensíveis);
   - diff de exploit/gx.c, exploit/gx_bind.c e uma entrada nova em
     kernels.json;
   - PR seguindo .github/PULL_REQUEST_TEMPLATE.md.

SAÍDAS OBRIGATÓRIAS (não pule)
- Kernel: versão, build, arquitetura, KASLR (sim/não) e origem (update.roku).
- Offsets: tabela completa (root) E bloco `superroot` completo (base do grsec +
  offset de cada flag); cada valor com evidência (símbolo/assinatura/xref).
  Port sem superroot é inválido.
- Teste: log de leitura, root/escape e superroot (findtask=0 / lock), com
  evidência de que o gerenciador aceita o alvo; diga também o que NÃO
  funcionou.
- Riscos: o que pode dar panic e o que fica corrompido até o reboot.

SEGURANÇA E LIMITES
- Só na MINHA TV. Não rode em aparelho de terceiros.
- Não faça flash/atualização de firmware, não escreva em partição, não apague
  NVRAM e não reinicie a TV durante o teste.
- Não burle firmware/DRM e permaneça no Roku OS 15.0.4; não reinicie a TV sem
  aprovação do dono.
- Não publique firmware, .pkg/.jwt, chaves, certificados, serial/MAC ou dumps.
  O PR leva só offsets, patch e log.
- Se não tiver certeza de um offset, PARE e reporte. Offset errado = panic ou
  corrupção. O primitivo de escrita também grava target-4 em `value`; escolha
  alvos com vizinho descartável.
```

## 4. O que o agente deve devolver

Antes de aceitar o port, confira — **um port só é válido e completo com os dois
conjuntos (root + superroot)**:

1. **Kernel** — versão, build, `arch`, KASLR e de onde saiu (update.roku,
   vmlinux). Sem isso a tabela não é verificável.
2. **Offsets** — a tabela completa (`exploit/README.md`), cada linha com o
   método (DWARF, assinatura, leitura validada). Nada de "chute".
   **Superroot (obrigatório, não opcional)**: a base do bloco grsec, o
   `grsec_lock` e o offset de cada flag, com o `grsecurity_init`/ctl_table/xrefs
   como evidência. O bloco `superroot` DEVE estar em `kernels.json` e validado
   (gate em `docs/SUPERROOT.md` §1.1): alvo sem superroot, build/kernel
   divergente ou `grsec_lock` errado faz o gerenciador recusar (`ok:false`,
   `mode:"blocked"`).
3. **Log de teste** — `read` com 4+4 coerente, `uid=0`, `pwd=/` e `ls /` depois
   do escape, e o superroot aplicado/validado (`chroot_findtask=0`; no modo
   rápido, `lock=0`). O log não pode ter serial/MAC/IP público desnecessário.
4. **Patch** — offsets centralizados, `gx.c`/`gx_bind.c` compilando estático,
   e a entrada nova em `kernels.json` (schema em `docs/KERNELS.md`), **incluindo
   o bloco `superroot` completo**.
5. **Ativação automática** — confirme que o startup do Miragem (auto-root +
   apply/lock rápido no gerenciador, com fallback `apply/races`) reaplica o
   superroot a cada boot usando o alvo de `kernels.json` e o `srpatch`
   persistido em `/nvram/miragem/srpatch`; o estado é por boot e o bootstrap
   multi-app/NDK depende dele.

## 5. Testar na TV (sessão root, tvsh, sem reboot)

O teste usa o mesmo caminho do fluxo normal: o **agente uid=500** baixa e
executa o RLD; a sessão root (`tools/tvsh`, porta 2222) serve para observar.

```sh
# 1. suba o RLD novo para a TV (agente 2323; ajuste o IP no script)
python3 tools/tvput.py /tmp/gx_new.rld gx_new.rld

# 2. no agente uid=500 (loader RLD), como em tools/auto_root.py:
#    fetch 47190 /tmp/gx_new.rld
#    run /tmp/gx_new.rld read 0x8092f2b8
#    run /tmp/gx_new.rld root
#    run /tmp/gx_new.rld esc

# 3. observe pela sessão root
ROKU_HOST=192.168.1.100 ./tools/tvsh      # Ctrl-] sai
python3 tools/tvcmd.py "id; uname -a; pwd; ls /"
```

Regras do teste:

- **Não reinicie a TV.** No fluxo padrão o root não é persistente (veja `docs/RE.md`) e o reboot
  apaga o root e o estado da sessão. Teste tudo numa sessão só. (O root
  persistente V2 opcional — Miragem v1.1.1/Studio 1.1.1, H536X 15.0.4.5537
  legacy validado e H536X 15.3.4.2402 runtime-config/experimental validado em
  reboot real — é uma exceção; veja [`PERSISTENCE.md`](PERSISTENCE.md), e não
  o use em kernel/build novo sem revalidar.)
- Se o `read` falhar ou vier lixo, **pare** antes de tentar `root`/`esc`.
- Se o `root` funcionar mas o escape não, o problema é `task->fs`/`init_fs`
  (releia `rq->idle` e o offset `task_fs`).
- Anote o footprint: cada dança custa ~1 s e deixa futex presos.

## 6. O que NÃO fazer

- **Não** faça flash de firmware, `dd` em partição, erase de NVRAM nem
  `mtdtool write` durante o port. O experimento de U-Boot já mostrou que o
  bootloader reescreve o ambiente (veja `docs/RE.md`).
- **Não** aceite/instale o Roku OS **16.0** para "testar": ele bloqueia a
  cadeia de certificados usada no MITM/eMudhra. Se a TV oferecer 16.0, não
  atualize.
- **Não** rode o GhostLock em build desconhecida. O instalador deve recusar:
  veja `docs/KERNELS.md` e o estágio de kernel em `app/installer.html`.
- **Não** aceite um port só com root: sem o bloco `superroot` validado em
  `kernels.json` o port é inválido e o gerenciador deve bloquear
  (`docs/SUPERROOT.md` §1.1). Superroot é obrigatório para o Miragem e para o
  bootstrap multi-app/NDK.
- **Não** desligue nem contorne a ativação automática de root+superroot no
  startup do Miragem (reaplicada a cada boot; `/nvram/miragem/srpatch` é só o
  binário persistido, o estado do grsec não persiste entre reboots). O root
  persistente V2 opcional (`tools/root_persist.sh`, H536X 15.0.4.5537 legacy
  ou 15.3.4.2402 runtime-config experimental, Miragem v1.1.1/Studio 1.1.1,
  app Roku 1.2.10) apenas automatiza o boot dessa cadeia — veja
  [`PERSISTENCE.md`](PERSISTENCE.md).
- **Não** commite firmware, `.pkg`/`.jwt`, chaves, certificados, dumps ou
  credenciais. O `.gitignore` cobre os binários, mas revise o `git status`.

## 7. Abrir o PR

1. Preencha `.github/PULL_REQUEST_TEMPLATE.md` (fonte do kernel, offsets,
   testes, modelo/OS, sem binários).
2. Inclua a entrada em `kernels.json` com `id` no formato
   `<modelo>-<os>`, `verified` com o que passou e o **bloco `superroot`
   completo** (obrigatório: base do grsec + offset de cada flag + evidência).
   PR sem superroot não é aceito — o port só vale com root **e** superroot.
3. Anexe/cole o log de teste no PR (sem dados sensíveis), incluindo a validação
   do superroot (`chroot_findtask=0` e, no modo rápido, `lock=0`) e o gate do
   gerenciador aceitando o alvo.
4. Se você só tem o `update.roku` e ainda não portou, abra uma issue com
   `.github/ISSUE_TEMPLATE/kernel-port.yml` para combinar o trabalho.
