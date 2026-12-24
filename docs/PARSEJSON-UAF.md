# ParseJSON UAF — do app BrightScript ao root + superroot

Achado **use-after-free (`ParseJSON UAF`)** no parser JSON do BrightScript
(`libBrightScript.so`) do Roku OS. Com ele, um app BrightScript comum
(sideload via dev mode) obtém execução de comando como **uid 501** (usuário do
app), **sem Ginga e sem canal de TV**. Depois, o **GhostLock** (exploit de
kernel) leva a **root + superroot** na build validada.

> **Escopo:** o caminho completo foi validado na **H536X / Philco
> PTV24G5YR2CP** em duas builds: Roku OS **15.0.4.5537** (`G1G.04E05537A`,
> legacy path) e **15.3.4.2402** (`DDG.34E02402A`, GhostLock v2
> runtime-config/experimental, validado em root+superroot+reboot real com
> persistência V2); Linux **4.9.118** ARMv7 sem KASLR em ambas. Endereços
> citados abaixo são **referência das builds testadas**, não valores hardcoded
> no app. Outras builds/TVs exigem validação. Pesquisa feita na própria TV;
> sem flash/MTD/U-Boot/update.

## 1. Resumo

```
ParseJSON UAF (uid 501)
  -> objeto falso roString/roByteArray (leitura/escrita no processo)
  -> descoberta dinâmica: classes -> base ELF do libBrightScript
  -> GOT strtod -> libc -> system (DT_GNU_HASH)
  -> SetEntry na GOT + Val(cmd) = system(cmd)   [uid 501, GOT restaurada]
  -> GhostLock (corrida futex/rt_mutex PI, offsets por build)
  -> root + chroot escape + superroot (srpatch/sroot_tool)
  -> miragemd 8090 + SSH 22 + shell 2222
```

O UAF **sozinho dá uid 501, não root**. O root vem do GhostLock, que depende
de offsets específicos do kernel/build (`kernels.json`). O caminho ParseJSON
UAF funciona com um app Roku normal (`ParseJSON`, `roByteArray`, `Val` são
APIs puras de BrightScript) — sem `.brsc` forjado, console de debug ou Ginga.

## 2. A vulnerabilidade em detalhe

### 2.1 Tabela de interning e a string vazia

O parser JSON (`cljsonparser.c` em `libBrightScript.so`) mantém uma tabela de
*interning* de strings. Ao procurar uma string existente, o lookup compara
comprimento (`len`), hash e conteúdo via `memcmp(entrada->ptr, token, len)`.

Para uma string **vazia**, `len = 0`; `memcmp(..., 0)` não compara nenhum byte
e, portanto, **casa com qualquer entrada antiga de tamanho 0**, mesmo que o
ponteiro dela já tenha sido liberado. O resultado é um ponteiro *stale* que
volta a ser entregue como string válida.

### 2.2 Trigger mínimo

```json
{"a":"","a":1,"a":""}
```

1. O primeiro `""` cria um `roString` vazio e o registra na tabela de
   interning.
2. `"a":1` substitui o valor da chave `a`; o `roString` vazio é liberado
   (`free`), mas a entrada de tamanho 0 continua apontando para o chunk morto.
3. O `""` final encontra a entrada antiga, incrementa o refcount e devolve o
   **ponteiro liberado** (`roString` fantasma).

No dump/teardown, o destrutor zera `dataPtr`/`len` no chunk liberado, mas os
campos de classe/domínio permanecem — útil para as etapas seguintes. Sem
controle de heap, o AA liberado depois pode cair em double-free/SIGSEGV; com
grooming, o chunk é reocupado por bytes que o atacante escolhe.

### 2.3 Heap grooming e objeto falso

Na H536X 15.0.4.5537 o `roString` ocupa um chunk de **0x28 bytes** e tem o
layout (offsets da build testada):

| Campo | Offset | Uso |
|---|---|---|
| classe | `+0x08` | ponteiro para a classe `roString` |
| domain | `+0x14` | domínio do componente |
| data ptr | `+0x18` | ponteiro dos bytes da string |
| len | `+0x1c` | comprimento |

