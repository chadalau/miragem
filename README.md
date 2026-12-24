<p align="center">
  <img src="assets/logo.png" alt="Miragem" width="300">
</p>

<p align="center">
  <strong>Instalador, gerenciador e app portátil homebrew para TVs Roku</strong><br>
  <em>Ginga + ParseJSON UAF (sem Ginga) · descoberta dinâmica de endereços · autoport de kernel via uid 501</em>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-6a556f.svg"></a>
  <img alt="Version: 1.1.1" src="https://img.shields.io/badge/version-1.1.1-2f7d5b.svg">
  <img alt="Roku OS 15.0.4" src="https://img.shields.io/badge/Roku%20OS-15.0.4-8a6a2f.svg">
  <img alt="Ginga + ParseJSON UAF" src="https://img.shields.io/badge/métodos-Ginga%20%2B%20ParseJSON%20UAF-a3505f.svg">
  <img alt="Studio PC + Android" src="https://img.shields.io/badge/app-PC%20%2B%20Android-4b3a55.svg">
  <img alt="i18n PT/EN/ES" src="https://img.shields.io/badge/i18n-PT%20%C2%B7%20EN%20%C2%B7%20ES-2f7d5b.svg">
</p>

Miragem é um **instalador e gerenciador homebrew** para **TVs Roku** com **dois métodos** que levam ao mesmo estado — root + superroot + manager `8090` + SSH `22` + shell `2222`:

- **ParseJSON UAF** — app Roku `miragem-roku` (dev mode/sideload), **sem Ginga**, com **descoberta dinâmica em runtime** dos endereços do `libBrightScript`/classes/GOT/libc;
- **Ginga/DTV Play** — fluxo original preservado (pacote USB ou `/installer` + PC na LAN, TVs brasileiras com Ginga/ISDB-Tb).

Inclui o **Miragem Studio**, app portátil com o **mesmo codebase** para **PC (Electron)** e **celular (Android/Capacitor)**, e o **autoport de kernel via uid 501** (só leitura), que extrai kernel/offsets inclusive sem `update.roku`.

> Pesquisa feita **no próprio aparelho**, para uso na sua TV. Sem flash/MTD/U-Boot/update de firmware; firmware, dumps, chaves e credenciais ficam fora do repositório.

---

> **Novidade local — Miragem Privacy ELF nativo (app 1.2.11):** o Privacy não é mais app Roku separado; virou ELF nativo C (`tools/privacy/`, `miragem-privacy` 2.0.0, ARMv7 estático) embutido no app/bundle (31 arquivos), com toggle em **Ajustes → Miragem Privacy**, config allowlist `/nvram/miragem/autostart.conf`, endpoint `GET/POST /api/privacy` no `miragemd`, auto-start no boot após root+superroot (falha isolada, sem `restore`), migração legada e rollback. Validado em reboots reais na H536X 15.3.4.2402; detalhes em [`docs/PRIVACY.md`](docs/PRIVACY.md) e [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md). O repo separado `miragem-privacy` fica congelado como legado.
>
## 🔁 Root persistente entre reboots (V2 — detecção por capacidade)

