> **Miragem Privacy ELF integrado (app 1.2.11):** o Privacy agora é ELF nativo (`tools/privacy/`, `miragem-privacy` 2.0.0) embutido em `bin/miragem-privacy`; ativação em **Ajustes → Miragem Privacy** via `GET/POST /api/privacy`; config `/nvram/miragem/autostart.conf` (allowlist root:root 0644); boot executa após root+superroot pelo `privacy_boot_autostart`; bundle rootpersist com 31 arquivos. O app Roku `miragem-privacy` separado e o script `privacy.sh` ficam legados/congelados. Ver [`PRIVACY.md`](PRIVACY.md).
>
# Instalação — Miragem v1.1.1 (ParseJSON UAF + Ginga/DTV Play)

Para o caminho mais curto, com os downloads e o resumo dos dois fluxos, veja
**[`QUICKSTART.md`](QUICKSTART.md)**.

O Miragem tem **dois caminhos** que convergem para o mesmo estado na TV
(**root + superroot**, `miragemd` na **8090**, SSH/SCP/SFTP na **22** e shell
legado na **2222**):

| Método | Entrypoint | Pré-requisitos | Quando usar |
|---|---|---|---|
| **ParseJSON UAF — app Roku `miragem-roku.zip` (`Miragem 1.2.10`)** | app Roku unificado no slot **`dev`** (dev mode/sideload pelo portal 80) — instalado pelo **Miragem Studio** (PC/Android) ou manualmente | Roku OS **15.0.4/15.3.4** (alvos H536X validados; outras builds precisam port/validação), dev mode/portal `:80` (Digest, **senha definida pelo usuário — sem padrão**), **`Control by mobile apps` = Enabled** (ECP; separado do dev mode/portal) e PC/Android na LAN (o Studio) | TVs com dev mode/sideload, **inclusive fora do Brasil ou sem Ginga**; depois do sideload o root é self-contained (não depende dos servidores 471xx) |
| **Ginga/DTV Play (preservado)** | app Ginga/DTV Play (USB em `ginga/installed/` / Antena TV) **ou** `/installer` no navegador + PC com `tools/start_servers.sh` (`auto_root.py`, `gx_bind.rld`, `rootagent7`) | TV com **Ginga/ISDB-Tb** (Brasil), PC Linux com Python 3 na mesma LAN; **não** precisa de dev mode | TVs com Ginga sem dev mode/sideload, ou escolha do usuário; o fluxo original continua igual |

O **objetivo do Miragem** é o mesmo nos dois caminhos (exceto o kernel, que é por
build): `kernels.json` guarda os offsets do GhostLock e o bloco obrigatório
`superroot`; o ParseJSON UAF descobre em runtime as classes/base ELF/GOT/libc
(`libBrightScript.so`/libc) e `brightscript_targets.json` virou
**opcional/fallback**. Quando o kernel/build **não casa** com `kernels.json`,
o app **não executa o GhostLock**: sobe o shell **uid 501** (`u501sh`, porta
**2223**) para o PC coletar/portar com `tools/fallback_kernel.py` (veja
`docs/PORTING.md`, `docs/KERNELS.md` e `docs/SUPERROOT.md`). Requisitos comuns:
Roku OS **15.0.4/15.3.4** e **16.0.4 build 853 no 3940X2/3940BR2**
(`stamp_mode=classic`); **não atualize outras TVs para 16.x** (remove a cadeia
de certificados usada pelo MITM/Ginga; outras builds 16.0.4 não foram
validadas); root/superroot são **por boot** e não há flash/MTD/U-Boot/update.
A H536X 15.3.4.2402 (`DDG.34E02402A`) foi validada com GhostLock v2
(`stamp_mode=v2`, `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`)
e root persistente V2 runtime-config/experimental em reboot real.

> **Duas senhas diferentes:** a **senha do portal dev** (Digest, porta 80) é
> definida por você no modo desenvolvedor da TV e **não tem valor padrão** no
> Miragem Studio, scripts ou docs (campo inicia vazio/obrigatório; teste
> read-only com `--password`/`ROKU_PORTAL_PASS`). A **senha root do SSH**
> (porta 22) tem default **`miragem`** (fraca) e deve ser trocada com
> `tools/ssh_setup.sh --password` ou `sh /nvram/miragem/ssh/start.sh
> --set-password` (só o hash SHA-512 fica em `/nvram/miragem/ssh/shadow`).

> **Controle por apps móveis (ECP) — separado do dev mode e do portal Digest:**
> na TV, ative **Settings → System → Advanced system settings → Control by
> mobile apps → Network access → Enabled** (em versões/aparelhos antigos:
> **External control → Network access → Enabled/Default**; alguns modelos:
> **Mobile app control**; na TV em português: Configurações → Sistema →
> Configurações avançadas do sistema → Controle por aplicativos móveis →
> Acesso à rede → Ativado). Sem isso (ou em `Limited`/`Default`/`Disabled`),
> o ECP pode responder **HTTP 403** em `/query/apps` e rejeitar `keypress`,
> `launch` e `query/icon`, mesmo com `GET /query/device-info` respondendo. O
> `POST /plugin_install` (portal Digest, porta 80) é separado e pode continuar
> funcionando, mas o Studio não lista/confirma apps nem usa o controle
> remoto/launch ECP até ativar a opção. Se o launch ECP ficar bloqueado, abra o
> app `Miragem` manualmente na TV.

---