O processo do app roda glibc **2.38** com
`GLIBC_TUNABLES=glibc.malloc.tcache_count=0` (tcache desligado) e arena
non-main; o grooming usa bins/fastbin e pré-alocações (no caminho real:
`N=256` no payload de tabela/fallback, `N=1024` no drain do split dinâmico,
além de pré-hold de 4096 strings de 30 B). Reutilizando o chunk liberado com
o buffer de uma string JSON controlada, nasce um **objeto falso**:

- **fake `roString`**: `dataPtr + len` dão **leitura arbitrária** de memória
  (ex.: `type(v)="String"`, `Len`, `Val`/impressão);
- **fake `roByteArray`**: campos `buf=+0x18`, `size=+0x1c`,
  `lastUsed=+0x20`, lock inline `+0x28..+0x30`. Os métodos viram primitivas:
  `GetSignedLong(idx)` lê um `u32` em `buf + 4*idx` e `SetEntry(idx, b)`
  grava 1 byte em `buf + idx` (via `ifArraySet`).

Isso já é **read/write de memória dentro do processo do app**. O JSON rejeita
`\u0000`, então os campos do objeto falso precisam ter os 4 bytes não-zero; o
app valida classes/ELF/GOT/libc antes de qualquer escrita e falha de forma
segura (ou usa a tabela `brightscript_targets.json` como fallback, se houver
alvo compatível).

## 3. Da primitiva ao código (descoberta dinâmica em runtime)

O app **não depende de offsets fixos** para o ParseJSON UAF. A cadeia
implementada em BrightScript (`MiragemScene.brs`, funções `dyn*`) faz:

1. **Leak de classe (`dynLeak`):** payload `discovery_class.json` + split-UAF
   e lote de 64 `roByteArray` de 9 B; `GetSignedLong(2)` vaza os 3 bytes
   altos do ponteiro de classe (`classHigh3`).
2. **Reader reutilizável (`dynSetupReader`):** split-UAF com drain `N=1024` e
   `bigkey` único por parse cria um fake `roString` reutilizável; o
   `dataPtr` é trocado sem novo `ParseJSON`.
3. **Janela/bucket de classes:** varredura de 4 em 4 bytes no bucket de
   256 B (`(classHigh3 << 8)`, que **não precisa ser alinhado a 4 KiB**)
   acha `roString` e `roByteArray` **pelo nome**; o ponteiro de nome leva à
   base ELF do `libBrightScript.so` descendo páginas. Leituras curtas
   (string delimitada por comprimento que para no primeiro `0x00`) não são
   completadas com zeros: header/nome incompletos contam como falha
   diagnóstica e bloqueiam a etapa com segurança.
4. **Fake `roByteArray` full-overwrite:** cria janelas de leitura de até
   ~16 MB (`lastUsed=0x00ffffff`) para o `libBrightScript` e para a libc.
5. **ELF32/ARM em BRS:** lê `PT_DYNAMIC`, `DT_SYMTAB/STRTAB`, `DT_REL`/
   `DT_JMPREL` (`R_ARM_JUMP_SLOT`/`R_ARM_GLOB_DAT`), resolve o nome `strtod`
   no `dynstr` e encontra a **GOT de `strtod`**. `Val("1")` força o binding
   lazy e lê o endereço real de `strtod`.
6. **libc + `system`:** desce páginas a partir de `strtod` até o ELF da libc,
   lê `PT_DYNAMIC` e faz lookup de `"system"` via **`DT_GNU_HASH`**
   (`dynsym`/`dynstr`, `st_value + load_bias`). Não há delta hardcoded.
7. **GOT e execução:** `SetEntry` grava os 4 bytes de `system` na GOT de
   `strtod`; `Val(cmd)` passa a chamar `system(cmd)` como **uid 501**. A GOT é
   restaurada imediatamente após cada comando e o reader split é limpo antes
   do próximo parse (`dynCleanupReader`).

Valores observados na **build testada (H536X 15.0.4.5537)** — somente
referência/diagnóstico, não constantes do exploit dinâmico:

| Item | Valor de referência |
|---|---|
| base `libBrightScript.so` | `0x43e40000` |
| classe `roString` / `roByteArray` | `0x43eaf0e4` / `0x43eaf440` |
| GOT `strtod` | `0x43ea462c` |
| delta `system - strtod` (libc 2.38 desta build) | `0x5d78` |
| `classHigh3` observado | `0x43eaf0` |

