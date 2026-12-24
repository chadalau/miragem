# Superroot — desligar as travas do grsecurity (por boot)

O **superroot** é o root (GhostLock) + um conjunto de escritas de 4 bytes em
`.data` que desligam a maioria das restrições de `chroot` do **grsecurity**
embutido no kernel da Roku. Com ele, coisas que davam `EPERM`/`EACCES` passam a
funcionar: `mount`, `dmesg`, `chmod +s`, `mknod`, `chroot`, `/proc` completo
(todos os processos), etc.

> **Superroot é obrigatório** para o Miragem — para portar/implementar em outro
> kernel e para o funcionamento dos recursos de multiplexação de apps/plugins
> (bootstrap multi-app/NDK). Não é um extra opcional; o gerenciador bloqueia
> alvos sem o bloco `superroot` (§1.1).

> Vale **por boot**. Um reboot restaura tudo — é o rollback natural.
> Continua sendo **GhostLock** por baixo: a mesma corrida de futex do root.
> Se ela falhar feio, a TV reinicia (root cai; reaplique o Miragem).

## 1. Pré-requisitos

1. Root ativo (uid=0) pelo GhostLock — veja `docs/INSTALL.md` / `docs/QUICKSTART.md`.
2. O kernel da TV **portado** (offsets do GhostLock **e** do bloco grsec).
   Para o H536X / 15.0.4.5537 (GhostLock v1 legacy, `ghostlock_version: 1`) e
   H536X / 15.3.4.2402 (GhostLock v2, `ghostlock_version: 2`) já está em
   [`kernels.json`](../kernels.json); `default_target`/default/latest é a
   15.3.4.2402, mas a seleção na TV é sempre por kernel/OS/build real.

## 1.1 Gate por alvo (v0.4.1) — bloqueia alvo sem superroot

O superroot é **obrigatório**: um port só é válido com offsets do GhostLock
**e** o bloco `superroot` em `kernels.json`. O gerenciador **não aplica** se o
kernel/alvo não estiver declarado corretamente:

- `install_manager.sh` gera `/tmp/miragem/target.env` a partir de
  `kernels.json` (`ROKU_TARGET`, default `h536x-15.0.4.5537` no fluxo Ginga
  porque só esse payload tem binário publicado) com `ghostlock_version`
  explícito e instala `/tmp/miragem/kernels.json`. No app/Studio, o
  default/latest do ZIP é 15.3.4 v2, mas o app grava/instala o `target.env` do
  alvo selecionado (15.0.4 recebe sempre v1 sem campos v2; 15.3.4 recebe v2
  com os 5 campos) e a persistência escolhe `data/targets/<id>.env|json` pelo
  kernel/build real; `ghostlock_version` incoerente ou v2 sem os 5 campos é
  recusado.
- A seleção também exige **modelo específico** compatível (`model_ids` +
  `model_numbers`/`model_names` em `kernels.json`/`target.env`, comparados com
  roDeviceInfo/ECP pelo IP da TV). OS/build iguais não bastam e `H000X` sozinho
  não valida (H536X exige modelNumber `H536X` + modelName `PTV24G5YR2CP`; campos
  vazios/ECP offline/TCL com `H000X`/Element HW `G000X` não usam
  alvo/offsets/GhostLock H536X e seguem na descoberta dinâmica + coleta uid501
  segura).
- `GET /api/superroot` devolve `target`, `supported`, `build_ok`, `kernel_ok`,
  `match` e `lock_addr`.
- `POST /api/superroot/apply/...` recusa (HTTP 200 com `ok:false` e
  `mode:"blocked"`) quando:
  - o alvo não tem bloco `superroot` (`kernel alvo sem superroot`);
  - o **build** (sufixo depois do ponto, ex. `04E05537A`) ou o **kernel**
    (`/proc/version`) não confere com o alvo;
  - o endereço do `lock` na URL difere de `grsec_lock` do alvo (só no modo
    `apply/lock`; sem lock use `apply/races`).
- Depois do apply, o gerenciador confere `chroot_findtask=0`; se não ficar 0,
  devolve falha (offsets errados) em vez de “sucesso”.