> **Split GhostLock v1/v2 (app 1.2.10/Studio 1.1.1):** cada alvo em
> `kernels.json` tem `ghostlock_version` explícito. `1` = v1 legacy, **somente**
> H536X 15.0.4.5537 (`4.9.118`/`04E05537A`); `2` = GhostLock v2, **somente**
> alvos não-legacy como H536X 15.3.4.2402 (exige os 5 campos
> `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`). O
> `default_target`/default/latest é 15.3.4.2402, mas o app grava/instala o
> `target.env`/`target.json` do alvo casado por OS/build (15.0.4 sempre v1;
> 15.3.4 sempre v2) e a persistência escolhe `data/targets/<id>.env|json` pelo
> kernel/build real; qualquer mistura/ausência de campos é recusada.
>
> **Modelo específico (OS/build iguais não bastam; H000X sozinho não valida):**
> os alvos trazem `model_ids` (`H536X`, `PTV24G5YR2CP`) + `model_numbers`
> (`H536X`) + `model_names` (`PTV24G5YR2CP`) e `hw_models: ["H000X"]` apenas
> informativo — vários modelos Roku TV retornam `H000X` em `GetModel()`. O app
> confere `roDeviceInfo.GetModelDetails()/GetModelDisplayName()` + ECP
> `/query/device-info` pelo IP da TV (`model-number`/`model-name`) antes de usar
> alvo estático/legacy/offsets ou GhostLock. Modelo vazio/genérico/ambíguo, ECP
> 403/offline, TCL com `H000X` ou outro hardware (ex.: HW `G000X`/Element
> E450AC58R no mesmo Roku OS 15.0.4 build 5537) não casa H536X: o app avisa
> “modelo não validado / talvez compatível”, segue na descoberta dinâmica
> ParseJSON e coleta kernel (`uname -a`/`/proc/version`/`/etc/build-info`) via
> uid501, sem GhostLock/offsets estáticos até modelo específico+kernel+build
> casarem.

## 1. Release v1.1.1 — downloads e artefatos