A base do `libBrightScript` é pré-linkada nesta build, mas a libc tem ASLR por
processo; o app descobre a base da libc e o `system` em runtime. A tabela
[`brightscript_targets.json`](../brightscript_targets.json) é **opcional** e
sobrevive apenas como fallback validado.

## 4. Do uid 501 ao root + superroot

### 4.1 GhostLock (kernel)

Com o shell uid 501, o app executa os binários do GhostLock. O primitivo é o
**GhostLock (CVE-2026-43499)**: corrida em futex/`rt_mutex` PI no kernel
**4.9.118** (`FUTEX_CMP_REQUEUE_PI`), que deixa um `pi_blocked_on` apontando
para um `rt_waiter` já morto e chega em `rt_mutex_dequeue() -> rb_erase()`.
Cada "dança" (~1 s) escreve `value` em `target` e, se `value != 0`, também
`target-4` em `value` (por isso alvos com vizinho descartável e validações
prévias).

Offsets são **por build** e ficam em [`kernels.json`](../kernels.json). Na
H536X 15.0.4.5537 (referência): `init_cred=0x8092f2bc`,
`tcp_wmem_data=0x8098750c`, `runqueues=0x808bb1c0`,
`rb_erase=0x802ea430`, `current_chrooted=0x801e86c8`,
`task_fs=0x44c`, `task_real_cred=0x4cc`, `task_cred=0x510`,
`init_fs=0x80937014`, `grsec_block=0x8091e518`,
`grsec_lock=0x8091e574` (18 offsets no total).

Na **H536X 15.3.4.2402** (`DDG.34E02402A`), o GhostLock v2 usa **23 offsets**
(os 18 clássicos + `ghost_buf=0x8088aa2c`, `init_task=0x80823400`,
`init_fs=0x80831014`, `init_nsproxy=0x8082a948`, `panic_on_oops=0x8087d32c`),
com `_stext=0x80100000`, `init_cred=0x8082a9fc`, `tcp_wmem_data=0x80876538`,
`__per_cpu_offset=0x8081d2e0`, `runqueues=0x807b4040`,
`rb_erase=0x802ad50c`, `current_chrooted=0x801e5b08`,
`task_fs=0x44c`, `task_nsproxy=0x454`, `task_real_cred=0x4cc`,
`task_cred=0x500`, `grsec_block=0x8081d50c`, `grsec_lock=0x8081d568`. O app
gera `target.env`/`target.json` runtime a partir de `kernels.json` para esse
alvo (não usa os binários legacy 15.0.4).

### 4.2 Root, escape do chroot e superroot

- `task->cred`/`task->real_cred = init_cred` dão root;
- `task->fs = init_fs` escapa do chroot do plugin;
- `srpatch step grsec_lock --no-prim --allow-lock` desliga `grsec_lock` com
  uma corrida GhostLock;
- `sroot_tool` faz `clone(CLONE_FS)` + `unshare(CLONE_FS)` (recalcula
  `chrooted` contra `init_fs`) e escreve `0` via sysctl nas 12 flags do bloco
  `apply` (`chroot_findtask`, `chroot_deny_mount`, `chroot_caps`,
  `chroot_deny_sysctl`, etc.). Resultado resumido como **F/L/M=0**
  (`findtask=0`, `lock=0`, `deny_mount=0`, ...); `tpe=1` fica ligado de
  propósito;
- sobem `miragemd` na **8090**, Dropbear SSH root na **22** e shell legado
  **2222**.

### 4.3 Caminho validado vs. runtime-config

- **H536X 15.0.4.5537 validado (legacy):** o app **1.2.10** seleciona
  automaticamente os binários **legacy 1.2.0** em
  [`apps/miragem-roku/bin/legacy_h536x/`](../apps/miragem-roku/bin/legacy_h536x/)
  (`gx_bind_soft`, `srpatch`, `sroot_tool`, `after_root.sh` com
  `--no-prim --allow-lock`). É o caminho do boot frio validado.
- **H536X 15.3.4.2402 validado (runtime-config/experimental):** o app escolhe
  a entrada em `kernels.json`, gera `target.env`/`target.json` (com os 5
  campos v2) e usa os binários genéricos `bin/gx_bind_soft`, `bin/srpatch`,
  `bin/sroot_tool` e `bin/after_root.sh`; validado em root+superroot+reboot
  real (root persistente V2 `MODE=experimental`).