- A UI desabilita **Aplicar (rápido)** / **Aplicar** e explica o motivo.

Para portar: adicione o alvo em `kernels.json` com offsets do GhostLock **e**
o bloco `superroot` completo (base + flags + `superroot.grsec_lock`); rode
`ROKU_TARGET=<id> ROKU_HOST=<tv> bash tools/install_manager.sh`. O build
comparado é o sufixo do `build` do alvo contra `/etc/build-info` da TV; o kernel
é comparado com `head -1 /proc/version`. Sem correspondência, o botão fica
bloqueado.

## 1.2 Ativação automática no startup do Miragem

> **Dois métodos, mesmo estado final (v1.0.11):** o app Roku unificado
> `apps/miragem-roku` (`Miragem 1.2.10`, ParseJSON UAF, sem Ginga) roda o mesmo
> `srpatch step grsec_lock --no-prim --allow-lock` + `sroot_tool` dentro de
> `/tmp/appx/after_root.sh` após o `rootagent_clean` destacado, e sobe
> `miragemd`+SSH; o método Ginga continua usando `tools/miragem_bootstrap.sh`/
> manager. Ambos convergem para `findtask=0`, `lock=0`, `/api/superroot` ativo
> e SSH 2222/22. O app também traz a **Loja GitHub** (`miragem-apps/index.json`)
> e idioma automático PT/EN. Detalhes: `docs/PORTING.md`,
> `docs/INSTALL.md` e `apps/miragem-roku/README.md`.

O superroot **não** depende de clique manual no fluxo normal do Miragem. No
startup, depois de obter root (uid=0, shell 2222), o bootstrap (`tools/auto_root.py`
via `tools/install_manager.sh`) chama o gerenciador para aplicar o superroot
usando o alvo carregado de `kernels.json`:

1. `POST /api/superroot/apply/lock/<grsec_lock>` — **modo rápido** (3 corridas:
   `grsec_lock`, `chroot_caps`, `chroot_deny_sysctl`; o resto por `echo`), usando
   `superroot.grsec_lock` do alvo;
2. fallback `POST /api/superroot/apply/races` — **uma corrida por flag**, se o
   modo rápido não estiver habilitado (`lock_optional`) ou falhar.

O `srpatch` é persistido em **`/nvram/miragem/srpatch`** (sobrevive ao reboot) e
restaurado para `/tmp/srpatch` no start do `miragemd`, então o apply funciona sem
reenvio do PC. A operação é **idempotente** (pula flags já em 0) e devolve
`ok:false` / `mode:"blocked"` se o alvo não tiver bloco `superroot`, se o
kernel/build não conferir ou se o endereço de `grsec_lock` divergir (§1.1).

O estado do grsecurity é **por boot**: nada persiste entre reinícios, e o
superroot é **reaplicado a cada start** do Miragem depois do root. O bootstrap
multi-app/NDK depende do superroot e, quando o Miragem inicia, reaplica
somente apps já instalados no registro (não instala NDK automaticamente). O uso manual abaixo (§3) continua disponível para diagnóstico e
validação passo a passo.

> **Root persistente opcional (Miragem v1.1.1 / Studio 1.1.1, app Roku 1.2.10):** na H536X 15.0.4.5537 (legacy) e 15.3.4.2402
> (runtime-config/experimental), `tools/root_persist.sh` instala um hook de
> boot V2 validado em reboot real que sobe root/superroot/manager/SSH e
> reaplica os apps do registro automaticamente após reboot; o estado do grsec
> continua sendo reaplicado a cada boot (não fica gravado no firmware). Ver
> [`PERSISTENCE.md`](PERSISTENCE.md).

## 2. O que é desligado (H536X / 15.0.4.5537)

> A **H536X 15.3.4.2402 (`DDG.34E02402A`)** tem bloco de flags do grsec em
> `grsec_block=0x8081d50c` / `grsec_lock=0x8081d568` (25 flags na tabela,
> mesmas `apply`/`left_enabled`), validado em root+superroot (`findtask=0`,
> `lock=0`, `mount(tmpfs)` e `/proc` reais) e reboot persistente V2; offsets
> completos em `kernels.json` (`h536x-15.3.4.2402`).