Release: <https://github.com/teogabrielofc/miragem/releases/tag/v1.1.1>
(fallback: <https://github.com/teogabrielofc/miragem/releases/latest>)

| Item | Link direto (v1.1.1) / origem | Observação |
|---|---|---|
| **App Roku `miragem-roku.zip`** (`Miragem 1.2.10`) | <https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/miragem-roku.zip> | app Roku unificado (instalador ParseJSON UAF/Ginga + manager + Loja; Ajustes com root persistente V2); 3.472.635 B, md5 `aeb6d1dac24385f7469560eab2583996` (SHA256 `51a14e9d1a2724fef673e02d74d76374bc14165cfecf15b543895c32b0ca539c`); o Studio traz cópia embutida |
| **Miragem Studio 1.1.1 — Windows instalador** | <https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-win-x64.exe> | instalador NSIS (PC) — 126.352.102 B SHA256 `F49721DA7A89146351059F9E75D1C3767E7E4163DD43DE3E8E5C9CCB54CB98AE` |
| **Miragem Studio 1.1.1 — Windows portátil** | <https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-win-x64-portable.zip> | ZIP da pasta `win-unpacked` (PC) — 163.967.927 B SHA256 `BB8CA5512487999521E10CDC2B6F4C748B31D0250E834A7DDD8362D2CF76ABE0` |
| **Miragem Studio 1.1.1 — Android APK (debug)** | <https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-android-debug.apk> | APK gerado pelo workflow `studio-android.yml` |
| **Builds desktop Linux/macOS** | workflows [`studio-desktop.yml`](https://github.com/teogabrielofc/miragem/actions/workflows/studio-desktop.yml) e página de releases/Actions | AppImage Linux, DMG/ZIP macOS **unsigned** (abrir liberando no Gatekeeper; sem assinatura Apple) |
| **Pacote USB do fluxo Ginga** | `/gerador` do site ou `site/index.html` | gerador local no navegador; não é asset da release |

> **Correção 1.0.11 (issue #2):** `GET /query/apps` **HTTP 403** por **Control by mobile apps** desligado agora está documentado (inclui §3.3) e tratado no Studio 1.0.11 (card/aviso acionável, portal Digest preservado, wizard não bloqueia, `test-tv.mjs` `apps.forbidden`, i18n 1268 chaves); app Roku 1.2.8 inalterado; **67/67** testes Windows. Veja `docs/STUDIO.md` §0 e `docs/QUICKSTART.md`.
> **Correção 1.0.10:** **Miragem Privacy** virou repositório/release próprios ([github.com/teogabrielofc/miragem-privacy](https://github.com/teogabrielofc/miragem-privacy), v1.0.2: LinkDB persistente no NVRAM real via bind alias, firewall/hosts de sessão, backup/restore); removido do repo principal. `tools/apps.sh` (app Roku **1.2.8**/Studio **1.0.10**) ganhou hook de remoção que restaura o LinkDB real+overlay; **65/65** testes Windows. Veja `docs/PRIVACY.md` e `brightscript-re/PRIVACY-LINKDB-PERSIST.md`.
> **Correção 1.0.9:** novo app **Miragem Privacy 1.0.1** (Dumb TV: bloqueia ACR/telemetria/anúncios/voz/update automático; mantém apps/casting/ECP/SSH; `docs/PRIVACY.md`, `miragem-privacy.zip` 337.930 B md5 `29fa309b906dea231dded4dfdbd1e142`) e correção do `apps.sh` para app BrightScript/SceneGraph em slot oculto de tema/screensaver (`SDKLauncherSupported=1`; App Roku **1.2.7**/Studio **1.0.9**, 69/69 testes). Validado na H536X; veja `brightscript-re/PRIVACY-APP.md`.
> **Correção 1.0.8:** slot screensaver/tema ativo (ex.: `5534` Relógio analógico) é restaurado pelo Roku; o `apps.sh` agora só considera seguro theme/screensaver oculto (`m.hidden=1`) e o `reapply` **migra** o app de slot volátil para um slot oculto seguro (Auto → `696778`), preservando pacote/registro e restaurando o original. App Roku **1.2.6**/Studio **1.0.8**. Validado na TV H536X: Doom migrado `5534 -> 696778` live/launch/Home, 5534 restaurado ao relógio, estável após ocioso; root/superroot ativos. Detalhes `brightscript-re/STORE-SLOT-BUG3.md`.
> **Correção 1.0.7:** o `after_root.sh` persiste `/nvram/miragem/apps.sh` e reaplica os apps do registro (`apps.sh reapply`) após superroot/manager/SSH; o app Roku **1.2.5** também chama `POST /api/apps/reapply` ao abrir no manager com root. O alvo H536X validado segue usando os binários/script legacy 1.2.0 embutidos (`bin/legacy_h536x/`, `--no-prim --allow-lock`), mantendo o runtime-config para alvos novos/testadores. **Validação na TV H536X passou**: pós-boot/root Doom reaplicado em `5534` (`live:true`, Home/launch), reapply repetido idempotente, remove/restore do relógio ok, root/superroot ativos; app 1.2.5 instalado via portal. Veja `brightscript-re/STORE-SLOT-BUG2.md` (e `STORE-SLOT-BUG.md` da 1.2.4, `STUDIO-1.0.5.md` do freeze legacy).
`miragem-roku.zip` é o **app Roku** (ParseJSON UAF / dev sideload), o
**Miragem Studio** é o app de PC/celular (instala/gerencia/porta) e o **fluxo
Ginga** continua no pacote USB/instalador (`/gerador`, `/installer`).

---

## 2. Brasil/Ginga vs fora do Brasil: dois métodos, mesmo objetivo

O entrypoint original é o app interativo **Ginga/DTV Play** da TV digital
**ISDB-Tb** brasileira: a TV guarda apps de pendrive em `/ginga/installed/<id>/`
e os carrega pela entrada **Antena TV**, onde roda o Chromium 104 como
`uid=500`. Fora do Brasil, Rokus normalmente não expõem Ginga.

O **ParseJSON UAF** não depende de Ginga: é um app BrightScript normal
(`Miragem 1.2.10`) instalado no slot `dev` por dev mode/sideload (`POST
/plugin_install` pelo portal Digest 80). Depois de instalado, ele descobre em
runtime as classes (`roString`/`roByteArray`), a base ELF do `libBrightScript`,
a GOT de `strtod` e o símbolo `system` da libc (`DT_GNU_HASH`) — sem tabela
fixa; `brightscript_targets.json` é opcional/fallback. Para outro modelo/build,
o kernel ainda precisa de port/validação (`docs/PORTING.md`); a descoberta
dinâmica cobre o layout do ParseJSON UAF.

O fluxo Ginga do repositório **não foi alterado** (`exploit/gx_bind.c`,
`tools/auto_root.py`, `tools/start_servers.sh`, `app/installer.html` seguem
iguais).

---

## 3. App Roku `Miragem 1.2.10` (`apps/miragem-roku/`)

O app é **instalador + manager** no mesmo pacote:

- Ao abrir, consulta `GET http://127.0.0.1:8090/api/status`; se `root=true`,
  abre o **manager**; se não, abre o **instalador** com a escolha dos dois
  métodos (ParseJSON UAF direto ou guia do Ginga com polling de root).
- **ParseJSON UAF:** executa a descoberta dinâmica + ParseJSON/fake
  `roByteArray` + GOT `strtod→system` (uid 501), copia `pkg:/bin/*` para
  `/tmp/appx`, confere kernel/build contra `kernels.json` e, se suportado, roda
  `gx_bind_soft esc` + `rootagent_clean`/`after_root.sh` (superroot,
  `miragemd` 8090, Dropbear SSH 22, `bindsh` 2222); ao terminar entra no
  manager.
- **Manager (5 abas, sem Tweaks):** **Início**, **Sistema** (diagnóstico/logs),
  **Controle** (ECP), **Loja** e **Ajustes** (URLs do manager/loja, ID do app,
  idioma, testar/restaurar).
- **Loja de apps (GitHub + manager):** default
  `https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json`
  (sem IP local/`192.168.18.150:8800`; o valor antigo salvo no registry da TV é
  ignorado/migrado). Lê `apps` do `index.json`, resolve `url`/`package`
  relativos contra a base do repo (`packages/*.zip`), mostra
  descrição/aviso/versão/tamanho/MD5/autor, estado instalado (`/api/apps`),
  seletor de slot livre/automático (`/api/apps/slots`; `dev`, protegidos e
  `used_by` omitidos) e **instala/remove de verdade**:
  `AsyncGetToFile` (ZIP do GitHub → `tmp:/miragem_store_<id>.zip`) →
  `AsyncPostFromFile` (upload binário cru com `Content-Type: text/plain` para
  `POST /api/store/package/<id>`) → `POST /api/apps/install/<id>?slot=<slot>` /
  `POST /api/apps/remove/<id>`. Suporta também `/api/store/repos` e `/api/store`
  (fallback local). Requer os helpers `patchtool`/`pluglist` (e
  opcionalmente `procwrite`/`ptraceput`) em `/tmp/miragem/bin` ou
  `/nvram/miragem/bin`; `tools/install_manager.sh` os envia. Sem eles o app
  exibe o erro claro no modal.
- **Idioma automático da TV:** `roDeviceInfo.GetCurrentLocale()` (ex.
  `pt_BR`): locale iniciado por `pt` → Português; qualquer outro → Inglês.
  Em *Ajustes › Idioma / Language* alterna `AUTO → PT → EN → AUTO` (override
  salvo em `langMode` no registry; chave antiga `lang` é ignorada).
- **Logo/identidade:** imagens regeneradas por `make_assets.py` com fonte
  **Parisienne**, paleta `#4B3A55`/`#A3505F`/gradiente pastel e wordmark
  proporcional; splash `#E7D2D8`; sem os textos/ícones antigos de Tweaks.
- **Build manual (do repo):**

```sh
cd miragem-repo
python3 tools/build_parsejson_app.py            # compila binários soft-float + zip
# só reempacotar (binários já compilados):
python3 tools/build_parsejson_app.py --no-compile
cp -f apps/miragem-roku/dist/miragem-roku.zip studio/www/resources/miragem-roku.zip
```

O ZIP contém o app SceneGraph, payloads de descoberta dinâmica
(`discovery_*.json`), payload de grooming ParseJSON, `kernels.json`,
`targets.json`, `bin/` (GhostLock `gx_bind_soft`, `rootagent_clean`,
`srpatch`/`sroot_tool`, `u501sh`, `miragemd`, manager HTML, SSH, apps.sh etc.)
e o fallback `store-index.json` (catálogo de apps local; o build valida que
não é catálogo de tweaks). Detalhes e limitações:
[`apps/miragem-roku/README.md`](../apps/miragem-roku/README.md) e
[`docs/MIRAGEM-ROKU-APP.md`](MIRAGEM-ROKU-APP.md).

### 3.1 Caminho A — instalar pelo Miragem Studio (PC ou Android)

1. Na TV: ative o **dev mode** e defina/lembre a **senha do portal dev**
   (Digest, porta 80, realm `rokudev`). O gate de dev mode é nativo no LinkDB
   (`Developer/Agree` + `Developer/Installer`; veja `docs/RE.md` §3).
2. Ainda na TV, ative **Settings → System → Advanced system settings →
   Control by mobile apps → Network access → Enabled** (em versões antigas:
   **External control → Network access → Enabled/Default**; alguns modelos:
   **Mobile app control**). É separado do dev mode/portal Digest e evita
   **HTTP 403** em `/query/apps` e falhas de `keypress`/`launch` ECP.
3. Baixe o Studio da release `v1.1.1` (Windows `.exe`/portátil; Android APK
   pelo workflow `studio-android.yml`). Abra o app.
4. Conecte a TV pelo IP ou scan LAN (`8060`/`8090`); os cards mostram
   ECP/device-info, dev mode, **controle por apps móveis/ECP (`/query/apps`)**,
   portal Digest, manager/superroot, SSH/shells e app no slot `dev`
   (serial/device-id mascarados). Se `/query/apps` responder 403, o card/aviso
   mostra o caminho para ativar **Control by mobile apps**.
5. Digite a **senha do portal dev** no campo que inicia **vazio**; ela é
   obrigatória para conectar/instalar e fica salva apenas no `localStorage` do
   seu aparelho (`miragem.digestPass`) — o Studio não tem senha padrão.
6. Em **Instalar Miragem**, use o ZIP embutido (`miragem-roku.zip` 1.2.10) ou
   selecione outro arquivo/ZIP da release. O **dry-run** testa o Digest sem
   enviar o ZIP. A instalação faz `POST /plugin_install` multipart com Digest,
   confere `/query/apps` (`id=dev`), chama `POST /launch/dev` e faz poll de
   `/api/status` até `root=true`. Com `/query/apps` em 403, o portal pode
   instalar normalmente (são separados), mas a confirmação/lista e o
   launch/keypress ECP podem falhar até ativar **Control by mobile apps**; o
   Studio avisa e segue com o resultado do portal, orientando abrir o app
   manualmente na TV se necessário.
7. O app abre o manager; a instalação/remoção de apps da Loja usa o manager
   8090 e os helpers do `install_manager.sh` (veja §3 acima). O Studio também
   tem manager/ECP, coleta/dump MTD **somente leitura** via `u501sh` (2223),
   análise de kernel/draft e envio de issue/PR ao GitHub com dry-run/redação.

### 3.2 Caminho A — alternativa manual / fallback uid 501

```sh
# instalar no slot dev via portal Digest (ferramenta de desenvolvimento em brightscript-re):
python3 ../brightscript-re/tvtest/install_dev_app.py apps/miragem-roku/dist/miragem-roku.zip
curl -X POST http://<tv>:8060/launch/dev
```

Se o portal reportar `Install Failure: Compilation Failed`, ele pode remover
`/nvram/incoming/dev.zip`; restaure o backup ou reenvie um pacote válido.

Se `/query/apps` responder **HTTP 403** (e/ou `POST /launch/dev` falhar), não é
a senha do portal: ative na TV **Settings → System → Advanced system settings
→ Control by mobile apps → Network access → Enabled** (versões antigas:
**External control → Network access → Enabled/Default**; alguns modelos:
**Mobile app control**). O `POST /plugin_install` pelo portal Digest (80) pode
ter funcionado mesmo assim; para confirmar/lista via ECP e para o launch/teclado
remoto, ative a opção (ou abra o app `Miragem` manualmente na TV). Veja também
§3.3.

Em kernel/build desconhecido o app sobe `/tmp/appx/u501sh 2223` (somente
leitura) e não roda GhostLock. No PC:

```sh
# coleta/autoport direto da partição Firmware via uid501 (somente leitura)
python3 tools/fallback_kernel.py --host <tv> --port 2223 --scan-mtd Firmware --out DIR

# dump completo read-only (opcional) e análise depois
python3 tools/fallback_kernel.py --host <tv> --port 2223 --dump-mtd Firmware --analyze-dump --out DIR

# testes leves das peças do autoport (sem firmware):
python3 tools/test_fallback_kernel.py
```

O autoport deriva os offsets do GhostLock (18 no legado 15.0.4; 23 no alvo
v2, incluindo `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/`panic_on_oops`)
e o bloco `superroot` a partir do kernel (AImage/uImage/ELF/kallsyms/`ctl_table`
+ Capstone) e grava `kernels.generated.json`/`port-report.json`; campos não
seguros ficam `TODO` explícito e **não grava `kernels.json`**. No H536X
15.0.4.5537 o kernel está em `Firmware` (AImage → uImage gzip em `0x4598140`,
4,36 MB/~7,2 s via uid 501) e os 18 offsets + superroot batem exato com
`kernels.json`; na H536X 15.3.4.2402 o kernel exato (`DDG.34E02402A`) deriva os
23 offsets + superroot, validados na TV em root/superroot/reboot real. A **Semp S42R**
(`update.roku.tcl.roku`) foi analisada offline (AES/TAR → kernels 4.9.118) com
offsets estáticos derivados, mas **não validada em TV** (`os`/modelo/KASLR em
`TODO`). Detalhes em `docs/PORTING.md`, `docs/KERNELS.md`,
`docs/SUPERROOT.md` e `brightscript-re/KERNEL-AUTOPORT-CONT.md`.

### 3.3 Troque `HTTP 403` em `/query/apps` (sintoma comum)

| Sintoma | Causa | Correção |
|---|---|---|
| `GET /query/apps` retorna **403**; `GET /query/device-info` ainda responde; no Studio o card de apps/controle remoto mostra aviso | **Control by mobile apps** desabilitado/limitado (`Disabled`/`Limited`/`Default`) — não é dev mode nem senha do portal | Na TV: **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (versões antigas: **External control → Network access → Enabled/Default**; alguns modelos: **Mobile app control**; em português: Configurações → Sistema → Configurações avançadas do sistema → Controle por aplicativos móveis → Acesso à rede → Ativado). Re-detecte no Studio. O portal Digest/`POST /plugin_install` é separado e pode continuar instalando; confirme/liste apps e use launch/teclado ECP depois de ativar — se o launch ECP seguir bloqueado, abra o app Miragem manualmente na TV. |

O `studio/scripts/test-tv.mjs` também reporta `apps.forbidden`/aviso quando
`/query/apps` responde 403 (útil para diagnosticar sem abrir o Studio).

---

## 4. Caminho B — Ginga/DTV Play (USB ou instalador + PC)

Este é o fluxo **preservado**. O pacote vira dois apps interativos
(Ginga/DTV Play) que a TV já sabe carregar, sem developer mode e sem trocar de
canal; o instalador precisa de um **PC na mesma rede** rodando os servidores do
Miragem; o gerenciador funciona depois que o root sobe. Endereços de exemplo
(troque pelos seus): host Linux `192.168.1.2`, TV `192.168.1.100`, Windows
`192.168.1.3`.

### 4.1 Requisitos (fluxo Ginga)

| Item | Requisito |
|---|---|
| TV | **TV Roku com Ginga** no OS **15.0.4** — verificado no **H536X** / Philco **PTV24G5YR2CP** (kernel 4.9.118 ARMv7) |
| Região | **Brasil** — o entrypoint é Ginga/DTV Play (ISDB-Tb); fora do Brasil use o Caminho A (ParseJSON UAF/dev mode) ou aguarde outro entrypoint |
| Entrada | **Antena TV** (DTV) com um canal que tenha Ginga/DTV Play |
| Pendrive | FAT32, com a pasta `ginga/` que a TV já cria ao guardar um app interativo (opcional se usar `/installer` HTTPS) |
| PC | Linux (ou Windows + SSH para um Linux) com Python 3, na mesma LAN |
| Rede | TV e PC na mesma sub-rede, sem isolamento de clientes (AP isolation) |

> Não aceite atualização de sistema. O Roku OS **16.0** remove a cadeia de
> certificados de que o foothold Ginga depende. Veja `docs/RE.md`.

### 4.2 Dois caminhos para abrir o instalador Ginga

| Caminho | Como | Quando usar |
|---|---|---|
| **HTTPS (site)** | abra `https://<dominio>/installer` **no navegador da TV** | TV com rede/DNS normal; instalador e payload V8 vêm por HTTPS |
| **USB** | pacote `ginga/installed/<id>/` + app na Antena TV (seções 4.3–4.6) | TV sem acesso ao domínio, ou para guardar o pacote offline |

O site e o instalador são os mesmos nos dois caminhos; o zip do USB leva o
`installer.html` com o payload embutido. Em **ambos** o estágio nativo
(`gx_bind.rld`) ainda precisa do PC na mesma rede — veja §4.10. TVs sem Ginga
usam o Caminho A (`miragem-roku.zip`/Studio), não este fluxo.

#### IP do PC

O instalador pede o **IP do PC** antes de instalar, e isso não é decorativo:

- o `gx_bind.rld` é compilado com `HOST_IP` e, depois do GhostLock, **conecta
  de volta** no PC (47190 para baixar o agente root; 47192 para o agente root);
- o binário publicado traz `255.255.255.255` no lugar do IP; o site troca pelo
  IP informado (`/api/payload?...&ip=`) e o `start_servers.sh` faz a mesma
  troca no PC (`ROKU_PC_IP=...`, ou detecta pela rota até a TV);
- IP errado = GhostLock roda, mas o root não sobe (o `gx_bind` tenta conectar
  num endereço que não existe).

Informe o IP da interface do PC que alcança a TV (o mesmo que vai no
`ROKU_HOST` da seção 4.7). Dá para pré-preencher com `?pc=192.168.1.2`.

### 4.3 Montar o pacote USB

#### 4.3.1 Pelo site (recomendado)

1. Na TV, com o pendrive conectado, use **Carregamento rápido** (ou
   "aplicativos interativos") em um canal com Ginga. A TV grava o app em
   `ginga/installed/<id>/`.
2. Leve o pendrive ao PC e pegue o arquivo `MANIFEST` dessa pasta.
3. Abra `site/index.html` (local) ou o site publicado, arraste/selecione o
   `MANIFEST` e clique em **Gerar pacote**.
4. O navegador monta o zip e baixa `miragem-usb.zip`:

```
miragem-usb.zip
├─ ginga/installed/<id1>/MANIFEST
├─ ginga/installed/<id1>/_carousel_metadata.json
├─ ginga/installed/<id1>/index.html        (Miragem — gerenciador)
├─ ginga/installed/<id2>/MANIFEST
├─ ginga/installed/<id2>/_carousel_metadata.json
├─ ginga/installed/<id2>/index.html        (Instalador do Miragem)
├─ ferramentas/tvsh
├─ ferramentas/tvcmd.py
├─ ferramentas/tvtransport.py
└─ LEIA-ME.txt
```

O `MANIFEST` enviado só serve para copiar os dados do **seu** canal (`host`,
`serviceID`, `originalNetworkID`, etc.). O zip é gerado no navegador: nada é
enviado para servidor nenhum. Detalhes do gerador em `docs/SITE.md`.

#### 4.3.2 Manualmente

Use `app/manager.html` e `app/installer.html` como `index.html` de duas pastas
em `ginga/installed/`, cada uma com um `MANIFEST` e um
`_carousel_metadata.json` no mesmo formato do app que a TV gravou (troque o
`appName`, `appIds`, `appSize` e o `id`). O `id` é hexadecimal
(`host << 16 | appId`).

### 4.4 Copiar para o pendrive

Extraia o zip **na raiz** do pendrive, juntando com a pasta `ginga/` que já
existe (não substitua a pasta inteira). O resultado:

```
<USB>/ginga/installed/<id1>/...
<USB>/ginga/installed/<id2>/...
<USB>/ferramentas/tvsh
<USB>/ferramentas/tvcmd.py
<USB>/ferramentas/tvtransport.py
```

`ferramentas/` é para o PC; a TV não usa.

### 4.5 Preparar o PC

Coloque os artefatos compilados no diretório de estado (padrão `/tmp/opencode`)
e suba os servidores:

```sh
export ROKU_STATE_DIR=/tmp/opencode
# artefatos esperados pelo start_servers.sh:
#   agent8.rld  gx_bind.rld  rootagent7  miragemd.arm
ROKU_TARGET=h536x-15.0.4.5537 ROKU_PC_IP=192.168.1.2 \
  ROKU_HOST=192.168.1.100 bash tools/start_servers.sh
```

| Porta | Serviço | Arquivo |
|---|---|---|
| 47127 | agente uid=500 carregado pela página Ginga | `agent8.rld` |
| 47140 | driver do auto-root (recebe o agente) | `auto_root.py` |
| 47190 | exploit GhostLock + bindsh 2222 | `gx_bind.rld` |
| 47192 | agente root (PTY) | `rootagent7` |
| 47193 | servidor local do gerenciador (8090) | `miragemd.arm` |
| 22 | **SSH/SCP/SFTP na TV** (Dropbear; sobe no `install_manager.sh`/bootstrap) | `ssh`/`scp`/`sftp`, `tvsh`/`tvcmd`/`tvput`/`tvget` |
| 2222 | shell root legado (PTY; fallback e trigger do `auto_root`) | `bindsh` / `tvsh --raw` |
| 2323 | agente legado de comando/transferência (fallback) | `tvget`/`tvput` |

`start_servers.sh` confere a porta contra `/proc/<pid>/cmdline` e reinicia quem
estiver servindo o arquivo errado; `--force` reinicia tudo, inclusive o
`auto_root.py` (que tem um flag de "já rodei").

Build dos artefatos: veja `README.md` e `exploit/pack.py`. Detalhes do fluxo e
tabela de portas também em `docs/QUICKSTART.md` §3.

### 4.6 Na TV — abrir o instalador

1. Conecte o pendrive e entre em **Antena TV**.
2. Abra **Carregamento rápido** / "aplicativos interativos" (menu de opções do
   canal, quando o controle tiver o botão).
3. Escolha **Instalador do Miragem** (ou "Miragem Installer").

#### Seletor de idioma (gate)

Na primeira abertura aparece um cartão em tela cheia:

```
miragem
Escolha o idioma · Choose your language · Elige tu idioma
[ Português ]  [ English ]  [ Español ]
```

- Navegação pelo controle: setas + OK/Enter.
- A escolha é gravada em `localStorage` (`miragem.lang`) e aplicada na hora
  (`data-i18n` no HTML, `data-i18n-html` quando o texto tem markup).
- O gate é só a primeira dobra; o idioma também pode ser trocado depois no
  cabeçalho (`PT · EN · ES`).
- Se o `localStorage` estiver bloqueado, o app cai em PT e não abre o gate.

#### Checagem de compatibilidade (dois estágios)

**Estágio 1 — antes de instalar.** O app detecta o ambiente pelo
`navigator.userAgent`:

| Checagem | Regra | Mensagem se falhar |
|---|---|---|
| Motor | `Chrome/<n>` entre **100 e 109** (o alvo é 104.0.5112.70) | "Chrome {v} detectado (esperado 104). O exploit V8 pode não funcionar." |
| Firmware | `TV-<modelo>-<versão>` começando com **15.0.4** | "TV {v} detectada (esperado 15.0.4.5537 · kernel 4.9.118). Os offsets do GhostLock podem não bater." |

Se qualquer regra falhar, abre o modal **Compatibilidade** com a lista de
problemas e duas saídas:

- **Tentar mesmo assim** — fecha o modal e entra em "modo compatibilidade";
  a linha de status passa a mostrar `Chrome {c} · TV {f}`.
- **Cancelar** — fecha o modal, desabilita o botão e mostra "Instalação
  bloqueada. Atualize o Miragem para esta versão da TV."

**Estágio 3 — depois do payload V8 (kernel).** O instalador Ginga pergunta ao
host (`GET http://HOST:PORT/status`) se o kernel é suportado. Três desfechos:

| Resposta | O que acontece |
|---|---|
| `supported: true` | segue para o root |
| `supported: false` | modal **Kernel não suportado** com a lista de modelos/kernels publicados |
| sem resposta | modal **Kernel não confirmado** com a mesma lista |

Na lista (vinda de `/api/targets` ou embutida no build), cada alvo mostra
modelo, OS, kernel, arch e se há payload publicado — e, quando o `gx_bind` do
alvo é personalizável por IP, a nota fica "payload pronto para <IP do PC>".
**Usar este payload** grava `miragem.target` e continua; **Tentar mesmo assim**
segue sem confirmar; **Cancelar** volta. Para abrir a lista direto: `?pick=1`;
para pré-selecionar um alvo: `?target=<id>`.

**Estágio 2 — depois do payload V8.** A página **não** consegue ler o kernel
da TV (o processo roda como `uid=500` e dentro do chroot; `/proc/version` não
prova qual imagem de kernel bootou). Por isso ela consulta um endpoint de
status no host:

```
GET http://HOST:PORT/status
{ "uid500": true, "os": "15.0.4.5537", "kernel": "4.9.118", "supported": true }
```

- `supported:true` → linha "kernel suportado · 15.0.4.5537 · 4.9.118" e o
  fluxo continua normalmente.
- `supported:false` → "user 500 OK, kernel não suportado - GhostLock não vai
  rodar; veja docs/PORTING.md e envie o update.roku para portar", com
  **Tentar de novo**.
- endpoint ausente/offline → estado neutro "não foi possível confirmar o
  kernel" e o fluxo continua (a checagem é informativa, não bloqueante nesse
  caso).

O endpoint é configurável por `?status=http://HOST:PORT/status` ou
`localStorage['miragem.status']`. **No host ele ainda não existe**: falta o
`auto_root.py`/`miragemd` relatar `uid500`, OS/build e kernel. Enquanto isso,
o instalador cai no estado neutro e a lista de alvos cobre a escolha manual.
O contrato está documentado em `docs/KERNELS.md` e no comentário de
`app/installer.html`. **No Caminho A (ParseJSON UAF)**, o próprio app confere
o kernel/build real na TV via shell uid 501 contra `kernels.json` e bloqueia o
GhostLock em mismatch (fallback `u501sh` 2223).

Observações:

- UA sem `Chrome/` (por exemplo, um navegador de teste no PC) conta como
  "desconhecido" e **não** bloqueia; o mesmo vale para UA sem `TV-...`.
- As duas checagens são heurísticas. A única prova real é a build reportada
  pelo aparelho + a tabela de `kernels.json`; offsets de outro build **vão**
  falhar. Sem port, use `docs/PORTING.md`.

### 4.7 Instalar (fluxo Ginga)

1. Aperte **OK** no controle (ou clique em **Instalar**).
2. O instalador injeta o estágio embutido (`<script type="text/plain"
   id="payload">`) via `eval`, executa o exploit V8 e carrega o estágio nativo
   (RLD). Os status aparecem em quatro linhas: **Página carregada** →
   **Executando o instalador** → **Conferindo o kernel** → **Aguardando o
   root**. A linha do kernel pode ficar neutra se o host não tiver o endpoint
   de status (veja §4.6).
3. O app consulta `http://127.0.0.1:8090/api/status` a cada 3 s, por até 90 s:
   - `root && tvsh` → "Root ativo · shell na 2222 · gerenciador pronto";
   - só `root` → aviso "Root ativo, mas o shell não respondeu";
   - nada → "Não confirmei o root" e o botão volta para **Tentar de novo**.
4. Se o root já estava ativo, a tela mostra "Root já ativo · shell na 2222".

Se falhar: confira se o PC está ligado, se as cinco portas estão no ar
(`ss -lntp`), se a TV e o PC estão na mesma sub-rede, e se o `MANIFEST` usado
era daquele canal. O log do `auto_root.py` (`auto_root.log`) mostra o que o
agente uid=500 pediu.

### 4.8 Gerenciador, SSH e troca de senha (pós-root)

Com root no ar, `miragemd.arm` serve o gerenciador em `127.0.0.1:8090`
(embutido no app). Telas: **Início** (root/tvsh/dev), **Serviços** (ligar e
desligar o `tvsh`), **Aplicativos** (lista `/nvram/plugins`), **Ajustes**
(flags de dev mode) e **Superroot** (sessão: app custom ZIP/DLNA). O
bootstrap já aplica o **superroot** automaticamente (alvo de `kernels.json`,
`srpatch` persistido em `/nvram/miragem/srpatch`; ver `docs/SUPERROOT.md`).

Do PC (SSH/SCP por padrão, porta 22; fallback legado 2222/2323 automático):

```sh
ROKU_HOST=192.168.1.100 ./tools/tvsh          # shell root via SSH/PTY (exit/Ctrl-D)
ROKU_HOST=192.168.1.100 python3 tools/tvcmd.py "id; uname -a"
ROKU_HOST=192.168.1.100 python3 tools/tvput.py /tmp/arquivo arquivo.bin
ssh root@192.168.1.100 'id'                   # Dropbear direto (chave pública ou senha root)
scp arquivo.bin root@192.168.1.100:/tmp/      # SCP moderno (SFTP) ou scp -O
sftp root@192.168.1.100                       # subsystem SFTP
```

Login por senha: usuário **root**, senha default **`miragem`** (hash SHA-512 em
`/nvram/miragem/ssh/shadow`). Troque com
`ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh --password 'nova'` ou
`ssh root@TV "sh /nvram/miragem/ssh/start.sh --set-password 'nova'"`. Quem tem
a chave pública do PC em `authorized_keys` continua entrando sem senha; as
ferramentas do repo usam chave automática e nunca pedem senha.

Instalar/atualizar o SSH na mão (também chamado por `install_manager.sh`):

```sh
ROKU_HOST=192.168.1.100 bash tools/ssh_setup.sh
```

O Dropbear/`sftp-server`/`scp`/`cryptpw`/`start.sh`, as chaves e o hash da senha
ficam em `/nvram/miragem/ssh` (persistem) e são restaurados em `/tmp/miragem/ssh`
a cada sessão root; a autenticação é **chave pública** (o `ssh_setup.sh` envia
as chaves públicas do PC, sem nenhuma chave privada) **ou senha root** (default
`miragem`, hash SHA-512 em `shadow`). Detalhes, variáveis, troca de senha e
build: **`docs/SSH.md`**.

> O SSH 22 aceita chave pública ou senha root (default `miragem` — troque-a em
> rede compartilhada). O shell legado 2222 e o agente 2323 continuam **sem
> autenticação** enquanto `bindsh`/`ra6` estiverem no ar (fallback/root
> inicial). Rede confiável e desligue-os quando terminar (`/api/tvsh/stop` no
> gerenciador; `sh /nvram/miragem/ssh/start.sh stop` para o SSH).

### 4.9 Ferramentas e testes do PC

```sh
# teste somente leitura do Studio (sem senha só testa ECP/manager/portas):
node studio/scripts/test-tv.mjs --host <tv> --password '<senha-do-portal-dev>'
# ou: ROKU_PORTAL_PASS='<senha-do-portal-dev>' node studio/scripts/test-tv.mjs --host <tv>

# autoport/coleta de kernel (u501sh 2223; somente leitura):
python3 tools/fallback_kernel.py --host <tv> --port 2223 --scan-mtd Firmware --out DIR
python3 tools/test_fallback_kernel.py          # testes leves do autoport
```

Mais detalhes do Studio: `docs/STUDIO.md`; do autoport/port:
`docs/PORTING.md`, `docs/KERNELS.md`, `docs/SUPERROOT.md`.

### 4.10 Limites conhecidos

- No fluxo padrão, root **não sobrevive** a um reboot: o bootloader reescreve o ambiente
  U-Boot e o payload nativo não executa (PaX MPROTECT / mounts `noexec`).
  Reabra o instalador (Ginga) ou o app `Miragem`/Studio (ParseJSON) depois de
  ligar a TV. Ver `docs/RE.md`. **Exceção opcional (Miragem v1.1.1 / app 1.2.10 / Studio 1.1.1):** o root persistente pós-boot V2 detecta o mecanismo de hook na TV; **H536X 15.0.4.5537 (legacy) e H536X 15.3.4.2402 (runtime-config/experimental) foram validados em reboot real**; alvos derivados usam `target.env` runtime-config estrito em modo experimental (`needs_port` se faltar payload). Restaura root/superroot/manager/SSH; o Privacy ELF é reaplicado no boot via `autostart.conf` (firewall/hosts de sessão). Veja [`PERSISTENCE.md`](PERSISTENCE.md), riscos e rollback.
- **Ginga** ainda depende do PC na instalação inicial: o loader nativo abre
  TCP direto para o host e o `gx_bind` usa o IP do PC (informado no
  instalador). O site, o instalador, o catálogo, `tools/ssh/*` e os
  utilitários do gerenciador já são servidos por **HTTPS** (`docs/SITE.md`);
  o SSH/SCP/SFTP na TV elimina o uso do PC para shell/arquivos depois do root,
  mas não substitui o callback TCP/47190/47192 do exploit. Tirar o PC do
  Ginga exige o `gx_bind` buscar o agente root por HTTPS (próximo passo).
- **ParseJSON UAF** depois do sideload é self-contained (não precisa dos
  servidores 471xx no instante do root), mas o sideload inicial exige dev
  mode/portal 80 e a senha definida pelo usuário; o kernel/build continua
  específico (`kernels.json`; fallback uid 501 para port).
- `payload/<id>/` começa vazio: publique binários só se quiser (veja
  `payload/README.md`); o alvo funciona igual com os offsets de
  `kernels.json`.
- **Semp S42R** (`update.roku.tcl.roku`) segue como alvo derivado
  estaticamente e **não validado em TV** (`TODO` de `os`/modelo/KASLR).
- Roku OS 16.0 quebra a cadeia de certificados do Ginga; o relato de campo do
  **16.0.4 build 853 (issue #3)** mostrava falha na descoberta de classes
  (reader NUL-terminado, header contíguo truncado por `0x00`, walk `+4/+8`) e
  app kill antes de GOT/kernel no relato da TV. A correção de headers em torno
  de NUL (limites de página/região, diagnóstico `MIRAGEM: dyn diag`) foi
  **parcialmente validada no 3940X2/3940BR2 16.0.4 build 853** (GhostLock v2
  `stamp_mode=classic`); **outras builds 16.0.4 seguem não validadas**. Detalhes:
  [`PARSEJSON-UAF.md`](PARSEJSON-UAF.md) §5.