> **Disponível na Miragem v1.1.1, app Roku 1.2.10 e Studio 1.1.1** — release [v1.1.1](https://github.com/teogabrielofc/miragem/releases/tag/v1.1.1) (74/74 testes Node no Windows; app Roku `miragem-roku.zip` 3.472.635 B md5 `aeb6d1dac24385f7469560eab2583996`; Studio Windows instalador 126.352.102 B SHA256 `F49721DA7A89146351059F9E75D1C3767E7E4163DD43DE3E8E5C9CCB54CB98AE`; portátil 163.967.927 B SHA256 `BB8CA5512487999521E10CDC2B6F4C748B31D0250E834A7DDD8362D2CF76ABE0`; APK debug Android via workflow `studio-android.yml`). **H536X 15.0.4.5537 (legacy) e H536X 15.3.4.2402 (runtime-config/experimental, GhostLock v2) foram validados em reboot real**; o mecanismo é detectado por capacidade (init script que lê `/nvram/SharedObjectNumPages`/chama `shared_object_alloc`, `/nvram` yaffs rw, busybox setsid/su app) e não por modelo fixo.

> **Split explícito GhostLock v1 x v2 (app Roku 1.2.10, Studio 1.1.1):**
> `kernels.json` marca cada alvo com `ghostlock_version` — **v1 legacy = H536X
> 15.0.4.5537** (`4.9.118`/`04E05537A`, validado, binários/`after_root.sh`
> legacy 1.2.0, `target.env` sem os campos v2) e **v2 = H536X 15.3.4.2402**
> (`DDG.34E02402A`, validado em root/superroot/reboot real, binários genéricos
> runtime-config com `ghost_buf`/`init_task`/`init_fs`/`init_nsproxy`/
> `panic_on_oops`). Também é v2 o alvo **3940X2 16.0.4.853** (`4.9.185-grsec`,
> `stamp_mode=classic`/fallback clássico de 16 B sem `/proc/CMA_threshold`;
> `ghost_buf` é placeholder). O H536X 15.3.4.2402 declara `stamp_mode=v2` e
> preserva o caminho CMA já validado; `stamp_mode` ausente em target.env v2
> antigo assume `v2` por compatibilidade.
> O `default_target`/default/latest do ZIP e do Studio é a
> **15.3.4.2402**; o app sempre grava/instala o `target.env`/`target.json` do
> alvo casado por OS/build (15.0.4 recebe sempre v1; 15.3.4 e 16.0.4 recebem v2), o ZIP
> traz `data/targets/<id>.env|json` e os binários/scripts recusam v2 no 15.0.4,
> v1 fora do 15.0.4 ou v2 sem os 5 campos. Não há afirmação de v2 validado na
> 15.0.4 nem de v1 validado na 15.3.4; a persistência da 15.3.4 segue
> `MODE=experimental` (confirmação de risco) no gate, já validada em reboot
> real nessa build.

> **Modelo/hardware obrigatório (OS/build iguais NÃO bastam):** cada alvo de
> `kernels.json`/`brightscript_targets.json` traz `model_ids` + `model_numbers` +
> `model_names` explícitos (H536X: `H536X` + `PTV24G5YR2CP`; 3940X2: `3940BR2` +
> `Roku Express 4K`; `hw_models: ["H000X"]`
> é só informativo — **`H000X` sozinho não valida**, pois vários modelos Roku TV
> retornam `H000X` em `GetModel()`). O app lê
> `roDeviceInfo.GetModel()/GetModelDetails()/GetModelDisplayName()` + ECP
> `/query/device-info` **pelo IP da TV** (`model-number`, `model-name`,
> `friendly-model-name`, `vendor-name`/`hardware`), registra `model`/`hw` no
> diagnóstico e só usa alvo estático/fallback/legacy/offsets/GhostLock se OS,
> build, kernel **e** o par específico `modelNumber`+`modelName` casarem. Modelo
> vazio/genérico/ambíguo, ECP 403/offline, TCL com `H000X` ou outro hardware
> (ex.: HW `G000X`/Element E450AC58R no mesmo Roku OS 15.0.4 build 5537) não casa
> H536X: o app avisa **“modelo não validado / talvez compatível”**, segue na
> descoberta dinâmica ParseJSON + coleta uid501 (`uname -a`/`/proc/version`/
> `/etc/build-info`) e bloqueia GhostLock/offsets estáticos até modelo+kernel+
> build baterem com um alvo validado. `target.env`/`target.json` também levam
> `model_ids`/`model_numbers`/`model_names`, e `targets.json`/`kernels.json` são
> validados no build.

Por padrão o fluxo é **de sessão** (root/superroot/manager/SSH se perdem no reboot). O **root persistente V2** (`tools/root_persist.sh` + `root_persist_boot.sh` + `root_persist_restore_hook.sh` + `root_persist_tv.sh`) instala um hook de boot reversível que restaura **root + superroot + manager `8090` + SSH `22` + shell `2222`** automaticamente e reaplica os apps do registro (Doom/Privacy). O **Miragem Privacy agora é um ELF nativo integrado** reaplicado automaticamente no boot via `/nvram/miragem/autostart.conf` (allowlist, executado como `/tmp/miragem/miragem-privacy apply` após root+superroot, sem `restore`/desmontar hosts). O app 1.2.10 (**Ajustes**) e o Studio 1.1.1 (**wizard passo 6 + Manager**) mostram o diagnóstico `validated` (H536X legacy 1.2.0 validado) / `experimental` (alvo derivado runtime-config com `target.env`/`target.json` sem TODO, confirmação de risco, limite 3 tentativas) / `needs_port` (mecanismo presente sem payload — derivar no autoport) / `unsupported` (mecanismo ausente) e só ativam quando `validated`/`experimental`. **Não prometemos funcionamento em qualquer Roku 15.0.4 sem validação**: fora da H536X o alvo é derivado/experimental e o boot aborta sem GhostLock se kernel/build/offsets não casarem. O firewall/hosts do Privacy continua de sessão (LinkDB já é persistente no NVRAM real).

```sh
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh stage
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh check
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh enable --confirm-enable
# reinicie a TV manualmente quando quiser (o enable NÃO reinicia)
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh disable   # rollback
```

⚠️ **Riscos/limites:** é opcional e depende de root/superroot ativos inicialmente; usa GhostLock (pode travar/reiniciar em caso raro; há limite de 3 tentativas anti-bootloop e recuperação pelo app Miragem em `dev` + `disable`); deixa SSH root automático no boot (rede confiável); **não** faz flash/MTD/U-Boot/firmware; validado só nesta build/kernel. Documentação completa: [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md).

---

## ⚠️ Antes de conectar: controle por apps móveis (evita 403 em `/query/apps`)

> Na TV Roku, ative **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (em versões/aparelhos antigos o menu pode aparecer como **External control → Network access → Enabled/Default** ou **Mobile app control**; em alguns modelos o caminho pode ir direto para **Enabled/Permissive** — evite *Permissive* fora de necessidade). Na interface em português, os nomes equivalentes são **Configurações → Sistema → Configurações avançadas do sistema → Controle por aplicativos móveis → Acesso à rede → Ativado**.
>
> Sem isso (ou em `Limited`/`Default`/`Disabled`), o ECP pode responder **HTTP 403** em `GET http://<tv>:8060/query/apps` e rejeitar `keypress`, `launch` e `query/icon` (o `GET /query/device-info` normalmente continua respondendo). Isso é **separado do dev mode/portal Digest (porta 80, senha `rokudev`)**: o `POST /plugin_install` pode continuar funcionando, mas o Studio não consegue listar/confirmar apps via ECP nem usar o controle remoto/launch até ativar a opção. O Studio avisa com card/mensagem acionável, o assistente inclui esse passo e o `scripts/test-tv.mjs` mostra o aviso. Sobre a documentação oficial da Roku: o suporte orienta ativar **Control by mobile apps** para apps externos/controle remoto, e o guia de ECP avisa que comandos bloqueados retornam erro HTTP (o status/ponto exato varia por aparelho e versão).

---

## ⬇️ Downloads — Release v1.1.1

| Arquivo | O que é |
|---|---|
| [`miragem-roku.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/miragem-roku.zip) | **App Roku Miragem 1.2.10** (instalador ParseJSON UAF/Ginga + manager + Loja; Ajustes com root persistente V2) — 3.472.635 B, md5 `aeb6d1dac24385f7469560eab2583996` (SHA256 `51a14e9d1a2724fef673e02d74d76374bc14165cfecf15b543895c32b0ca539c`) |
| [`Miragem-Studio-1.1.1-win-x64.exe`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-win-x64.exe) | **Miragem Studio 1.1.1** para Windows — instalador NSIS (wizard passo 6 com persistência/Privacy, aba Loja; 126.352.102 B, SHA256 `F49721DA7A89146351059F9E75D1C3767E7E4163DD43DE3E8E5C9CCB54CB98AE`) |
| [`Miragem-Studio-1.1.1-win-x64-portable.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-win-x64-portable.zip) | **Miragem Studio 1.1.1** para Windows — ZIP portátil (163.967.927 B, SHA256 `BB8CA5512487999521E10CDC2B6F4C748B31D0250E834A7DDD8362D2CF76ABE0`) |
| [`Miragem-Studio-1.1.1-android-debug.apk`](https://github.com/teogabrielofc/miragem/releases/download/v1.1.1/Miragem-Studio-1.1.1-android-debug.apk) | **Miragem Studio 1.1.1** para Android — APK debug (gerado pelo workflow `studio-android.yml`) |
| [Release v1.1.1](https://github.com/teogabrielofc/miragem/releases/tag/v1.1.1) · [Actions](https://github.com/teogabrielofc/miragem/actions) | Builds Linux/macOS saem pelos workflows `studio-desktop.yml` / `studio-android.yml` |

> **Miragem Privacy (Dumb TV)** agora é um repositório/release próprios: <https://github.com/teogabrielofc/miragem-privacy> · [release v1.0.2](https://github.com/teogabrielofc/miragem-privacy/releases/tag/v1.0.2) (`miragem-privacy.zip` 339.865 B, md5 `8da7fbccab5254f98c8d0b543b83d425`; LinkDB persistente no NVRAM real, firewall/hosts de sessão). Também disponível na Loja (`miragem-apps`).

Site e documentação: **[landing/site](docs/SITE.md)** · **[quickstart](docs/QUICKSTART.md)** · **[instalação](docs/INSTALL.md)** · **[Miragem Studio](docs/STUDIO.md)**.

---

## ✨ Destaques da 1.1.1

| Recurso | Detalhes |
|---|---|
| 🔧 **Correção 1.1.1 (app Roku 1.2.10 / Studio 1.1.1)** | **Ajustes → Root persistente V2** carrega em Task dedicada (`rpTask`), sem ficar atrás do reapply automático de apps; em Ajustes o **Reaplicar apps do registro** virou ação manual (`/api/apps/reapply`); diagnóstico aparece em <5 s na TV (validado sem reboot; `status=enabled cap=validated`). Build Windows 1.1.1 e app ZIP `aeb6d1da…`; veja `CHANGELOG.md` |
| 🧬 **Dois caminhos de root** | ParseJSON UAF sem Ginga (dev mode/sideload) e Ginga/DTV Play preservado 100%; ambos convergem para root + superroot + manager/SSH/shell |
| 🕵️ **Descoberta dinâmica** | O app descobre em runtime classes `roString`/`roByteArray`, base ELF do `libBrightScript`, GOT `strtod`, base da libc e `system` (`DT_GNU_HASH`); `brightscript_targets.json` é opcional/fallback |
| 📱 **Miragem Studio** | PC Electron + Android Capacitor no mesmo codebase; **PT-BR / EN / ES**; detecta a TV, instala, mostra status/manager, coleta MTD read-only via uid 501, analisa kernel, gera PR/issue no GitHub com dry-run e redação de dados |
| 🛡️ **Senha sem padrão** | A senha do portal dev (`rokudev`) **não é embutida** no Studio: campo vazio/obrigatório, salvo só no aparelho; testes usam credencial fictícia; `test-tv.mjs` exige `--password`/`ROKU_PORTAL_PASS` |
| 🏪 **Loja de apps no GitHub** | App Roku 1.2.10 lê `miragem-apps/index.json` (`raw.githubusercontent.com`), resolve `packages/*.zip`, mostra detalhes/avisos/slots e **instala/remove** via manager; sem Tweaks; sem IP local fixo |
| 🌐 **Idioma automático na TV** | `roDeviceInfo.GetCurrentLocale()`: locale `pt*` → português; qualquer outra língua (inglês, espanhol…) → inglês; override AUTO/PT/EN em Ajustes |
| 🎨 **Identidade** | App Roku e **Miragem Studio 1.1.1** na identidade Miragem: tema claro creme/rosa-lilás/azul acinzentado, wordmark oficial `miragem` em minúsculas (sem “M” maiúsculo), ícones/splash proporcionais |
| 🧙 **Assistente na 1ª vez** | Wizard guiado em 6 passos: dev mode/portal + **Control by mobile apps = Enabled** → IP + senha `rokudev` (sem padrão) → instalar/atualizar app (se `/query/apps` der 403, avisa sem bloquear e o portal Digest pode continuar) → checar suporte (suportada: abrir app e apertar o botão de root; kernel não validado: coleta uid 501 + autoport seguro) → Manager. Retorno pede só IP+senha; botão **Refazer passo a passo** no Manager |
| 🔄 **Atualizações** | Studio detecta app Miragem ausente/desatualizado vs ZIP 1.2.10 e **atualiza na TV** pelo portal; verifica GitHub Releases e avisa/abre o download quando há versão nova do Studio |
| 🧪 **Qualidade/CI** | **74/74 testes** no Windows/Node 24 (no CI Linux os testes de paridade sem fixtures pulam); backend de slots `apps.sh`/`miragemd` validado na TV (+SBT, oculto 696778 e relógio 5534 restaurado; Doom migrado para 696778); app Roku **1.2.10 instalado na TV** (portal Digest Install Success, ativo; 1.2.10 validado em API/scripts e app 1.2.10 compilando/ativo) com root ativo (Doom migrado de 5534 para 696778 estável; Miragem Privacy 1.0.2 em repo próprio com LinkDB persistente no NVRAM; manager/loja 6 apps; input restaurado); boot frio legacy 1.2.3 validado; runtime-config para kernel novo segue experimental/sem hardware; CI desktop gera **AppImage Linux**, NSIS/portable Windows e **DMG/ZIP macOS unsigned**; `check_site` ok |
| 🧩 **Kernel só com uid 501** | H536X: `Firmware` (AImage → uImage gzip) lido via `READCHUNK` read-only (~4,36 MB/7,2 s), **match exato** dos 18 offsets + superroot; retry seguro do Studio nunca roda GhostLock com offsets derivados não validados |
| 📴 **Semp S42R (offline)** | `update.roku.tcl.roku` (AES-128-CBC/IV zero/PKCS7 → TAR) analisado: kernels main/rescue 4.9.118 e offsets derivados — **não validado em TV**, com `os`/modelo/KASLR em `TODO` honesto |
| 🧠 **Porte JS do `fallback_kernel.py` (1.0.3)** | `kernel_engine.js` + **Capstone 5 WASM** no mesmo codebase PC/Android: scan MTD inteligente, ELF/uImage+AImage/gzip/LZMA/XZ/TAR/AES, kallsyms e `ctl_table` → **18 offsets + superroot/flags** com **paridade exata** ao Python (H536X e Semp main/rescue); 69/69 testes |
| 🔐 **Payload runtime-config p/ kernel novo (1.0.4/1.0.5)** | `gx_bind_soft`/`srpatch`/`sroot_tool` leem offsets/superroot de `bin/target.env` (`target_config.h`); app Roku **1.2.8** aceita `bin/kernels.json` dinâmico e `autoApplyRoot`; Studio gera `miragem-roku.zip` em memória com o alvo derivado, instala pelo portal, acompanha root/superroot/manager/SSH, salva `test-result.json` e abre issue de teste no GitHub — **com aviso de risco de panic em kernel não testado** e bloqueio de `TODO`/config inválida |
| 🩹 **Correção 1.0.5 (H536X freeze)** | O freeze da 1.0.4 era no `srpatch` recompilado durante o GhostLock de `grsec_lock`; o app **1.2.3** usa para H536X validado os binários/script **legacy 1.2.0** (`bin/legacy_h536x/`, `--no-prim --allow-lock`), mantendo os binários runtime-config para alvos novos. Teste TV passou: 2222 em ~18,8s, 8090 ~21,7s, `F/L/M=0`, manager/SSH, Home/relaunch sem travar; runtime-config novo ainda sem hardware |
| 🛠️ **Correção 1.0.6 (Loja/slots/Home)** | `apps.sh`/`miragemd`: retag usando o **mesmo ID** do slot (sem `*mir`), overlays de `/nvram/plugins` e `/nvram/system.conf.db` espelhados no chroot do `SdkLauncher` (Home/ECP), restauração de attr/buffers/symlinks/LinkDB no remove e buffers `/api/apps*` ampliados; Loja aceita `Automático`/slots ocultos seguros e tem botão **Abrir app**. Validado na TV: +SBT/767936, oculto 696778 e relógio 5534 instalam/lançam/removem sem sumir; Doom ficou live em 5534 |
| ♻️ **Correção 1.0.7 (reaplicação pós-reboot/root)** | `apps.sh` ganhou `app_is_applied`/`reapply` idempotente; `after_root.sh` (legacy H536X + runtime-config) persiste `apps.sh` e reaplica os `.meta` após superroot/manager/SSH; `miragemd.arm` expõe `POST /api/apps/reapply` e o app **1.2.5** chama ao abrir no manager com root. Validado na TV: pós-boot/root `reapply` → `5534 Doom` live e lançável; reapply repetido `already=true`; remove/reinstala ok; abrir app 1.2.5/Home/input/relaunch mantém Doom; `+SBT` original; root/superroot ativos |
| 🛡️ **Miragem Privacy 1.0.2 / Dumb TV (repo próprio)** | App BrightScript/SceneGraph + agente root em **https://github.com/teogabrielofc/miragem-privacy** ([release v1.0.2](https://github.com/teogabrielofc/miragem-privacy/releases/tag/v1.0.2)): bloqueia ACR/DAI, logs/telemetria, anúncios, voz e update automático via hosts/DNS local, firewall IPv4+IPv6 (72 regras) e **LinkDB persistente no NVRAM real** (11 chaves, bind alias + backup/restore); mantém apps/streaming, Loja, ECP/manager/SSH e casting local. Firewall/hosts são de sessão; LinkDB sobrevive a reboot. Validado na H536X; detalhes em `docs/PRIVACY.md` |
| 🚧 **Correção 1.0.8 (slot screensaver/tema ativo)** | `apps.sh` detecta slot original theme/screensaver visível (`m.hidden` != 1) via backup/attr vivo; `reapply` **migra** o app para slot oculto seguro (`696778`) restaurando o original do slot antigo; `install` recusa novo retag em slot volátil; `is_safe_slot`/`list-slots` exigem `m.hidden=1`. App Roku **1.2.6**/Studio **1.0.8**. Validado TV H536X: Doom migrado `5534 -> 696778` (`live:true`, Home/ECP/launch `doom_ndk`), 5534 restaurado ao Relógio analógico, estável após ocioso; root/superroot ativos |
| 🧷 **Correção 1.0.9 (app SDK em slot oculto + reapply)** | `tools/apps.sh` corrigido define `SDKLauncherSupported=1` no attr vivo/JSON para apps BrightScript/SceneGraph (não-NDK) em slots ocultos de tema/screensaver e adiciona fallback `rawstr` no restore (`avisos=0`); App Roku **1.2.7** com o `apps.sh` novo + Studio **1.0.9**; suíte **69/69** Windows; validado na TV H536X com o app Miragem Privacy em `709724` (`live:true`, UI 1280×720) |
| 🧹 **Correção 1.0.10 (Privacy em repo próprio + hook de remoção)** | App Miragem Privacy movido para https://github.com/teogabrielofc/miragem-privacy (release v1.0.2, LinkDB persistente no NVRAM real via bind alias; firewall/hosts de sessão); repo principal sem `apps/miragem-privacy`/pacote/teste; `tools/apps.sh` (md5 `f59b5439...`) chama `linkdb-restore` antes de remover `privacy`, sem tocar hosts/overlay; App Roku **1.2.8** + Studio **1.0.10**; **65/65** testes Windows |
| 🎛️ **Miragem 1.1.1 / Studio 1.1.1 / app 1.2.10** | **App Roku 1.2.10:** Ajustes com root persistente V2 (status/capacidade + ativar/desativar com confirmação; `data/root_persist_tv.sh` via `/api/tweaks/run`). **Studio 1.1.1:** wizard passo 6 pós-root (persistência com diagnóstico `validated`/`experimental`/`needs_port`/`unsupported` + instalar Privacy), cards no Manager e **aba Loja** (catálogo GitHub com Doom, Miragem NDK, Quake, Fruit Ninja, Half-Life/Xash3D e Miragem Privacy 1.0.2; baixar/validar/upload `/api/store/package/<id>` + `/api/apps/install`/`remove`, slots seguros, estados instalado/live/slot, offline/403); i18n PT/EN/ES **1437 chaves**; `miragemd` com `GET /api/persistence`; Privacy auto no boot nos dois `after_root.sh`. **Root persistente V2 portátil:** bundle V2 legacy H536X validado (`MODE=validated`) ou runtime-config derivado (`MODE=experimental`, validação rígida de `target.env`/`target.json` sem TODO/faixas/grsec), detecção dinâmica do init script/hook; H536X 15.0.4.5537 (legacy) e 15.3.4.2402 (runtime-config/experimental) validados em reboot real. Detalhes em [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md). |
| ⚠️ **Correção 1.0.11 (issue #2: 403 em `/query/apps`)** | **Control by mobile apps = Enabled** documentado em README/QUICKSTART/INSTALL §3.3/STUDIO §0/TESTERS/SITE/landing (PT/EN/ES), separado do dev mode/portal Digest; Studio **1.0.11** detecta 403 em `/query/apps`/ECP (card/aviso acionável, portal Digest preservado, wizard não bloqueia, `test-tv.mjs` `apps.forbidden`), i18n 1268 chaves; app Roku 1.2.8 inalterado; **67/67** testes Windows |
| 🔁 **Root persistente pós-boot V2 (detalhes)** | Hook reversível via init script/`SharedObjectNumPages` detectado por capacidade; V2 aguarda o Application assentar, usa legacy H536X validado (`MODE=validated`) ou runtime-config derivado (`MODE=experimental` com `target.env` estrito) e recria o hook após o `VirtualMemorySettings::Init` (~9 s); `attempts=3`, logs persistentes, `disable` reverte. **H536X 15.0.4.5537 (legacy) e H536X 15.3.4.2402 (runtime-config/experimental) foram validados em reboot real**; demais derivados são experimentais e `needs_port` sem payload. Ver [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md) |

---

## 🧭 Dois métodos de instalação

| | **ParseJSON UAF** (novo) | **Ginga** (preservado) |
|---|---|---|
| **TV** | Roku OS 15.0.4 com dev mode/portal `:80` (inclusive **fora do Brasil**, sem Ginga) | TV com Ginga/ISDB-Tb (Brasil) |
| **Como** | App Roku sideload no slot `dev` (`miragem-roku.zip`), pelo Studio ou `POST /plugin_install` Digest | Pacote USB/DTV Play ou `/installer` via HTTPS + PC com `tools/start_servers.sh` |
| **Root** | ParseJSON UAF → shell uid 501 → GhostLock desacoplado (`rootagent_clean`) → `srpatch`/`sroot_tool` → manager/SSH | Foothold uid 500 (Chromium/V8) → `gx_bind.rld` GhostLock → agente root → manager/SSH |
| **Kernel desconhecido** | Não roda GhostLock; sobe `u501sh` (porta 2223) para coleta/autoport seguro | Gate `kernels.json`/superroot; bloqueia alvo sem superroot |
| **PC obrigatório?** | Só para instalar o app (Studio/portal); após instalado o root é local | Sim, PC na LAN com servidores 471xx |

> O app Roku (1.2.10) checa `http://127.0.0.1:8090/api/status`: **já tem root → manager**; **sem root → instalador** (ParseJSON UAF ou guia Ginga). Em kernel não suportado, coleta via uid 501 e não escreve GOT/GhostLock às cegas.

---

## 📱 Miragem Studio (PC + Android, mesmo codebase)

- **PC:** Electron (`studio/electron/`), HTTP(S)/Digest, TCP persistente, scan LAN, arquivos e ferramentas opcionais do PC.
- **Android:** Capacitor + plugin Java (`MiragemNativePlugin.java`) com HTTP nativo, TCP persistente, scan LAN, arquivos e armazenamento seguro.
- **Núcleo compartilhado (`studio/www/core/`):** Digest/MD5 puro, multipart, portal `/plugin_install`, ECP, descoberta, manager, `u501sh` (PING/ID/STAT/GET/HEAD/READCHUNK/EXEC/PUT/QUIT), MTD scan read-only, GitHub API (issue/PR/dry-run/redação), i18n (1268 chaves), e **`kernel_engine.js` (porte JS completo do `fallback_kernel.py`)**: kallsyms, ELF, uImage+CRC, AImage, gzip/LZMA/XZ, TAR, AES de `update.roku`, **Capstone 5 WASM** Thumb-2 + `ctl_table` → todos os offsets e **superroot/grsec/flags** com paridade exata ao Python (H536X e Semp main/rescue).
- **Assistente (primeira vez):** 6 passos guiados — boas-vindas/idioma, tutorial de dev mode/portal + **Control by mobile apps = Enabled**, IP + senha `rokudev` (vazia/obrigatória), instalar/atualizar o app Miragem (se `/query/apps` der 403, avisa, tenta o portal Digest e permite seguir com aviso; sem bloquear o fluxo quando `device-info` funciona), checar suporte (suportada → abra o app na TV e aperte o botão de root; kernel não validado → texto positivo + coleta uid 501/autoport seguro) e concluir no **Manager**. Retorno pede só IP+senha; botão **Refazer passo a passo** no Manager.
- **Atualizações:** compara o app `dev` da TV com o `miragem-roku.zip` 1.2.10 e **instala/atualiza pelo portal**; consulta GitHub Releases e mostra aviso/link/asset quando há Studio novo (não auto-substitui o binário).
- **Visual:** tema claro Miragem (creme/rosa-lilás/azul acinzentado), wordmark oficial `miragem` em minúsculas, ícones/splash do logo oficial no Windows e Android.
- **Segurança:** nunca grava/flasha MTD/NVRAM/U-Boot; `PUT` só em `/tmp`; não envia firmware/dumps/chaves; token GitHub fica no armazenamento seguro do aparelho e é redigido em logs/pacotes.
- **Port automático + testadores (1.0.11):** com o alvo derivado completo (sem `TODO`), o botão **Gerar payload e tentar root** (wizard/Manager) valida os offsets/superroot, monta um `miragem-roku.zip` **em memória** com `bin/kernels.json` + `bin/target.env` runtime + `autoApplyRoot=true`, instala/atualiza via portal Digest (senha do usuário), lança o app Roku **1.2.10** e acompanha root/superroot/manager/SSH. Se falhar/timeout, salva `test-result.json`/logs e permite abrir issue de teste no GitHub (redigida, labels `teste-de-tv,kernel-port`). **Offset errado em kernel novo pode causar panic/reboot** — aviso explícito, só na própria TV, sem flash/MTD/update; nunca executa com offsets incompletos. Guia: [`docs/TESTERS.md`](docs/TESTERS.md).
- **Build:** Windows 1.1.1 validado (NSIS + ZIP portátil, release v1.1.1); **Linux AppImage**, **macOS DMG/ZIP unsigned** (Gatekeeper) e **APK Android** via GitHub Actions (`studio-android.yml`, `studio-desktop.yml`). Testes: `cd studio && npm test` (runner `scripts/run-tests.mjs`, **74/74**).
- **Senha do portal dev:** definida por você no dev mode da TV; **não há senha padrão**. O campo inicia vazio e é obrigatório para conectar/instalar; fica salvo apenas no `localStorage` do aparelho. **Não confunda** com **Control by mobile apps**: o portal Digest (80) e o ECP (8060) são permissões/configurações separadas na TV.

Detalhes: [`docs/STUDIO.md`](docs/STUDIO.md) e [`studio/README.md`](studio/README.md).

---

## 🧩 Kernel só com uid 501 + autoport

O `tools/fallback_kernel.py` coleta tudo via shell uid 501 (porta 2223, sem root) e gera `kernels.generated.json` + `port-report.json`:

- **H536X / 15.0.4.5537 (validado):** kernel em `Firmware` → AImage `imgARMcCprod` → seção `kind=0x18` (`0x4598000`) → uImage gzip (`0x4598100`); sem root, `--scan-mtd Firmware` lê 4.360.448 B em ~7,2 s, extrai o kernel 9.986.048 B e **casa exatamente** os 18 offsets + `grsec_block`/`grsec_lock`/flags do `kernels.json` conhecido. Rescue H536X (kallsyms próprio) também derivado sem misturar `/proc/kallsyms` live.
- **H536X / 15.3.4.2402 (validado, GhostLock v2):** kernel exato `DDG.34E02402A_@20260822_18:59` derivado pelo `fallback_kernel.py` (`todos=[]`) com os **23 offsets** (18 clássicos + `ghost_buf`, `init_task`, `init_fs`, `init_nsproxy`, `panic_on_oops`) e superroot; validado na TV em root, chroot-escape, superroot (`findtask=0`/`lock=0`, `mount(tmpfs)` real) e reboot persistente V2 runtime-config/experimental (`attempts=0`, hook restaurado).
- **Roku Express 4K 3940X2 / 3940BR2 (validado, GhostLock v2):** OS 16.0.4.853 build `E4H.04E00853A`, kernel `4.9.185-grsec` armv7 sem KASLR (base `0xc0208000`); 23 offsets derivados de `/proc/kallsyms` + disassembly e validados na TV (o `fallback_kernel.py` ainda não extrai o kallsyms embutido dessa imagem — endereços `0xc0...` fora da faixa `0x80000000` do parser). Validado em read, root, chroot-escape (`task->fs=init_fs` + `task->nsproxy=init_nsproxy`) com o `gx_bind_soft` genérico v2 (fallback clássico de 16 B), superroot (`grsec_lock=0` + 12 flags por sysctl) e root+superroot persistentes no boot em 3 reboots reais.
- **Semp S42R (análise offline, não validada em TV):** `update.roku.tcl.roku` decriptado (AES-128-CBC, IV zero, PKCS7, chave pública conhecida) → TAR com `MLG.14E38300A` (main, build-info `DDG.14E38300A`) e `MLG.14R38300A` (rescue); kernels Linux 4.9.118 (2026-08-05) extraídos e offsets/superroot derivados estaticamente (`role=main`/`rescue`). `os` semântico/modelo S42R/`kimage` ficam `TODO` até validar na TV.
- **Método:** kallsyms embutido (Linux 4.9 ARM/Thumb-2), ELF32, uImage com CRC header+data, gzip/lzma/xz, AImage/TAR/squashfs, disassembly Capstone e leitura de `ctl_table` para struct offsets e bloco grsecurity.
- **Limites:** offsets de kernel continuam por build; sem validação em hardware (leitura/root/escape/superroot) não use como alvo verificado.

Saídas: [`brightscript-re/fallback/h536x-mtd-u501/`](https://github.com/teogabrielofc/miragem) e `semp-s42r-update/`; relatório `brightscript-re/KERNEL-AUTOPORT-CONT.md`. Guia: [`docs/PORTING.md`](docs/PORTING.md) · [`docs/KERNELS.md`](docs/KERNELS.md).

---

## 📋 Compatibilidade

| Item | Estado |
|---|---|
| Modelos | Qualquer TV Roku com **dev mode/portal** (ParseJSON UAF) **ou** com **Ginga** (fluxo Ginga, 15.0.4) — verificado no **H536X / Philco PTV24G5YR2CP** e no **Roku Express 4K 3940X2 / 3940BR2** |
| Roku OS | **15.0.4** (`15.0.4.5537` / `G1G.04E05537A`) e **15.3.4** (`15.3.4.2402` / `DDG.34E02402A`) verificados no H536X (GhostLock v2 nesta última); **16.0.4** (`16.0.4.853` / `E4H.04E00853A`) verificado no 3940X2 (GhostLock v2 com fallback clássico); outra build precisa validar offsets/GhostLock |
| Kernel | **Linux 4.9.118 ARMv7** (H536X) e **4.9.185-grsec ARMv7** (3940X2), sem KASLR; outros kernels via autoport/port manual |
| Região | Brasil (Ginga/ISDB-Tb) **ou** fora do Brasil via ParseJSON UAF + dev mode/sideload |
| Root / superroot | Sessão (por boot); superroot obrigatório para apps NDK/multi-plugin/manager |
| Roku OS 16.0 | **Parcialmente validado no 16.0.4 build 853 (issue #3) no 3940X2/3940BR2:** ParseJSON UAF com descoberta dinâmica em runtime → uid 501 → GhostLock v2 (`stamp_mode=classic`, fallback clássico de 16 B; o kernel não tem `/proc/CMA_threshold`) → root/superroot/escape → root+superroot persistentes no boot (3 reboots reais, worker dedicado do port). O 16.x remove a cadeia de certificados do MITM do fluxo Ginga (Ginga/DTV não se aplica) e **outras builds/modelos 16.x seguem não validados** — não atualize para 16.0 sem alvo em `kernels.json`; detalhes em [`docs/KERNELS.md`](docs/KERNELS.md) e [`docs/PARSEJSON-UAF.md`](docs/PARSEJSON-UAF.md) §5 |
| Persistência de root | Não persistente (por sessão/boot); root e superroot são reaplicados no startup enquanto houver sessão. Opcional V2 validada em reboot real no H536X 15.0.4.5537 (legacy), 15.3.4.2402 (runtime-config/experimental) e 3940X2 16.0.4.853 (worker de boot dedicado do port; `gx_bind_soft`/`srpatch` com `stamp_mode=classic` e `after_root` exigindo `lock=0`+`findtask=0` no bundle padrão) |

---

## 🚀 Início rápido

### A) Pelo Miragem Studio (recomendado — ParseJSON, sem Ginga)
1. Baixe e rode `Miragem-Studio-1.1.1-win-x64.exe` (ou o ZIP portátil) no PC; no celular, use o APK do Actions. Na primeira vez o **assistente guiado** abre sozinho.
2. No passo de dev mode, ative o modo desenvolvedor na TV, defina a senha do portal (`rokudev`) e ative **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (separado do dev mode/portal; evita **HTTP 403** em `/query/apps` e falhas de `keypress`/`launch` ECP; em versões antigas: **External control → Network access → Enabled/Default**; alguns modelos: **Mobile app control**).
3. O assistente pede IP + senha (vazia/obrigatória), instala/atualiza o `miragem-roku.zip` e verifica o suporte. Se a TV responder 403 em `/query/apps`, o Studio mostra um aviso acionável: a instalação pelo portal Digest (80) pode continuar funcionando, mas listar/confirmar apps e usar controle remoto/launch ECP dependem de ativar **Control by mobile apps**; nesse caso abra o app Miragem manualmente na TV quando necessário.
4. Se suportada: abra o app Miragem na TV e pressione o botão de root (ParseJSON UAF); o Studio detecta root/manager e abre o **Manager**. Se o kernel ainda não for validado, o Studio explica que o Miragem funciona via **uid 501**, coleta o kernel + autoport (offsets/superroot), e então **Gera payload e tenta root** com um app 1.2.10 runtime-config (com aviso de risco de panic em kernel novo; se falhar, salva `test-result.json`/issue de teste). Nas próximas vezes basta IP + senha (ou use **Refazer passo a passo** no Manager).

### B) Pelo fluxo Ginga (TVs brasileiras com Ginga/ISDB-Tb)
1. Gere o pacote USB no site/`site/index.html` ou use o instalador HTTPS (`/installer`), informando o IP do PC.
2. No PC: `ROKU_TARGET=h536x-15.0.4.5537 ROKU_PC_IP=<ip-do-pc> ROKU_HOST=<ip-da-tv> bash tools/start_servers.sh`.
3. Conecte pela entrada **Antena TV** (app Ginga) ou abra o instalador; ao terminar, use `./tools/tvsh`, `ssh root@<ip-da-tv>` (senha root padrão `miragem`, troque!) ou `tools/tvcmd.py`.

### C) Linha de comando / desenvolvimento
```sh
# Testes leves do repositório/site (leves; o Studio roda testes pesados no Windows/CI)
node tools/build_site.mjs --check && node tools/build.mjs && node tools/check_site.mjs

# Studio (no Windows/CI; não pesado em máquinas de pouca RAM)
cd studio && npm ci && npm test && npm run build:pc

# App Roku (precisa do toolchain ARM em brightscript-re/armel-root)
ARMEL_ROOT=../brightscript-re/armel-root python3 tools/build_parsejson_app.py

# Autoport de kernel (TV com fallback u501sh 2223 ou arquivo local)
python3 tools/fallback_kernel.py --host <ip-da-tv> --port 2223 --scan-mtd Firmware --out ../brightscript-re/fallback/alvo
python3 tools/fallback_kernel.py --update-roku update.roku --out ../brightscript-re/fallback/alvo
python3 tools/test_fallback_kernel.py
```

Guia completo: **[`docs/QUICKSTART.md`](docs/QUICKSTART.md)** · **[`docs/INSTALL.md`](docs/INSTALL.md)**.

---

## 📂 Estrutura do repositório

```
app/          manager.html · installer.html (UI/web do fluxo Ginga)
site/         landing.html · template.html · index.html (gerador USB)
api/          endpoints do site (/api/targets, /api/payload, /api/manager)
apps/         miragem-roku (app Roku 1.2.10: instalador ParseJSON/Ginga + manager + Loja)
              doom-ndk · roku-sdl2 · xash3d · quake · fruitninja (Miragem Privacy: repo próprio)
studio/       Miragem Studio — Electron (PC) + Capacitor Android, núcleo JS compartilhado,
              i18n PT-BR/EN/ES, testes, recursos embutidos
exploit/      gx.c · gx_bind.c · rootagent.c · srpatch.c · parsejson/ (port ParseJSON)
tools/        fallback_kernel.py + test_fallback_kernel.py · build_parsejson_app.py
              miragemd.c/miragemd.arm · tvtransport.py/tvcmd/tvputs · ssh/ · apps.sh
              zipapp.sh · screen.sh · start_servers.sh · auto_root.py · install_manager.sh
docs/         QUICKSTART · INSTALL · STUDIO · PORTING · KERNELS · SUPERROOT · SSH · SITE · RE · ...
kernels.json            tabela de kernels/offsets (GhostLock + superroot)
brightscript_targets.json  layout ParseJSON por build (fallback opcional; dinâmico é o padrão)
payload/      binários publicados por alvo (opcional)
```

---

## 🎮 Apps NDK, DLNA, tela e site

| Recurso | Descrição |
|---|---|
| **Loja de apps** | Catálogo [`miragem-apps/index.json`](https://github.com/teogabrielofc/miragem-apps) no GitHub (Doom, Miragem NDK, Quake, Fruit Ninja, Xash3D/Half-Life); instalados/removidos via manager/`apps.sh`; root+superroot obrigatórios |
| **Apps NDK** | `roku-sdl2` (base SDL2/GLES2/ALSA), `miragem-ndk`, `quake` (shareware Ep.1), `fruitninja` e `xash3d` — **dados proprietários não inclusos** (use suas cópias legais no pendrive quando exigido) |
| **App custom ZIP/DLNA** | `tools/zipapp.sh` (overlay de sessão em slot lançável) e `tools/rmp_dlna.sh` — ver [`docs/RMP-DLNA.md`](docs/RMP-DLNA.md) |
| **Tela no PC** | `tools/screen.sh` / `tvscreen.py` (fb1 por tiles; UI apenas, sem vídeo fb0/áudio) — [`docs/SCREEN.md`](docs/SCREEN.md) |
| **Site/API** | `/`, `/installer`, `/manager`, `/gerador`, `/api/targets`, `/api/payload`, `/api/manager` — [`docs/SITE.md`](docs/SITE.md) |

> Apps NDK, overlays, firewall/hosts do Privacy e o root do fluxo padrão são **de sessão** (não persistem reboot); a exceção opcional é o root persistente V2 da Miragem v1.1.1 em `tools/root_persist.sh` (H536X 15.0.4.5537 legacy e 15.3.4.2402 runtime-config/experimental; ver [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md)), que restaura root/superroot/manager/SSH e reaplica os apps do registro, mas não persiste firewall/hosts do Privacy. Nada de flash/MTD/U-Boot/update de firmware. Dados de Half-Life/Fruit Ninja não são distribuídos; detalhes nos READMEs de cada app.

---

## 🔧 Portar para outro kernel

1. Rode o app em modo fallback (ou abra o shell uid 501 na porta 2223) e colete: `python3 tools/fallback_kernel.py --host <tv> --port 2223 --scan-mtd Firmware --out outro-alvo`; alternativamente use seu `update.roku` com `--update-roku`.
2. Revise `kernels.generated.json`/`port-report.json`: campos `TODO` não foram derivados com segurança — não invente offsets.
3. Valide na **sua** TV leitura, root e escape + **superroot** (obrigatório: `grsec_block`/flags; `docs/SUPERROOT.md` §1.1).
4. Adicione a entrada em [`kernels.json`](kernels.json), e se necessário o layout do `libBrightScript`/libc em `brightscript_targets.json`, seguindo [`docs/PORTING.md`](docs/PORTING.md) e [`docs/KERNELS.md`](docs/KERNELS.md). Abra um PR usando o template.

---

## ⚠️ Aviso e limites

- Use **somente na sua TV**. O fluxo Ginga usa MITM/exploit V8 e o GhostLock explora o kernel: pode haver implicações legais/termos de uso em aparelhos de terceiros.
- **Por padrão, root/superroot/SSH/manager são de sessão** e se perdem no reboot; reaplique/ative no app. Opcionalmente o root persistente V2 (**Miragem v1.1.1 / app 1.2.10 / Studio 1.1.1**) detecta o mecanismo de hook na TV e restaura root/superroot/manager/SSH automaticamente no boot; **H536X 15.0.4.5537 (legacy) e H536X 15.3.4.2402 (runtime-config/experimental) foram validados em reboot real**, demais alvos derivados são experimentais com `target.env` validado e `needs_port` quando faltam offsets (ver [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md)). O Privacy é reaplicado no boot automaticamente; firewall/hosts continuam de sessão.
- **Offsets de kernel são específicos por build**; offsets errados podem causar panic/corrupção. A Semp S42R ainda **não foi validada em TV**.
- **SSH:** usa chave pública opcional ou senha root padrão **`miragem`** em `/nvram/miragem/ssh/shadow` — troque com `tools/ssh_setup.sh --password 'nova'`. As portas legadas **2222/2323** não têm autenticação enquanto os agentes estão ativos; desligue quando não usar (`docs/SSH.md`).
- **Senha do portal dev:** definida por você; o Studio não possui valor padrão e exige que você a digite (salva apenas localmente).
- **HTTP 403 em `/query/apps` / ECP:** ative **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** na TV (separado do dev mode/portal Digest). O `POST /plugin_install` (portal 80) pode funcionar mesmo com 403 em `/query/apps`, mas confirmação/lista de apps, `keypress` e `launch` ECP podem falhar até ativar.
- Nada de firmware, `.pkg`/`.jwt`, certificados, chaves, serial/MAC ou credenciais no repositório. Sem flash/MTD/U-Boot/update.

---

## 🩹 Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| **HTTP 403 em `/query/apps`** (ou keypress/launch ECP falham; `/query/device-info` ainda responde) | **Control by mobile apps** desabilitado/limitado (`Disabled`/`Limited`/`Default`) — não é a senha do portal nem o dev mode | Na TV: **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (versões antigas: **External control → Network access → Enabled/Default**; alguns modelos: **Mobile app control**). Re-detecte no Studio. A instalação pelo portal Digest (80) é separada e pode continuar funcionando; se o launch ECP continuar bloqueado, abra o app Miragem manualmente na TV. |
| Studio pede senha / portal recusa Digest (401) | Senha do portal `rokudev` não definida ou errada | Defina/lembre a senha no dev mode da TV e digite no campo (vazio/obrigatório); use **dry-run** para testar o Digest. `Control by mobile apps` não substitui essa senha. |

---

## 📚 Documentação

| Documento | Conteúdo |
|---|---|
| [`docs/QUICKSTART.md`](docs/QUICKSTART.md) | Do zero ao root (ParseJSON UAF/Studio e Ginga), portas e problemas comuns |
| [`docs/PERSISTENCE.md`](docs/PERSISTENCE.md) | Root persistente pós-boot V2 (Miragem 1.1.1 / app 1.2.10 / Studio 1.1.1): detecção por capacidade, bundle portátil validated/experimental/needs_port, Privacy auto no boot, comandos, riscos/rollback e limites |
| [`docs/INSTALL.md`](docs/INSTALL.md) | Instalação detalhada, releases, loja de apps, fallback/autoport |
| [`docs/STUDIO.md`](docs/STUDIO.md) | Miragem Studio: arquitetura, uso, idiomas, wizard, payload runtime-config, build/CI e segurança |
| [`docs/TESTERS.md`](docs/TESTERS.md) | Guia de testadores em TVs/kernels novos: risco, fluxo do Studio, coleta, retry, `test-result.json` e issue |
| [`docs/MIRAGEM-ROKU-APP.md`](docs/MIRAGEM-ROKU-APP.md) | App Roku 1.2.10: instalador/manager/loja/idioma/logo e testes |
| [`docs/PORTING.md`](docs/PORTING.md) · [`docs/KERNELS.md`](docs/KERNELS.md) | Portar kernel/GhostLock, schema `kernels.json`, autoport uid 501 |
| [`docs/PARSEJSON-UAF.md`](docs/PARSEJSON-UAF.md) | ParseJSON UAF explicado: bug do interning de strings, objetos falsos `roString`/`roByteArray`, descoberta dinâmica e GhostLock até root/superroot |
| [`docs/PRIVACY.md`](docs/PRIVACY.md) | Miragem Privacy ELF nativo integrado (2.0.0): config allowlist `/nvram/miragem/autostart.conf`, LinkDB persistente/backup, firewall IPv4+IPv6 com degradação 15.3.4, UI em Ajustes, migração/rollback; repo `miragem-privacy` antigo congelado |
| [`docs/SUPERROOT.md`](docs/SUPERROOT.md) | Superroot/grsecurity, multi-plugin/NDK, ZIP/DLNA |
| [`docs/SSH.md`](docs/SSH.md) | Dropbear SSH/SCP/SFTP, senha/chave, legacy 2222/2323 |
| [`docs/SITE.md`](docs/SITE.md) | Site/API/gerador, build e deploy |
| [`docs/NDK.md`](docs/NDK.md) · [`docs/NDK-APPS.md`](docs/NDK-APPS.md) · [`docs/NDK-SEM-DEV.md`](docs/NDK-SEM-DEV.md) | Apps nativos NDK e caminhos sem dev mode |
| [`docs/RE.md`](docs/RE.md) · [`docs/LEGAL.md`](docs/LEGAL.md) · [`SECURITY.md`](SECURITY.md) | Engenharia reversa/limites, termos e segurança |

---

<p align="center">
  <strong>EN (short):</strong> Miragem is a homebrew installer/manager for Roku TVs with two root paths — Ginga/DTV Play (Brazil, preserved) and ParseJSON UAF (dev-mode sideload, no Ginga, runtime address discovery) — plus Miragem Studio (PC Electron + Android Capacitor, PT-BR/EN/ES), a GitHub-backed app store, and uid-501 read-only kernel/autoport tooling. **Before connecting:** on the TV enable **Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled** (separate from dev mode/the Digest portal password; older versions: External control → Network access; some models: Mobile app control). Without it, `/query/apps` may return **HTTP 403** and ECP keypress/launch may fail, while `/query/device-info` may still answer. Verified on H536X / OS 15.0.4.5537 and 15.3.4.2402 / Linux 4.9.118; Semp S42R is offline-only, not TV-validated. Session-only root/superroot; no firmware flashing. Own-device research only.<br><br>
  <strong>ES (breve):</strong> Miragem instala root/gestor en TVs Roku por dos métodos — Ginga (Brasil, preservado) y ParseJSON UAF (dev mode/sideload, sin Ginga, descubrimiento dinámico) — con Miragem Studio (PC + Android, PT/EN/ES), tienda de apps desde GitHub y autoport de kernel vía uid 501 (solo lectura). **Antes de conectar:** activa en la TV **Configuración → Sistema → Configuración avanzada del sistema → Control por apps móviles → Acceso a la red → Habilitado** (en inglés: Settings → System → Advanced system settings → Control by mobile apps → Network access → Enabled; es independiente del dev mode/contraseña del portal Digest; versiones antiguas: Control externo → Acceso a la red; algunos modelos: Mobile app control). Sin esto, `/query/apps` puede responder **HTTP 403** y fallar keypress/launch ECP, aunque `/query/device-info` siga respondiendo. Verificado en H536X / Roku OS 15.0.4.5537 y 15.3.4.2402 / Linux 4.9.118; Semp S42R solo offline, sin validar en TV. Solo para tu propio equipo.
</p>

<p align="center">
  <a href="LICENSE">MIT</a> · <a href="SECURITY.md">Segurança</a> · <a href="docs/LEGAL.md">Legal</a> · <a href="https://github.com/teogabrielofc/miragem/releases/tag/v1.1.1">Release v1.1.1</a>
</p>