Bloco de flags do grsec: base **`0x8091e518`** (tabela `ctl_table` em
`0x80946264`, 27 entradas de `0x24`, handler `proc_dointvec_secure`).
Cada flag é um `int` (4 bytes); escrever **0** desliga.

| Variável | Endereço | O que libera |
|---|---|---|
| `chroot_findtask` | `0x8091e530` | `/proc` completo (todos os pids, kernel threads) |
| `chroot_deny_unix` | `0x8091e534` | sockets unix fora do chroot |
| `chroot_deny_mount` | `0x8091e538` | `mount`/`umount` |
| `chroot_deny_shmat` | `0x8091e540` | SysV `shmat` |
| `chroot_deny_chroot` | `0x8091e544` | `chroot()` |
| `chroot_enforce_chdir` | `0x8091e54c` | `chdir` para fora do root |
| `chroot_deny_chmod` | `0x8091e550` | `chmod +s` |
| `chroot_deny_mknod` | `0x8091e554` | `mknod` |
| `chroot_restrict_nice` | `0x8091e558` | `setpriority`/nice |
| `chroot_caps` | `0x8091e55c` | capacidades (`CAP_SYS_ADMIN`, `CAP_SYSLOG`…) — `dmesg` volta |
| `chroot_deny_bad_rename` | `0x8091e560` | `rename` para fora |
| `chroot_deny_sysctl` | `0x8091e564` | libera o gate de sysctl (o write em si continua bloqueado por `grsec_lock=1`) |

Ficam **ligados** por padrão: `chroot_deny_fchdir` (`0x8091e53c`),
`chroot_deny_pivot` (`0x8091e548`), `tpe`/`tpe_restrict_all`, `grsec_lock`
(`0x8091e574`), `dmesg`, `linking_restrictions`, `deter_bruteforce`,
`fifo_restrictions`, `rwxmap_logging`.

### 2.1 `grsec_lock` é opcional (e vale a pena)

`grsec_lock=1` não impede as escritas de memória — só bloqueia o caminho
**sysctl** (`echo` em `/proc/sys/kernel/grsecurity/*`). Desligá-lo custa **uma**
escrita (`0x8091e574 ← 0`) e libera todo o resto por sysctl, **sem mais
corridas**:

```sh
/tmp/srpatch w 0x8091e574 0
cat /proc/sys/kernel/grsecurity/grsec_lock          # 0
echo 0 > /proc/sys/kernel/grsecurity/chroot_deny_fchdir
echo 0 > /proc/sys/kernel/grsecurity/chroot_deny_pivot
```

Testado no H536X em 2026-11-16: a primeira corrida pode não completar (sem
crash, valor fica 1); a segunda aplica. Depois do lock=0, `echo` num flag
(com `chroot_deny_sysctl=0` e `chroot_caps=0`) retorna 0 — dá para terminar o
conjunto inteiro com **1 corrida** em vez de N. Custo: grsec destravado até o
reboot (qualquer root pode mexer) e a Roku pode reafirmar o lock em algum boot
(não observado).

## 3. Como aplicar

O binário é [`exploit/srpatch.c`](../exploit/srpatch.c) (estático ARMv7):

```sh
TC=/caminho/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf
$TC-gcc -O2 -static -no-pie -o srpatch exploit/srpatch.c
```

Leve para a TV (o Miragem já tem esse caminho) e use **um passo por vez**:

```sh
/tmp/srpatch status                 # lê os valores (sysctl; sem escrita)
/tmp/srpatch step chroot_caps       # 0x8091e55c: 1 -> 0  (dmesg volta)
/tmp/srpatch step chroot_deny_mount # 0x8091e538: 1 -> 0  (mount funciona)
/tmp/srpatch step chroot_deny_sysctl
/tmp/srpatch step chroot_deny_chmod
/tmp/srpatch step chroot_deny_chroot
/tmp/srpatch step chroot_deny_mknod --no-prim
/tmp/srpatch w 0x8091e534 0         # unix
/tmp/srpatch w 0x8091e540 0         # shmat
/tmp/srpatch w 0x8091e530 0         # /proc completo
/tmp/srpatch restore                # volta o que foi salvo (ou reboot)
```