- **Outros kernels/testadores:** o payload **runtime-config**
  (`target.env` + `target_config.h`) usa offsets/superroot derivados e é
  **experimental**: offset errado pode causar **panic/reboot**. Arquivo
  incompleto/inválido (ou alvo não-legacy sem os 5 campos v2) bloqueia a
  escrita (rc 9/10).
- **Kernel não reconhecido:** o app **não executa GhostLock**; sobe o
  `u501sh` na porta **2223** (uid 501, somente leitura) para coleta/autoport
  com [`tools/fallback_kernel.py`](../tools/fallback_kernel.py).

## 5. Relato de campo — Roku OS 16.0.4 build 853 (issue #3)

> **Status histórico (issue #3):** naquele relato o Roku OS **16.0.4 build 853**
> (sem entrada em
> `brightscript_targets.json`, descoberta dinâmica pura) **não completa** a
> cadeia no relato: o leak e o reader funcionam, mas a descoberta de classes
> falhava e a execução terminava em app kill antes de qualquer GOT/kernel write.
> A main tem a correção de headers truncados por `0x00` (limites de
> página/região e diagnóstico de layout/reader); ela **não foi testada em hardware
> 16.0.4 nesta rodada histórica**, mas depois foi **validada no
> Roku Express 4K 3940X2/3940BR2 (OS 16.0.4 build 853, issue #3)** com
> descoberta dinâmica + `u501sh` → GhostLock v2 `stamp_mode=classic` →
> read/root/chroot-escape/superroot e persistência em 3 reboots (worker
> dedicado). **Outras builds/modelos 16.x seguem não validados**; não
> atualize outras TVs para 16.x para testar.

Dados observados no relato (RJohnsonPGH, [#3](https://github.com/teogabrielofc/miragem/issues/3)):

| Item | Observado em 16.0.4 build 853 (TV H536X) |
|---|---|
| `dynLeak` | estável (`classHigh3=0x455D9B`), derivando `0x455D9B00` |
| Alinhamento derivado | `0x455D9B00` é **256B-alinhado, não 4K-alinhado** (bucket de 256 B; não assumir página 4K) |
| `roString` localizado | `0x455D9BD4` (dentro do bucket `0x455D9B00`) |
| Reader | funciona; é `roString` falso NUL-terminado: devolve bytes a partir do endereço pedido até o primeiro `0x00` (às vezes `len=0`) |
| Qualidade da região | página/bucket só ~30% legível (`readOk=19/64`, `full12=2`, máx. 128 B) |
| Walk de classes | `[+4]=next`, `[+8]=name`; o primeiro salto cai em `0x455D9B48`, cuja leitura contígua para em **4 bytes** (NUL no byte 4): `D4 9B 5D 45` (`0x455D9BD4`, de volta para `roString`) |
| Leituras deslocadas | `+1`/`+2` são exatamente sufixos de `+0` (`BC9A5D45…` → `9A5D45…` → `5D45…`): **reader endereço-relativo confirmado**; a inferência anterior de buffer fixo estava incorreta |
| Fim da execução | app kill durante a descoberta no relato da TV; **nenhum GOT/kernel write** |
| GOT/kernel | não alcançados; GhostLock nunca rodou nesse relato |

**O que é fato observado vs. hipótese:**

- **Fato:** o header contíguo de 12 B não é legível de uma vez quando algum
  byte é `0x00`: o reader para no NUL. Em `0x455D9B48` os 4 bytes lidos são
  `D4 9B 5D 45` (`0x455D9BD4`, de volta para `roString`), consistente com o
  layout `[+0]` anterior/`[+4]` próximo/`[+8]` nome; o `0x00` no início do
  próximo campo truncou a leitura em 4 B. No relato da TV o walk antigo
  tratou os bytes ausentes como zero (`next=0`/`name_ptr_invalid`); no
  Express 4K (mesmo build, §5.1) a parada foi `short_header(4B<NUL?)` em
  `0x440B9B48` com o mesmo padrão de 4 B. As leituras `+1/+2` confirmam que o
  reader lê memória a partir do endereço pedido (endereço-relativo) e dão
  proveniência confirmada ao conteúdo do registro de `roString`.
- **Hipótese (não confirmada):** (a) os bytes após o NUL em `0x...9B48`
  formam `next`/`name` válidos em `[+4]/[+8]`, com NUL no primeiro byte do
  campo (ex.: `next=0` ou ponteiro com byte baixo `0x00`); nesse caso o
  header reconstruído pode ter `next=0` e `namep` válido apontando para
  `roByteArray`; (b) a causa do app kill no relato da TV (leitura em região
  não mapeada/ponteiro fora da região, comprimento tratado como válido ou
  layout divergente). Não há crash dump nem mensagem de runtime capturada do
  build.
- **Não estabelecido:** se o resto da cadeia (ELF/GOT/libc) funciona em
  16.0.4; ordem/byte-swap dos campos, existência de ponteiro `previous` e
  offsets reais ainda precisam de nova coleta passiva. Nada disso virou
  constante nem entrada em `brightscript_targets.json`.

**Correção candidata e diagnóstico no app (não é suporte validado a 16.0):** o
app agora reconstrói headers truncados por NUL com `dynGrowBytes`/
`dynReadBytesAt`/`dynReadHeaderBytes`:

- lê o header em `cls`; se vier com `>= 12 B`, copia sem nenhuma leitura extra
  (caminho validado 15.0.4/15.3.4 inalterado);
- se vier curto, relê no endereço seguinte já coberto (`cls + n`) em vez de
  assumir cegamente que o buraco era NUL; leitura vazia nesse ponto é tratada
  como `0x00` (**hipótese**: o reader pode devolver vazio por NUL real,
  limite ou erro; se o byte real não for nulo, a releitura devolve os bytes
  reais e nenhum NUL é inventado);
- trata `raw=0`, `raw>=maxLen`, NULs consecutivos e `addr+raw==pageEnd`;
  limita a reconstrução à mesma página 4K (nunca relê fora dela) e ao tamanho
  pedido (12 B no header);
- o walk usa o header reconstruído, restringe ponteiros de `name`/`next` à
  mesma região de 1 MB do bucket, valida `namep`/nome **antes** de exigir
  `next > 4096` (se o nome reconstruído bater, a classe é retornada mesmo com
  `next=0`) e mantém a rejeição do marcador P-spray `0x5050505A`;
- nomes ASCII (`roString`/`roByteArray`) não têm NUL interno e não são
  reconstruídos (leitura curta ali é ponteiro errado/nome diferente, não se
  inventa zero); a varredura de `roString` continua lendo o header cru (os
  dois relatos 16.0.4 localizam `roString`) agora com limite de região e
  contador `name fora`;
- o scan ELF lê só o magic de 4 B (`7F454C46`, sem NUL) e a cadeia seguinte
  usa o fake `roByteArray` binário (bytes fixos, não string NUL-terminada),
  então não precisa de reconstrução;
- diagnóstico passivo adicional em `MIRAGEM: dyn diag`: `layout` (`w0/w1/w2`,
  palavra anterior `prev-4`, nome em `+8`, big-endian só se cair na mesma
  página 4K conhecida), `reader` (`raw0/+1/+4`) e, no walk/sumário,
  `hdrRaw12`/`hdrRec`/`hdrPage` (alem de `hdrMax`/`hdrCurto`). Nenhuma escrita
  ou GhostLock é feita na descoberta; se falhar, bloqueia sem escrever.

Isso **não** valida nem confirma suporte a 16.0.4 — é uma hipótese testável
em hardware pelo reporter e deixa a causa visível nos logs e no resumo do
instalador.

**Próximos experimentos sugeridos (somente em sessão própria/fresca, sem
GhostLock/escritas enquanto classes/ELF/GOT não forem validados):**

1. Reempacotar o app 1.2.10 da main (sem mudar versão/tag) e testar no
   16.0.4 (TV e Express 4K), de preferência em sessão nova depois do
   P-spray; capturar `MIRAGEM: dyn diag` e conferir `hdr rec`, `layout`,
   `reader`, `walk ... hdrRaw12/hdrRec/hdrPage` e se a descoberta alcança
   `roByteArray`/base ELF/GOT/libc ou bloqueia sem matar o app.
2. Comparar os bytes reconstruídos em `0x...9B48` com `layout` (`w0/w1/w2`,
   `prev-4`, `name`, `be`) e confirmar se o layout é o mesmo
   `previous/next/name` de 15.0.4; confirmar se `next=0` com `namep` válido
   aponta para `roByteArray`.
3. Confirmar a semântica do reader pelo log `reader raw0/+1/+4` (os sufixos
   devem bater) e lembrar que bytes após um `0x00` exigem nova leitura no
   endereço seguinte.
4. Só depois de layout/nome/ELF/GOT validados, reavaliar a base ELF, GOT e
   libc — e ainda assim validar em hardware antes de qualquer tabela/versão.

## 6. Estado atual e validação

- **Alvo de referência:** H536X / Philco **PTV24G5YR2CP**, Roku OS
  **15.0.4.5537** (`G1G.04E05537A`), kernel **Linux 4.9.118** ARMv7, sem
  KASLR.
- **Boot frio validado:** root + superroot (`F/L/M=0`), `miragemd` **8090**,
  SSH root **22** e shell **2222** ativos; GOT restaurada após os comandos;
  Home/relançamento sem travar. Na H536X 15.3.4.2402, GhostLock v2
  (`target.env` runtime com `init_nsproxy`) validou root+superroot, `mount`
  real em `mnt_ns` init, `dmesg`/`/proc/1`/`chmod`/`mknod`/`chroot` e reboot
  persistente V2 (`attempts=0`, hook restaurado/desativado).
- **App Roku Miragem 1.2.8:** instalado/validado na TV com root ativo
  (instalador ParseJSON UAF/Ginga + manager + Loja; slot screensaver/tema
  ativo migrado para slot oculto seguro, ex. `696778`).
- **Miragem Studio 1.0.11:** PC Electron + Android Capacitor, mesmo codebase,
  **PT-BR/EN/ES**, assistente guiado em 6 passos, autoport JS com **Capstone
  WASM** (paridade H536X e Semp offline), coleta uid 501 somente leitura e
  payload runtime-config com aviso de risco. **67/67 testes** no
  Windows/Node 24 (no CI Linux os testes de paridade sem fixtures pulam).
- **Release:** [v1.0.11](https://github.com/teogabrielofc/miragem/releases/tag/v1.0.11)
  (`miragem-roku.zip` 1.2.8, Studio 1.0.11 Windows/Android e builds Linux/macOS
  pelos workflows).

## 5.1 Segundo relato de campo — mesmo 16.0.4 build 853 em Roku Express 4K

Relato adicional na issue #3 (Roku Express 4K; ECP `3940BR2`, app `3940X2`;
Roku OS `E4H.04E00853A` build 853) reproduziu o **mesmo padrão** com o app
1.2.10 e o `MiragemScene.brs` de diagnóstico da main: `leak=0x440B9B5A`,
`page=0x440B9B00` (`256B`), `roString=0x440B9BD4` (**mesmos low 12 bits
`0xBD4`**), walk `steps=2`, `lastNext=0x440B9B48`, `lastName=0x440A2240`,
`hdrMax=12 hdrCurto=1 namesCurto=1 namesVazio=0`, saída
`short_header(4B<NUL?)`. O app ficou vivo e nada de kernel foi tocado.
Numa **segunda tentativa na mesma sessão** o leak voltou como marcador
P-spray `0x5050505A` (`0x50505000`); agora ele é **rejeitado explicitamente**
como `classHigh3` (`0x505050`) para não prosseguir num bucket falso — o retry
nessa condição falha de forma segura e diagnosticada (commit `b44dcd9`, com
teste de regressão). O mesmo `0x...9B48` e o mesmo padrão de header truncado
em 4 B em dois aparelhos 16.0.4 independentes reforçam que o problema é de
leitura NUL do trial `[+4]=next`/`[+8]=name`, não de um endereço aleatório.
A correção candidata acima reconstrói esse header; o teste posterior no
**3940X2/3940BR2 (16.0.4 build 853)** completou a descoberta dinâmica e a
cadeia até uid 501/GhostLock (validado também em superroot e persistência com
worker dedicado). Outras builds 16.0.4 continuam **não validadas** em
hardware.

## 7. Limitações e escopo honesto

- A descoberta dinâmica/ParseJSON UAF foi validada nas **H536X 15.0.4.5537 e
  15.3.4.2402**. Outras builds/TVs precisam de teste: layout do parser,
  classes, heap/allocator, libc e presença de `DT_GNU_HASH` podem variar.
  O app valida antes de escrever e bloqueia se não reconhecer, mas isso não
  garante suporte automático a outra build.
- **Semp S42R:** apenas **análise offline** (`update.roku` + paridade
  JS/Python); **não validada em TV** (`os`/modelo/KASLR em `TODO`).
- **Runtime-config para kernel novo é experimental:** pode causar
  **panic/reboot**; destinado a testadores na própria TV. O H536X 15.0.4.5537
  usa o caminho legacy 1.2.0 validado; a H536X 15.3.4.2402 usa o caminho
  runtime-config v2 validado na TV.
- **Root/superroot são de sessão:** reboot perde root/superroot/manager/SSH;
  overlays, retag e estado em `/tmp`/RAM não persistem. Sem flash, MTD,
  U-Boot ou update de firmware.
- **Precisa de dev mode/sideload** (portal `:80` com senha definida pelo
  usuário) ou do app já instalado. Não é "qualquer Roku": sem dev mode/sem
  app instalável não há entrypoint autônomo de rede/arquivo.
- **O UAF sozinho dá uid 501, não root.** Root/superroot vêm do GhostLock com
  offsets específicos da build; offset errado pode causar panic/corrupção.
- **Roku OS 16.0:** o relato de campo inicial do **16.0.4 build 853 (issue
  #3)** mostrava leak/reader funcionando mas falha na localização de classes
  (reader NUL-terminado/endereço-relativo, header contíguo truncado por NUL,
  walk `[+4]=next`/`[+8]=name`) e app kill antes de GOT/kernel no relato da
  TV. A correção de headers em torno de NUL (limites de página/região e
  diagnóstico) foi **validada no 3940X2/3940BR2 16.0.4.853** (PR #4, GhostLock
  v2 `stamp_mode=classic`); **outras builds/modelos 16.x seguem não validados**
  e o 16.0 remove a cadeia de certificados do Ginga. A correção reconstrói headers ao
  redor de NUL com limites de página/região e diagnóstico de layout/reader,
  mas isso **não é suportado nem validado/corrigido em hardware** — veja §5.
  Não há promessa para firmware futuro.
- **Escopo legal/ético:** pesquisa na própria TV, sem burlar DRM, sem
  firmware/dumps/chaves/credenciais no repositório. Exemplos usam `TV`/`<ip>`,
  nunca IP/serial/senha reais. O fluxo Ginga/DTV Play foi preservado e é
  alternativa em TVs com Ginga; este documento cobre o caminho ParseJSON UAF
  (uid 501), distinto do foothold Ginga/Chromium (uid 500).

## 8. Referências no repositório

- [`README.md`](../README.md) — visão geral, releases, compatibilidade e avisos.
- [`docs/INSTALL.md`](INSTALL.md) — instalação pelos dois fluxos e artefatos.
- [`docs/TESTERS.md`](TESTERS.md) — testadores de kernel novo e risco do runtime-config.
- [`docs/STUDIO.md`](STUDIO.md) — Studio (PC/Android), wizard, autoport, payload e segurança.
- [`docs/KERNELS.md`](KERNELS.md) — schema de `kernels.json`, offsets, `superroot` e seleção de alvo.
- [`docs/PORTING.md`](PORTING.md) — portar GhostLock/superroot e descoberta dinâmica do ParseJSON UAF.
- [`docs/RE.md`](RE.md) — engenharia reversa, limites do kernel/GhostLock, superroot/grsecurity.
- [`exploit/parsejson/`](../exploit/parsejson/) — fontes C do GhostLock/superroot do caminho ParseJSON (`gx_bind_local.c`, `srpatch_soft.c`, `sroot_tool.c`, `target_config.h`, `rootagent_clean.c`, `u501sh.c`); app em [`apps/miragem-roku/`](../apps/miragem-roku/) (inclui `bin/legacy_h536x/`).
- [`kernels.json`](../kernels.json) — offsets/superroot do GhostLock por build; [`brightscript_targets.json`](../brightscript_targets.json) — layout de referência/fallback do ParseJSON UAF (opcional).
- [`tools/fallback_kernel.py`](../tools/fallback_kernel.py) — coleta/autoport uid 501; [`tools/build_parsejson_app.py`](../tools/build_parsejson_app.py) — build do app.
- Relatórios de laboratório (`brightscript-re/*.md`, fora do repo público) são evidências internas das rodadas; a documentação e o estado atuais estão neste repo.
