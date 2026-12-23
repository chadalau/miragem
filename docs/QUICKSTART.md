# Guia rápido — do zero ao root (v1.1.1)

Este é o caminho curto. O Miragem tem **dois fluxos** que convergem para o
mesmo estado na TV (**root + superroot**, gerenciador `miragemd` na **8090**,
**SSH/SCP/SFTP na 22** e shell legado na **2222**):

| Caminho | Para quem | Requer | Como o root sobe |
|---|---|---|---|
| **A. Miragem Studio + app Roku `miragem-roku.zip`** (ParseJSON UAF, sem Ginga) | TVs com **dev mode/sideload** (mesmo fora do Brasil ou sem Ginga) | TV no **Roku OS 15.0.4**, dev mode ativo, portal dev na **80** (Digest) com **senha definida por você**, **Control by mobile apps = Enabled** (ECP; separado do dev mode/portal), PC/Android na mesma LAN | O app `Miragem 1.2.10` no slot `dev` executa o ParseJSON UAF com descoberta dinâmica em runtime e aplica root/superroot |
| **B. Ginga/DTV Play** (preservado) | TVs com **Ginga / ISDB-Tb** (Brasil), inclusive **sem** dev mode | TV no **Roku OS 15.0.4** com Ginga, PC Linux com Python 3 na mesma LAN (pendrive FAT32 opcional) | App Ginga/DTV Play (USB ou `/installer`) + servidores no PC (`gx_bind.rld` conecta de volta no PC) |

> **Requisitos comuns:** Roku OS **15.0.4** (verificado no H536X / Philco
> PTV24G5YR2CP, build `15.0.4.5537` `G1G.04E05537A`, kernel Linux 4.9.118
> ARMv7). **Não atualize para 16.0.** O root/superroot valem **por boot**
> (nada de flash/MTD/U-Boot/update). O kernel precisa casar com `kernels.json`;
> em kernel/build desconhecido o app não roda o GhostLock e sobe o fallback
> **uid 501** (`u501sh` 2223) para o PC coletar/portar com
> `tools/fallback_kernel.py` (veja `docs/PORTING.md`).

> **Duas senhas diferentes, não confunda:**
> - **Senha do portal dev (Digest, porta 80):** é a senha que **você** definiu
>   no modo desenvolvedor da TV. **Não existe senha padrão** no Miragem Studio,
>   nos scripts nem na documentação: o campo começa **vazio e é obrigatório**
>   para conectar/instalar (fica salvo só no aparelho do usuário; no teste
>   read-only use `--password '<senha>'` ou `ROKU_PORTAL_PASS=...`).
> - **Senha root do SSH (porta 22):** default **`miragem`** (fraca), criada
>   pelo `install_manager.sh`/`ssh_setup.sh`; troque com
>   `ssh_setup.sh --password` ou `sh /nvram/miragem/ssh/start.sh --set-password`.

> **Controle por apps móveis (ECP) — não confunda com dev mode/portal Digest:**
> na TV, ative **Settings → System → Advanced system settings → Control by
> mobile apps → Network access → Enabled** (em versões/aparelhos antigos:
> **External control → Network access → Enabled/Default**; alguns modelos:
> **Mobile app control**; na TV em português, os nomes equivalentes são
> Configurações → Sistema → Configurações avançadas do sistema → Controle por
> aplicativos móveis → Acesso à rede → Ativado). Em `Limited`/`Default`/
> `Disabled`, a TV pode responder **HTTP 403** em `GET /query/apps` e rejeitar
> `keypress`/`launch`/`query/icon` ECP, mesmo com `GET /query/device-info`
> respondendo. O `POST /plugin_install` (portal Digest, porta 80) é separado e
> pode continuar funcionando; mas o Studio não consegue listar/confirmar apps
> nem usar o controle remoto/launch ECP até ativar essa opção.

## 0. Resumo em 30 segundos

**Caminho A — Miragem Studio + app Roku (dev mode/sideload):**
1. Na TV: ative o **dev mode**, defina a **senha do portal dev** (você vai
   digitá-la no Studio) e ative **Settings → System → Advanced system settings
   → Control by mobile apps → Network access → Enabled** (evita HTTP 403 em
   `/query/apps` e falhas de keypress/launch ECP; é separado do dev mode/portal
   Digest).
2. No PC/Android: abra o **Miragem Studio 1.1.1** (downloads da release `v1.1.1`
   abaixo). Na **primeira vez** ele abre o **assistente guiado** (dev mode/portal
   + controle por apps móveis → IP/senha → instalar/atualizar app → checar
   suporte → root/Manager); nas vezes seguintes pede só IP + senha e abre o
   **Manager** (há o botão **Refazer passo a passo**).