Regras aprendidas na prática:

- **uma variável por corrida**; nunca em lote;
- **não use leitura pela primitiva** (`check`/`step` com pré-leitura) para
  validar: a primitiva escreve **duas** palavras — `*(alvo)=valor` **e**
  `*(valor)=alvo-4`. A “leitura” acaba corrompendo o vizinho (`alvo-4`).
  Valide pelo **sysctl** (`/proc/sys/kernel/grsecurity/<nome>`) e pelo efeito;
- escrita com `valor=0` faz só a primeira palavra (segura);
- `grsec_lock=1` impede `echo` em `/proc/sys/kernel/grsecurity/*`, mas as
  escritas de memória continuam valendo. Se quiser o caminho sysctl, desligue
  o lock primeiro (uma escrita) — veja §2.1;
- se a TV reiniciar, pare e reporte o último passo; não repita o endereço.

## 4. O que passa a funcionar (medido)

```
mount -t tmpfs ...   0        umount 0
mount -t proc ...    0        /proc = 337 pids, /proc/1/comm = init
dmesg / klogctl      ok       (CAP_SYSLOG restaurado)
chmod 4755           0
mknod c 1 3          0
chroot               ok
```

## 5. Portar para outro kernel (superroot é OBRIGATÓRIO junto com o root)

O `srpatch` usa os mesmos endereços absolutos do GhostLock — então **portar o
GhostLock agora é duas coisas obrigatórias** (um port só é completo e válido
com as duas):

1. os offsets do `task_struct`/`cred`/`fs` (root);
2. os endereços das flags do **grsec** (superroot), que mudam por build —
   incluindo `grsec_lock` e a base do bloco, com evidência. Superroot não é
   opcional: o Miragem precisa dele para o bootstrap multi-app/NDK (`mount`,
   `/proc` completo etc.) e o gerenciador recusa alvos sem `superroot`
   (§1.1).

Como achar no kernel novo (sem KASLR):

- o **autoport** `tools/fallback_kernel.py` já procura a `ctl_table` do
  grsecurity (`proc_dointvec_secure`), localiza `grsec_block`/`grsec_lock` e
  deriva os offsets das flags por disassembly Thumb-2/leitura de dados; o que
  não for seguro fica `TODO` no `port-report.json`/`kernels.generated.json`
  (`--superroot-verified`/`--lock-optional` registram o que foi validado na
  TV; `python3 tools/test_fallback_kernel.py` testa as peças leves);
- manualmente: localize a `ctl_table` do grsecurity (entradas de `0x24`,
  nomes `chroot_*`, handler `proc_dointvec_secure`);
- confirme com `grsecurity_init` (as stores de `1`/`100` no boot);
- confirme os xrefs: `gr_handle_chroot_mount`, `gr_handle_chroot_sysctl`,
  `gr_chroot_is_capable` (máscara `GR_CHROOT_CAPS`), etc.;
- preencha o bloco `superroot` em [`kernels.json`](../kernels.json) com os
  endereços/offsets e teste **um por um** numa TV própria.

Sem os endereços do bloco grsec, o root funciona e o superroot não — o port é
inválido e o gerenciador bloqueia (`ok:false`, `mode:"blocked"`). Um endereço
errado pode derrubar a TV (a corrida já é instável por si).

## 6. Integração no gerenciador (implementada)

O `miragemd` (porta 8090) expõe:

| Rota | O que faz |
|---|---|
| `GET /api/superroot` | `{ok, active, findtask, lock, pids, pid1, binary, path}` |
| `POST /api/superroot/apply/lock/<addr>` | **rápido**: 3 corridas (lock, caps, gate de sysctl) e o resto por `echo`; `<addr>` é o `grsec_lock` do alvo (vem do `kernels.json`) |
| `POST /api/superroot/apply/races` | **uma corrida por flag** (não usa o lock) |
| `POST /api/superroot/restore` | volta as flags via sysctl (ordem: caps/sysctl por último) |
| `GET /api/zipapp` | status do app custom (slot, ZIP preparado, bind, cache, app ativo) |
| `POST /api/zipapp/apply/<slot>` | aplica o ZIP preparado (bind + cache + kill seletivo + ECP) |
| `POST /api/zipapp/restore/<slot>` | remove bind/mount e devolve o cache original |
| `GET /api/dlna` | status do DLNA no 2213 (manifesto, bind, app) |
| `POST /api/dlna/apply` | liga o DLNA (`usbonly=0` + cold start seletivo) |
| `POST /api/dlna/restore` | volta o manifesto USB-only e relança o app |

Todos são idempotentes (pulam flags que já estão em 0) e devolvem o status
atualizado. O app só habilita o modo rápido se o alvo declarar
`superroot.lock_optional: true` em `kernels.json` (e usa o endereço
`superroot.grsec_lock`); sem isso, ele oferece só “por corridas”. O app tem a seção **Superroot** em *Ajustes* (`app/manager.html`,
PT/EN/ES) com os três botões e o aviso de reboot.

Pré-requisito: `srpatch` na TV. O script **`tools/install_manager.sh`** faz
tudo depois do root:

```sh
ROKU_HOST=<ip-da-tv> bash tools/install_manager.sh
```

Ele envia `tools/miragemd.arm` + `payload/<alvo>/srpatch`, instala em
`/tmp/miragem/`, **persiste o srpatch em `/nvram/miragem/srpatch`** (sobrevive
ao reboot), envia o `app/manager.html` para `/tmp/miragem/www/index.html`
(UI em `127.0.0.1:8090`), instala `mqfd`, `ecp` e os helpers de runtime,
sobe o relay do PC e reinicia o gerenciador. O `miragemd` no start (e
`POST /api/superroot/install`) restaura `/tmp/srpatch` a partir do `/nvram` —
então depois de um reboot o botão continua funcionando sem reenvio.

Sem o binário, a API responde `binary:false` e o app mostra “srpatch ausente”.

## 6.1 Persistir o estado (importante)

A patch e o `srpatch` vivem em `/tmp` (some no reboot). Guarde **fora de
`/tmp`** (no PC, em disco):

- o binário testado e o `srpatch.c` (com sha256);
- um `STATE.json` com flag → endereço → valor atual (e o default de boot);
- um script de reaplicação em ordem, uma escrita por linha, com `--check`
  (só lê os sysctls e compara) antes de reaplicar depois de re-rootar.

## 6.2 App custom (ZIP) e DLNA (por sessão)

Com root + superroot, o gerenciador também aplica um **app BrightScript
próprio** num slot ZIP/FUSE já lançável (ex.: **2213**) e liga o **DLNA** do
USB Media Player. Nada é gravado em `/plugins`, `/nvram`, rootfs ou flash:
tudo é bind/mount + cache em tmpfs e volta no `restore`/reboot.

### App custom (ZIP)

```sh
# PC: prepara o ZIP (manifest original do slot preservado) e envia
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh push 2213 tools/zipapp_sample \
  --beacon "http://192.168.1.2:8901/zipapp/beacon?slot=2213"
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh apply 2213
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh status 2213
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh restore 2213
```

O `push` pega o pacote original do slot (`/plugins/<slot>.zip`, ou o `pkg:`
instalado), **sobrepõe** o diretório/zip informado, restaura o `manifest`
original (token/permissoes do slot) e envia `tools/mqfd.arm`, `tools/ecp.arm`,
os helpers e o ZIP para `/tmp/miragem/` pela porta 2323 (`tvput`).

Na TV, o helper (`/tmp/miragem/zipapp_apply.sh`) faz:

1. `ZipMountServer` monta o ZIP como FUSE (mqueue dos fds 4/5, via `mqfd`);
2. `mount --bind <mount> /tmp/plugin/<dir>/pkg:` (montar direto no `pkg:` é
   no-op);
3. apaga `/var/cache/cachefs/nopersist/mod_cache/<slot>.{mod,ccc}` (sem isso o
   bytecode antigo é reusado e o ZIP nem é lido);
4. `SIGKILL` **somente** no `SdkLauncher` do app (cgroup
   `memory:/plugins/<pid>`; o launcher spare tem `memory:/` e fica vivo);
5. relança pelo ECP (`POST /launch/<slot>`) com `tools/ecp.arm`.

> **ECP e loopback:** neste build (15.0.4.5537) o ECP responde
> `403 ECP is not allowed from loopback address` a pedidos feitos pela própria
> TV, mesmo indo para o IP da LAN. Por isso o helper tenta
> `127.0.0.1:8060` e, se falhar, usa o **relay** do PC
> (`tools/ecp_relay.py`, porta 8092), cujo IP fica em
> `/tmp/miragem/ecp_relay`. O `tools/zipapp.sh push|relay-bg` e o
> `tools/install_manager.sh` sobem esse relay e gravam o endereço. Em builds
> em que o ECP aceita loopback, o relay não é usado.

O `restore` mata a instância do app, remove o bind e o mount FUSE, devolve
`mod_cache` **byte a byte** (backup em `/tmp/miragem/zipapp/backup/<slot>/`) e
relança o app stock. O `status` informa `staged`, `applied`, `bound`,
`mounted`, `cache`, `app_pid` e `active_app`.

Limites: só **slots ZIP/FUSE já registrados no boot e lançáveis pelo ECP**
(novo id em runtime dá 404); o `manifest` precisa existir (`--manifest` para
casos especiais); o kill é **um** `SdkLauncher` por vez; e a reversibilidade é
de sessão (reboot volta ao stock). O `ZipMountServer` só abre ZIPs dentro de
`/tmp/rsgPlugins` (o helper copia o ZIP para lá e usa um mountpoint novo a
cada apply, porque o servidor devolve `result:true` sem remontar o mesmo
caminho). No restore, o cache original volta byte a byte e os mounts são
removidos. Se o **DLNA** estiver ligado, o `apply`/`restore` do ZIP remove o
bind de `pkg:/manifest` antes de desmontar o `pkg:` (senão o `umount` falha
com `EBUSY`); reaplique o DLNA depois, se quiser.

### DLNA (USB Media Player)

```sh
ROKU_HOST=192.168.1.100 bash tools/zipapp.sh dlna status|apply|restore
# equivalente: tools/rmp_dlna.sh status|apply|restore
```

O `apply` descompacta `/plugins/2213.zip` em `/tmp/miragem/dlna`, troca
`usbonly=1` → `0`, faz bind do manifesto sobre `pkg:/manifest` e faz cold
start **só** do app (kill seletivo + ECP), sem matar todos os `SdkLauncher`.
O `restore` remove o bind e relança o app USB-only. Detalhes em
[`RMP-DLNA.md`](RMP-DLNA.md).

### UI e API

No gerenciador, seção **Superroot** em *Ajustes*, os blocos **Sessão
(runtime)** mostram “App custom (ZIP)” e “DLNA (USB Media Player)” com
Apply/Restore (o Apply do ZIP só habilita se houver ZIP preparado; sem isso a
dica manda usar `tools/zipapp.sh push`). As rotas estão na tabela do §6.

O `tools/install_manager.sh` instala também `mqfd`, `ecp` e os dois helpers em
`/tmp/miragem/`. Sem os helpers, as rotas respondem `helper:false`.

## 7. Aviso

Desligar o grsecurity reduz a proteção do aparelho — use só na **sua** TV,
para pesquisa. Nada disso persiste no boot (o root persistente V2 opcional é
uma automação separada que reaplica o superroot a cada boot na H536X
15.0.4.5537 e 15.3.4.2402 — Miragem v1.1.1/Studio 1.1.1, app Roku 1.2.10; ver
[`PERSISTENCE.md`](PERSISTENCE.md)) e nada é redistribuído.