3. O assistente conecta pelo IP ou scan LAN, digita a senha do portal (campo
   vazio/obrigatório; o Studio não tem senha padrão), envia o ZIP ao portal
   (`POST /plugin_install` com Digest), confere `/query/apps` e instala/atualiza
   o `miragem-roku.zip` embutido (1.2.10) no slot `dev`; também detecta novas
   versões do app/Studio. Se `/query/apps` responder HTTP 403, o Studio mostra
   um card/aviso acionável e não bloqueia o fluxo: o portal Digest pode
   continuar funcionando, mas confirmação/lista de apps e launch/keypress ECP
   podem falhar até ativar **Control by mobile apps** (ou abra o app Miragem
   manualmente na TV).
4. Se a TV for suportada, o Studio orienta a **abrir o app Miragem na TV e
   apertar o botão de root** (ParseJSON UAF, sem Ginga) e acompanha até
   `root=true`/manager 8090. Em kernel ainda não validado, o Studio explica que
   o Miragem funciona via **uid 501**, coleta o kernel/autoport com segurança
   (`u501sh` 2223, MTD read-only) e, com os offsets/superroot derivados,
   **gera o payload runtime-config e tenta o root** (aviso de risco de panic em
   kernel novo; se falhar, salva `test-result.json` e abre issue de teste —
   veja `docs/TESTERS.md`).
5. Pronto: use o **Manager dentro do Studio** ou o próprio app na TV (abas
   **Início, Sistema, Controle, Loja, Ajustes**) ou o SSH no PC
   (`ROKU_HOST=<tv> ./tools/tvsh`).

**Caminho B — Ginga (USB ou instalador HTTPS + PC):**
1. No PC: `tools/start_servers.sh` no ar (serve `agent8.rld`, `gx_bind.rld`,
   `rootagent7`, `miragemd.arm`).
2. Na TV: abra o instalador (USB gerado pelo `/gerador` ou `/installer` via
   HTTPS), digite o **IP do PC**, aperte **Instalar**.
3. O agente `uid=500` busca o `gx_bind.rld` no PC (porta 47190); o GhostLock
   vira root; o shell legado sobe na **2222** e o `install_manager.sh` sobe o
   Dropbear SSH/SCP/SFTP na **22** e o `miragemd` na **8090**.

---

## 1. Release v1.1.1 — onde baixar cada coisa

Release: <https://github.com/teogabrielofc/miragem/releases/tag/v1.1.1>
(fallback: <https://github.com/teogabrielofc/miragem/releases/latest>)

| Arquivo | Link direto (v1.1.1) | O que é |
|---|---|---|
| **App Roku** | [`miragem-roku.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/miragem-roku.zip) | app Roku `Miragem 1.2.10` (instalador ParseJSON UAF/Ginga + manager + Loja; Ajustes com root persistente V2); **não** é o Studio nem o pacote USB do Ginga. 3.472.635 B, md5 `aeb6d1dac24385f7469560eab2583996` (o Studio já traz cópia embutida) |
| **Miragem Studio — Windows (instalador)** | [`Miragem-Studio-1.1.1-win-x64.exe`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-win-x64.exe) | instalador NSIS (PC) — 126.352.102 B |
| **Miragem Studio — Windows (portátil)** | [`Miragem-Studio-1.1.1-win-x64-portable.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-win-x64-portable.zip) | ZIP portátil da pasta `win-unpacked` (PC) — 163.967.927 B |
| **Android APK / builds desktop (Linux/macOS)** | workflow [`studio-android.yml`](https://github.com/teogabrielofc/miragem/actions/workflows/studio-android.yml) e [`studio-desktop.yml`](https://github.com/teogabrielofc/miragem/actions/workflows/studio-desktop.yml) | APK debug é gerado no GitHub Actions (`assembleDebug`); builds Linux/macOS também saem dos workflows/releases (nomes dos artefatos do Actions podem variar) |
| **Pacote USB do fluxo Ginga** | `/gerador` do site ou `site/index.html` | gerador local no navegador (não é download da release; monta `miragem-usb.zip` com `MANIFEST` da TV) |

Se algum link da release divergir, confira a página da release/`CHANGELOG.md`;
`miragem-roku.zip` é o **app Roku**, o **Miragem Studio** é o app de PC/celular
e o fluxo **Ginga** continua no pacote USB/instalador.

## 2. Caminho A — Miragem Studio + `miragem-roku.zip` (ParseJSON UAF, sem Ginga)

### 2.1 Na TV: dev mode, senha do portal e controle por apps móveis

1. Ative o **modo desenvolvedor** na sua TV (o gate real é nativo no LinkDB,
   `Developer/Agree` + `Developer/Installer`; veja `docs/RE.md` §3) e deixe o
   **portal de desenvolvimento** respondendo na porta **80** (Digest, realm
   `rokudev`).
2. Defina/lembre a **senha do portal dev**: ela é sua, definida no dev mode.
   O Miragem **não tem senha padrão** e não tenta adivinhar senha; o Studio
   pede o campo preenchido.
3. Ative **Settings → System → Advanced system settings → Control by mobile
   apps → Network access → Enabled** (em versões/aparelhos antigos:
   **External control → Network access → Enabled/Default**; alguns modelos:
   **Mobile app control**; na TV em português: Configurações → Sistema →
   Configurações avançadas do sistema → Controle por aplicativos móveis →
   Acesso à rede → Ativado). Isso libera o **ECP** (`/query/apps`, `keypress`,
   `launch`) e é **separado** do dev mode e da senha do portal Digest. Sem
   isso, `/query/apps` pode responder **HTTP 403** (veja §2.2 e §3.8);
   `GET /query/device-info` normalmente continua respondendo.
4. TV e PC/celular na **mesma rede**, sem isolamento de clientes (AP
   isolation)/firewall bloqueando 80/8060/8090/22/2223.

### 2.2 No Studio (PC Electron ou Android Capacitor)

Baixe o Studio da release `v1.1.1` (Windows `.exe` ou portátil; Android pelo
workflow `studio-android.yml`) ou rode do código (`cd studio && npm ci &&
node scripts/prepare-web.mjs && npm start`; testes: `npm test`). Mais detalhes
em `docs/STUDIO.md` e `studio/README.md`.

1. Abra o Studio e conecte a TV pelo IP ou pelo **scan LAN** (`8060`/`8090`).
   O Studio mostra ECP/device-info, dev mode, **controle por apps móveis/ECP
   (`/query/apps`)**, portal Digest, manager/superroot, SSH/shells e o app
   Miragem no slot `dev` (serial/device-id mascarados). Se `/query/apps`
   responder 403, aparece um card/aviso com o caminho para ativar
   **Control by mobile apps** na TV.
2. Informe a **senha do portal dev** no campo (ele inicia **vazio**; é
   obrigatório para conectar/instalar e fica salvo só no `localStorage` do seu
   aparelho — não há senha padrão/hardcoded). Sem senha o portal é apenas
   sondado sem Digest e aparece aviso/`needsPassword`.
3. Em **Instalar Miragem**, escolha o ZIP embutido (`miragem-roku.zip` 1.2.10)
   ou selecione um ZIP local/baixe o `miragem-roku.zip` da release. Dá para
   rodar **dry-run** antes: ele testa o Digest (GET autenticado) e monta o
   multipart em memória **sem enviar o ZIP**.
4. Instale: o Studio faz `POST /plugin_install` multipart (`mysubmit=Install` +
   `archive=miragem-roku.zip`, `Content-Type: application/zip`) com
   `Authorization: Digest`, classifica a resposta (`Application Received`,
   `Invalid action`, `Install Failure: Compilation Failed`, `Check for
   Update`), confirma `/query/apps` (`id=dev`), chama `POST /launch/dev` e faz
   poll de `/api/status` até `root=true`. Se `/query/apps` responder **HTTP
   403**, o portal Digest/instalação pode ter funcionado (são separados), mas o
   Studio avisa que não consegue confirmar/listar apps nem usar `keypress`/
   `launch` ECP até ativar **Control by mobile apps → Network access →
   Enabled**; como fallback, abra o app `Miragem` manualmente na TV.
5. Na TV, o app `Miragem 1.2.10` executa a **descoberta dinâmica em runtime**
   (`discovery_class.json` → `discovery_split.json` → base ELF do
   `libBrightScript` → GOT `strtod` → libc `system` via `DT_GNU_HASH`;
   `brightscript_targets.json` é opcional/fallback), sobe o shell uid 501,
   confere kernel/build contra `kernels.json` e então roda o GhostLock
   (`gx_bind_soft esc`) + `after_root.sh` (superroot, `miragemd` 8090, Dropbear
   22, `bindsh` 2222). Com root o app abre o manager.

**Alternativa manual (do repo, sem Studio):** para reempacotar o app e instalar
pelo portal, use as ferramentas do repositório (o caminho normal do usuário é
o Studio):

```sh
python3 tools/build_parsejson_app.py --no-compile   # reempacota apps/miragem-roku/dist/miragem-roku.zip
python3 ../brightscript-re/tvtest/install_dev_app.py apps/miragem-roku/dist/miragem-roku.zip
curl -X POST http://<tv>:8060/launch/dev
```

### 2.3 O app Roku na TV (`Miragem 1.2.10`)

- **Abas:** `Início · Sistema · Controle · Loja · Ajustes` (**sem Tweaks**).
- **Loja de apps:** lê o catálogo do GitHub
  `https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`
  (sem IP local/default), mostra metadados/avisos, escolhe slot livre/automático
  (`dev`/protegidos/`used_by` omitidos) e **instala/remove de verdade** pelo
  manager (`AsyncGetToFile`/`AsyncPostFromFile` → `/api/store/package/<id>` →
  `/api/apps/install/<id>` / `/api/apps/remove/<id>`). O gerenciador precisa
  dos helpers `patchtool`/`pluglist` (e opcionalmente `procwrite`/`ptraceput`)
  em `/tmp/miragem/bin` ou `/nvram/miragem/bin`; `tools/install_manager.sh` os
  envia. Sem eles o app mostra o erro claro no modal.
- **Idioma automático da TV:** `roDeviceInfo.GetCurrentLocale()` → locale que
  começa com `pt` usa **Português**; qualquer outro usa **Inglês**. Em
  *Ajustes → Idioma / Language* dá para alternar `AUTO → PT → EN → AUTO`
  (override salvo em `langMode`; o `lang` antigo do registry é ignorado).
- **Identidade/logo:** `make_assets.py` regenerou `logo.png`, fundos, ícones e
  splash com a fonte **Parisienne** e a paleta do Miragem (sem os textos/ícones
  antigos).
- **Kernel desconhecido:** o app **não roda GhostLock**; sobe `/tmp/appx/u501sh
  2223` e mostra o fallback. No PC, colete/sonde com:

```sh
python3 tools/fallback_kernel.py --host <tv> --port 2223 \
  --scan-mtd Firmware --out <dir> --target-id <id> --model '<modelo>' \
  --os-version '<os>' --build '<build>'
# dump completo read-only (opcional): --dump-mtd Firmware --analyze-dump
# testes leves das peças do autoport: python3 tools/test_fallback_kernel.py
```

No H536X 15.0.4.5537 o kernel em execução está em `Firmware` (AImage →
uImage gzip em `0x4598140`, 4,36 MB lidos em ~7,2 s via uid 501, somente
leitura) e casa exato com `kernels.json` (`h536x-15.0.4.5537`). A **Semp
S42R** (`update.roku.tcl.roku`) foi analisada offline (AES/TAR → kernels
4.9.118) com offsets/superroot derivados, mas **não validada em TV** e com
`os`/modelo/KASLR em `TODO`; veja `docs/PORTING.md` e
`brightscript-re/KERNEL-AUTOPORT-CONT.md`.

### 2.4 Teste read-only e SSH depois do root

Teste somente leitura do Studio (não instala, não envia launch/teclas/root/
reboot):

```sh
cd studio
node scripts/test-tv.mjs --host <tv> --password '<senha-do-portal-dev>'
# ou: ROKU_PORTAL_PASS='<senha-do-portal-dev>' node scripts/test-tv.mjs --host <tv>
# sem senha: o teste pula o Digest/portal e avisa no relatório (segue ECP/manager/portas)
```

Com root ativo no caminho A (ou B), o acesso do PC é igual:

```sh
ROKU_HOST=<tv> ./tools/tvsh                 # SSH/PTY na 22 (exit/Ctrl-D)
ssh root@<tv> 'id; uname -a'                # chave pública ou senha root (default: miragem)
scp arquivo.bin root@<tv>:/tmp/             # SCP/SFTP
ROKU_HOST=<tv> python3 tools/tvcmd.py 'id'
```

Gerente na TV: abra **Miragem** (`127.0.0.1:8090`) ou `/manager`; no PC use
`tools/tvsh`/`tvcmd.py`. Detalhes do SSH e troca de senha em `docs/SSH.md`.

---

## 3. Caminho B — Ginga/DTV Play (preservado: USB ou instalador + PC)

### 3.1 Requisitos

- TV Roku com **Ginga/DTV Play** (ISDB-Tb; Brasil), OS **15.0.4** (verificado
  H536X/PTV24G5YR2CP). **Não precisa de dev mode**.
- PC Linux com Python 3 na mesma LAN (o `gx_bind.rld` é compilado com o IP do
  PC e conecta de volta nele).
- Pendrive FAT32 opcional para o caminho USB.

### 3.2 Quem puxa o quê (a parte que confunde)

A TV **não** baixa o exploit sozinha da internet: ela busca no **seu PC**, na
LAN. O PC só fica ouvindo e manda os comandos.

| # | Quem inicia | Para | Porta | O que trafega |
|---|---|---|---|---|
| 1 | TV (estágio V8 do instalador) | PC | **47127** | `agent8.rld` — agente `uid=500` |
| 2 | agente `uid=500` | PC | **47140** | conexão; o PC responde `fetch 47190 /tmp/gx_bind.rld` |
| 3 | agente `uid=500` | PC | **47190** | `gx_bind.rld` (GhostLock) |
| 4 | `gx_bind` (já root) | PC | **47192** | `rootagent7` (agente root) |
| 5 | agente root | TV | **2222** | shell root legado (`bindsh`, fallback) |
| 6 | `miragemd` | TV | **8090** | gerenciador local |
| 7 | (opcional) instalar o gerenciador | PC | **47193** | `miragemd.arm` |
| 8 | Dropbear (após root) | TV | **22** | SSH/SCP/SFTP (chave pública ou senha root default `miragem`; troque!) |

**Por que o IP do PC importa em dois lugares:**

- o shellcode do estágio 1 tem o IPv4 do PC embutido em 4 bytes; o instalador
  troca pelo IP digitado (`192.168.1.2` = `c0a80102` no HTML publicado);
- o `gx_bind.rld` é compilado com `HOST_IP`; o publicado usa
  `255.255.255.255` e recebe o IP na hora (`/api/payload?...&ip=` ou
  `start_servers.sh`).

IP errado = o `uid=500` tenta conectar num endereço que não existe e a
instalação para em “não confirmei o root”.

### 3.3 No PC — preparar (uma vez)

```sh
git clone <seu-repo> miragem && cd miragem

# toolchain ARM (musl) — ajuste o caminho do seu
TC=/caminho/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf
PC=192.168.1.2          # IP do PC na LAN (o mesmo que vai no instalador)

# agente uid=500 (conecta na 47140) e agente root (bindsh 2222)
$TC-gcc -O2 -static -no-pie -DHOST_IP="\"$PC\"" -DHOST_PORT=47140 \
  -Wl,-Ttext-segment=0x20000000 -o agent8 exploit/rootagent.c
cp agent8 rootagent7
python3 exploit/pack.py agent8 agent8.rld

# GhostLock (opcional: o publicado já vem pronto)
$TC-gcc -O2 -static -no-pie -DHOST_IP="\"$PC\"" \
  -Wl,-Ttext-segment=0x10000 -o gx_bind exploit/gx_bind.c
python3 exploit/pack.py gx_bind gx_bind.rld

# gerenciador (o repo já traz tools/miragemd.arm pronto)
$TC-gcc -O2 -static -no-pie -o miragemd tools/miragemd.c
```

Coloque os artefatos no diretório de estado (padrão `/tmp/opencode`; use
`ROKU_STATE_DIR` para outro lugar):

```sh
mkdir -p ~/miragem-state && cp agent8.rld gx_bind.rld rootagent7 ~/miragem-state/
```

> Se você **já** tem um build que funcionou nesta TV, reuse esses arquivos —
> eles são o que importa. O `gx_bind` pode vir do site, personalizado pelo IP.

Descubra o IP do PC (se não souber):

```sh
ip route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p'
```

### 3.4 Subir os servidores

```sh
export ROKU_STATE_DIR=~/miragem-state
ROKU_TARGET=h536x-15.0.4.5537 \
ROKU_PC_IP=192.168.1.2 \
ROKU_HOST=192.168.1.100 \
  bash tools/start_servers.sh --force
```

O que deve aparecer:

```
=== Roku root: servidores (/home/vc/miragem-state) ===
alvo: h536x-15.0.4.5537 (.../payload/h536x-15.0.4.5537)
gx_bind: IP do PC = 192.168.1.2
porta 47127 -> .../agent8.rld (pid ...)
porta 47190 -> .../gx_bind.served.rld (pid ...)
porta 47192 -> .../rootagent7 (pid ...)
porta 47193 -> .../tools/miragemd.arm (pid ...)
porta 47140 -> auto_root.py (pid ...)
PRONTO: servidores no ar. Na TV: abra o instalador...
```

- `ROKU_PC_IP` é o IP que vai dentro do `gx_bind`; se omitir, o script detecta
  pela rota até a TV.
- `ROKU_TARGET` faz o script usar `payload/<id>/gx_bind.rld` (já com o
  placeholder) e substituir o IP na hora.
- Se a 2222 já estiver aberta, o script não reinicia o `auto_root`; ele também
  garante o SSH na 22 (`tools/ssh_setup.sh --ensure`) quando o root está no ar.

### 3.5 Na TV

**Caminho B1 — HTTPS** (se a TV abre a internet normalmente): no navegador da
TV, abra `https://<seu-dominio>/installer`. Dá para pré-preencher o IP:
`https://<seu-dominio>/installer?pc=192.168.1.2`.

**Caminho B2 — USB** (sempre funciona):
1. No PC, abra `/gerador` do site (ou `site/index.html`).
2. Na TV, com o pendrive, use **Carregamento rápido** em um canal com Ginga para
   a TV criar a pasta; leve o pendrive ao PC e envie o `MANIFEST` para o
   gerador; baixe o zip e extraia na raiz do pendrive.
3. Na TV: **Antena TV → app do Miragem**.

Na tela do instalador:
1. escolha o idioma (PT/EN/ES);
2. digite o **IP do PC** (o mesmo da seção 3.3/3.4) — sem IPv4 válido o botão
   não instala;
3. aperte **Instalar** (OK no controle);
4. se aparecer a checagem de Chrome/firmware, “tentar mesmo assim” só se
   souber o que está fazendo;
5. se o kernel não for confirmado, escolha o **modelo/alvo** na lista (H536X)
   e **Usar este payload**;
6. espere a linha virar **“Root ativo · shell na 2222 · gerenciador pronto”**
   (o `auto_root.py` roda o `install_manager.sh`, que instala o `miragemd` e
   sobe o Dropbear SSH/SCP/SFTP na porta 22).

### 3.6 Conferir

```sh
ROKU_HOST=192.168.1.100 ./tools/tvsh        # SSH/PTY (porta 22; exit/Ctrl-D)
ssh root@192.168.1.100 'id; uname -a'       # SSH direto (chave pública ou senha; default: miragem)
scp arquivo.bin root@192.168.1.100:/tmp/    # SCP/SFTP (pede senha se não houver chave)
curl -s http://192.168.1.100:8060/query/device-info | grep software-version
```

As ferramentas `tvcmd.py`/`tvput.py`/`tvget.py` usam SSH/SCP na porta 22 por
padrão (chave, sem prompt) e caem no protocolo legado 2222/2323 só se o SSH não
estiver de pé. Para login manual, `ssh`/`scp`/`sftp` aceitam a senha root
default **`miragem`**; troque com `ROKU_HOST=192.168.1.100 bash
tools/ssh_setup.sh --password 'novasenha'` (detalhes em `docs/SSH.md`).

Gerenciador: na TV, abra `/manager` (ou `127.0.0.1:8090`); no PC, use o
`tvsh`/`tvcmd.py` para o que precisar. Para instalar/atualizar o gerenciador e
o **srpatch** (superroot) de uma vez:

```sh
ROKU_HOST=192.168.1.100 bash tools/install_manager.sh
```

Ele também instala/atualiza o Dropbear SSH (porta 22), as chaves e a senha
root (default **`miragem`**; hash em `/nvram/miragem/ssh/shadow`) em
`/nvram/miragem/ssh`, deixa o srpatch em `/nvram/miragem/srpatch`
(persistente); o gerenciador restaura `/tmp/srpatch` no boot e o botão
Superroot (Ajustes) fica disponível.

### 3.7 Depois de reiniciar a TV

O root **não persiste** no fluxo padrão. A TV volta ao normal; o PC pode continuar com os
servidores no ar. Basta abrir o instalador e repetir o passo 3.5 (não precisa
recompilar nada): o `install_manager.sh` restaura o Dropbear de
`/nvram/miragem/ssh` e sobe o SSH na 22 de novo. No caminho A, reabra o app
`Miragem` no slot `dev` (ou reenvie/relance conforme o caso) e o app refaz a
descoberta/root; em ambos root/superroot são de sessão.

> **Opcional (Miragem v1.1.1 / app 1.2.10 / Studio 1.1.1):** o root persistente pós-boot V2 detecta o mecanismo de hook na TV (`S20nvram_sharedobject`/`SharedObjectNumPages`); **H536X 15.0.4.5537 é o único alvo validado em reboot real**, alvos derivados usam runtime-config/`target.env` estrito em modo experimental e `needs_port` quando faltam offsets. Restaura root/superroot/manager/SSH sem abrir o app; o **Miragem Privacy é reaplicado automaticamente no boot** (firewall/hosts continuam de sessão). Requer root/superroot iniciais, tem avisos/rollback e não reinicia sozinho — veja [`PERSISTENCE.md`](PERSISTENCE.md).

### 3.8 Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| botão não instala / “Informe o IP do PC” | campo vazio ou IPv4 inválido | digite `192.168.1.2` (sem espaços) |
| “não confirmei o root” | IP errado, porta fechada, firewall, `agent8`/`47140` errado | confira `ROKU_PC_IP`, `ss -lnt \| grep 471`, logs `srv_*.log`/`auto_root.log` |
| 47127 recebe conexão mas nada sobe | `agent8` não conecta na 47140 | compile com `-DHOST_PORT=47140` e confira o `auto_root.log` (“agent from…”) |
| root sobe mas o gerenciador não | `miragemd` não servido/instalado | veja a 47193 e o log; o repo já tem `tools/miragemd.arm` |
| TV não abre o site | DNS/HTTPS da TV | use o caminho USB (B2) ou o caminho A (Studio/ZIP dev) |
| Studio não instala / erro de senha | senha do portal vazia/errada | o campo é obrigatório e sem default; digite a senha definida no dev mode; use **dry-run** para testar o Digest |
| **`HTTP 403` em `/query/apps`** (ou keypress/launch ECP falham; `/query/device-info` responde) | **Control by mobile apps** desabilitado/limitado (`Disabled`/`Limited`/`Default`) — não é a senha do portal/dev mode | Na TV: **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (versões antigas: **External control → Network access → Enabled/Default**; alguns modelos: **Mobile app control**). Re-detecte. O `POST /plugin_install` (portal 80) é separado e pode continuar funcionando; se o launch ECP seguir bloqueado, abra o app Miragem manualmente na TV. |
| `ssh root@TV` recusa/“Permission denied” | senha errada ou chave não autorizada | senha default `miragem`; rode `ROKU_HOST=TV ROKU_SSH_KEY=... bash tools/ssh_setup.sh` (envia `~/.ssh/id_*.pub`) ou troque a senha com `--password` |
| SSH não sobe | porta 22 ocupada/binário ausente | `ROKU_HOST=TV bash tools/ssh_setup.sh` e veja `/tmp/miragem/ssh/dropbear.log`; o fallback 2222 continua |
| quer testar sem TV | — | o instalador Ginga abre no PC, mas o exploit só funciona no navegador da TV; o Studio tem modo dry-run/read-only |

## 4. Por que o PC no meio (e o que falta)

- **Caminho B (Ginga):** o estágio do navegador roda dentro do Chromium 104 da
  TV com `uid=500`, mas o binário nativo (GhostLock) ainda precisa ser entregue
  e controlado: o PC é quem serve os arquivos e dispara `fetch`/`run`. O
  **SSH/SCP/SFTP na TV** (`docs/SSH.md`) tira o PC do dia a dia depois do root;
  tirar o PC da etapa inicial do Ginga exige o `gx_bind` buscar o agente root
  por HTTPS (sem IP embutido) — próximo passo documentado em `docs/SITE.md` e
  `payload/README.md`.
- **Caminho A (ParseJSON UAF):** depois do sideload o app Roku é
  **self-contained** (não precisa dos servidores 471xx no instante do root):
  descobre endereços em runtime na própria TV e valida kernel contra
  `kernels.json`; em build desconhecida não executa GhostLock e abre o fallback
  uid 501 (2223) para o autoport no PC (`tools/fallback_kernel.py`).

## 5. Onde estão as ferramentas, docs e relatórios

| Item | Caminho |
|---|---|
| App portátil PC/Android (código, testes, `README`) | `studio/` (`studio/www`, `studio/electron`, `studio/android`, `studio/scripts/test-tv.mjs`) |
| App Roku unificado 1.2.10 | `apps/miragem-roku/` e `apps/miragem-roku/dist/miragem-roku.zip`; app de privacidade em repo próprio [github.com/teogabrielofc/miragem-privacy](https://github.com/teogabrielofc/miragem-privacy) (release v1.0.2, `docs/PRIVACY.md` aponta para lá); build em `tools/build_parsejson_app.py` |
| Servidores e ferramentas do PC (Ginga/SSH/manager/apps) | `tools/start_servers.sh`, `tools/auto_root.py`, `tools/install_manager.sh`, `tools/ssh_setup.sh`, `tools/apps.sh`, `tools/tvsh`, `tools/tvcmd.py`, `tools/tvput.py`, `tools/tvget.py` |
| Autoport/coleta de kernel (uid 501) | `tools/fallback_kernel.py`, `tools/test_fallback_kernel.py` (testes leves; `--help` lista `--scan-mtd`, `--dump-mtd`, `--analyze-dump`, `--update-roku`, `--kernel`, `--emit-json`) |
| Docs | `docs/QUICKSTART.md`, `docs/INSTALL.md`, `docs/STUDIO.md`, `docs/MIRAGEM-ROKU-APP.md`, `docs/PORTING.md`, `docs/KERNELS.md`, `docs/SUPERROOT.md`, `docs/SSH.md`, `docs/SITE.md`, `docs/RE.md` |
| Relatórios/evidências recentes | `brightscript-re/MIRAGEM-PORT-CONT.md`, `STUDIO-APP-CONT.md`, `KERNEL-AUTOPORT-CONT.md`, `ROKU-APP-STORE-FIX.md`, `STUDIO-1.0.5.md`, `STORE-SLOT-BUG.md`, `STORE-SLOT-BUG2.md`, `STORE-SLOT-BUG3.md`, `PRIVACY-APP.md`, `PRIVACY-LINKDB-PERSIST.md`; artefatos de autoport em `brightscript-re/fallback/{h536x-mtd-u501,semp-s42r-update}/`; screenshots da TV em `brightscript-re/roku-app-store-fix-shots/` |

---

## Quick guide (EN, short)

Miragem v1.1.1 has **two paths** that reach the same state (root + superroot,
manager 8090, SSH 22, shell 2222) on Roku OS **15.0.4** (verified on H536X /
PTV24G5YR2CP). **Do not update to 16.0**; by default the root does not survive a reboot (optional root persistence V2 on H536X 15.0.4.5537: Miragem v1.1.1 / Studio 1.1.1, see [`PERSISTENCE.md`](PERSISTENCE.md); app Roku 1.2.10 unchanged).

- **Path A — Miragem Studio + Roku app `miragem-roku.zip` (ParseJSON UAF, no
  Ginga):** works on TVs in developer mode (also outside Brazil / without
  Ginga). On the TV, also enable **Settings → System → Advanced system
  settings → Control by mobile apps → Network access → Enabled** (older
  versions: External control → Network access; some models: Mobile app
  control) — it is separate from dev mode/the Digest portal password; without
  it `/query/apps` may return **HTTP 403** and ECP keypress/launch may fail,
  while `/query/device-info` may still answer. `/plugin_install` (Digest portal
  on port 80) may keep working; enabling the setting fixes app confirmation/ECP
  and, if launch stays blocked, open the Miragem app manually on the TV.
  Download the Studio (`Miragem-Studio-1.1.1-win-x64.exe` or
  `-portable.zip`; Android APK via the `studio-android.yml` workflow) and
  `miragem-roku.zip` from release
  `https://github.com/teogabrielofc/miragem/releases/tag/v1.1.1`. On the TV,
  enable developer mode and set the **dev portal password** (user-defined; the
  Studio has **no built-in/default password** — the field starts empty and is
  required, stored only on the device). In the Studio, connect to the TV by IP
  or LAN scan, type the portal password, install `miragem-roku.zip` (embedded
  or selected; dry-run tests Digest without sending the ZIP). The app
  `Miragem 1.2.10` discovers the exploit addresses at runtime
  (`libBrightScript`/GOT `strtod`/libc `system`), checks kernel/build against
  `kernels.json`, applies GhostLock + superroot, starts manager 8090, SSH 22
  and shell 2222; its UI has 5 tabs (Home, System, Control, Store, Settings —
  no Tweaks), a GitHub store (`miragem-apps/index.json`; installs/removes via
  the manager helpers) and automatic TV language (locale starting with `pt` →
  PT, otherwise EN; manual AUTO/PT/EN override in Settings). Read-only TV test:
  `node studio/scripts/test-tv.mjs --host <tv> --password '<portal-pass>'` (or
  `ROKU_PORTAL_PASS`; without a password it skips the portal and stays
  read-only). Unknown kernel: no GhostLock; app starts `u501sh` 2223 and the PC
  collects/ports with `python3 tools/fallback_kernel.py --host <tv> --port
  2223 --scan-mtd Firmware --out DIR` (`tools/test_fallback_kernel.py` for
  light tests). Semp S42R is derived offline only and **not validated on TV**.
- **Path B — Ginga/DTV Play (preserved, Brazil/ISDB-Tb, no dev mode needed):**
  on a PC on the same LAN (Python 3), build `agent8`/`rootagent7` (and
  optionally `gx_bind`), then `ROKU_TARGET=h536x-15.0.4.5537
  ROKU_PC_IP=<pc-ip> ROKU_HOST=<tv-ip> bash tools/start_servers.sh`. On the TV
  open `/installer` (HTTPS) or the USB Ginga app, type the PC IP and press
  Install. The `uid=500` agent pulls `gx_bind.rld` from the PC on 47190;
  `gx_bind` pulls `rootagent7` on 47192; the legacy root shell listens on 2222
  and the manager on 8090. `install_manager.sh` starts Dropbear SSH/SCP/SFTP on
  22 (public-key auth or root password, default `miragem` — change it). See
  `docs/INSTALL.md`, `docs/SSH.md`, `docs/STUDIO.md`, `docs/PORTING.md` and
  `brightscript-re/` reports.
