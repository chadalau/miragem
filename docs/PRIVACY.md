# Miragem Privacy — “Dumb TV” (bloqueio de ACR, telemetria, anúncios, voz e updates automáticos)

**Status (2026-12-22):** app novo **Miragem Privacy 1.0.1** (Roku `major.minor.build` = 1.0.1) em
`apps/miragem-privacy/` (BrightScript/SceneGraph puro, sem binário nativo) +
agente root `tools/privacy.sh`. Validado ao vivo na TV H536X/Philco
PTV24G5YR2CP (Roku OS **15.0.4.5537**, ARMv7, root+superroot de sessão),
sem flash/MTD/U-Boot, sem atualização de firmware e sem reboot proposital.

- Pacote: `apps/miragem-privacy/dist/miragem-privacy.zip` (= cópia em
  `store/packages/miragem-privacy.zip`) — **337.930 B**, md5
  `29fa309b906dea231dded4dfdbd1e142`, SHA-256
  `13028267384c3906643e6878aad5fe0ce422914dd52d31d51896185c86ba24f3`.
  > A validação ao vivo na TV usou o build funcional `e2f2345c...` (mesmo
  > `privacy.sh`/regras/mounts); o pacote publicado **1.0.1** difere apenas no
  > texto de versão/rodapé da UI.
- Agente root embutido em `data/privacy.sh` (fonte: `tools/privacy.sh`, md5
  `813a24ee376c0d16086f90fe248af9f8`).
- Slot usado na TV de validação: `709724` (screensaver oculto “Passeio de verão
  no parque”, oculto/seguro; `remove` restaura o original). Outros slots ocultos
  seguros livres: `696684`, `696832`, `55545` (ver `apps.sh list-slots`).

Este app **não bloqueia todo o tráfego**. Ele bloqueia coleta/ACR/telemetria/
anúncios/voz/atualização automática do Roku OS e mantém apps de streaming,
Loja, casting local, ECP, manager, SSH/shell e a rede local funcionando.

## 1. Como funciona

### 1.1 App Roku (`apps/miragem-privacy/`)

- `source/main.brs` + `components/PrivacyScene.*`: SceneGraph com UI PT/EN/ES
  (locale automático da TV via `roDeviceInfo.GetCurrentLocale`), estado da
  proteção, métricas (firewall/DNS/LinkDB/root), botão **Ativar proteção** /
  **Desativar e restaurar**, **Atualizar status** (Replay também atualiza) e
  painel do que bloqueia / do que continua funcionando.
- `components/PrivacyTask.*`: Task HTTP assíncrona que chama o manager local
  `POST http://127.0.0.1:8090/api/tweaks/run` (endpoint root já existente do
  `miragemd`) com o script `pkg:/data/privacy.sh` prefixado por
  `MODE=status|apply|restore` e codificado em base64 + URL-encode. A resposta
  é trocada por arquivos em `tmp:/` + campo booleano `done` (contorna o fato de
  campos primitivos de Task não estarem prontos no observador neste OS).
  O app tem timeout próprio (40 s) além do timeout da Task (35 s).
- Ao abrir: `GET`/status via tweaks; se a preferência for `auto`/`on` e a
  proteção não estiver ativa, chama `apply` **automaticamente**. Se a
  preferência for `off`, mostra “Proteção desativada” sem reaplicar. Sem
  manager/root, explica como abrir o Miragem e reativar root+superroot; OK ou
  Replay tenta de novo.
- Não usa binário nativo, não altera DRM/Widevine, não grava em MTD/flash.

### 1.2 Agente root (`tools/privacy.sh`)

Tudo é de sessão/RAM; a única persistência é `/nvram/miragem/privacy/`
(`enabled` e backup das chaves LinkDB originais em `backup/linkdb.tsv`):

1. **DNS/hosts locais**
   - Gera `/tmp/miragem/privacy/hosts` (tmpfs) com `localhost/loopback` +
     os domínios bloqueados apontando para `127.0.0.2` (A) e `::1` (AAAA).
   - Faz `mount --bind` do arquivo sobre `/etc/hosts` (glibc/NSS) e sobre
     `/var/run/dnsmasq/etc/hosts` (chroot do dnsmasq), **empilhando** sobre o
     mount original (ro squashfs) sem editá-lo.
   - Envia `SIGHUP` ao `dnsmasq` (recarrega hosts e limpa cache).
   - No restore, desmonta somente os mounts cujo topo é o nosso tmpfs
     `/miragem/privacy/hosts` e reenvia `SIGHUP`.
2. **Firewall (iptables/ip6tables legados do kernel, já presentes na TV)**
   - Cadeias próprias `MIRAGEM_PRIVACY` (IPv4) e `MIRAGEM_PRIVACY6` (IPv6) em
     `OUTPUT` (jump idempotente).
   - Libera (RETURN) loopback, `10/8`, `172.16/12`, `192.168/16`,
     `169.254/16`, multicast/link-local (`224/4`, `ff00::/8`, etc.) e
     rejeita rapidamente o sinkhole `127.0.0.2`.
   - Rejeita payloads que contenham os padrões de hostname em TCP 80/443 e
     QUIC UDP 443 (`-m string --algo bm`, `REJECT --reject-with tcp-reset` /
     `icmp-port-unreachable` / `icmp6-port-unreachable`). Cobre SNI/Host em
     texto claro mesmo se um app ignorar `/etc/hosts`/dnsmasq, sem tocar em
     tráfego de apps para domínios permitidos.
   - Padrões: `logs.roku.com`, `sw-update.cs.roku.com`, `update.roku.com`,
     `component-cdn.cs.roku.com`, `lat-services.api.data.roku.com`,
     `ads.roku.com`, `cores.roku.com`, `voice.roku.com`,
     `wakeword4.cti.roku.com`, `samples.voice.cti.roku.com`.
   - `apply` limpa e recria as cadeias sem duplicar jumps/regras; `restore`
     remove jumps/cadeias e deixa `iptables-save`/`ip6tables-save` iguais ao
     estado original (exceto contadores).
3. **LinkDB (sessão/overlay do `apps.sh`)**
   - `/bin/linkdbedit /nvram/system.conf.db -s <chave> <valor>` nas chaves
     oficiais (whitelist `/etc/system.conf.whitelist`):
     | Chave | Valor aplicado | Efeito pretendido |
     |---|---|---|
     | `ACR/Enabled` | `false` | desliga ACR |
     | `ACR/Authorize` | `false` | não autoriza ACR |
     | `ACR/AutoSuggestEnabled` | `false` | sem auto-sugestão baseada em ACR |
     | `ACR/Backoff` | `false` | sem backoff de ACR |
     | `ACR/DAI/Enabled` | `false` | desliga ACR/DAI |
     | `ACR/DAI/Authorize` | `false` | não autoriza ACR/DAI |
     | `AdIdTrackingDisabled` | `true` | limita rastreio por AdID |
     | `IsOptOutVoice` | `true` | opt-out de voz |
     | `HbbTVDoNotTrack` | `true` | sinal DNT HbbTV |
     | `Bluetooth/AutoUpdate` | `false` | sem auto-update Bluetooth |
     | `Bluetooth/AuxDataAutoUpdate` | `false` | sem auto-update auxiliar BT |
   - Antes de alterar, faz backup único do valor original (presente/ausente)
     em `/nvram/miragem/privacy/backup/linkdb.tsv`; `restore` volta cada chave
     ao valor original (`-s` ou `-u`). Reaplicar não sobrescreve o backup.
   - Observação: com o overlay de LinkDB do `apps.sh` ativo, essas chaves valem
     na sessão; após reboot o LinkDB base volta e o app reaplica ao abrir.
4. **Estado/preferência**: `/nvram/miragem/privacy/enabled`
   (`1` = ativa, `0` = desativada pelo usuário, ausente = `auto`). O estado
   `apply`/`restore` sempre imprime um JSON compacto de status (usado pelo app
   e por `tools/tvcmd.py`).

### 1.3 Correção em `tools/apps.sh` para app SDK em slot oculto de tema/screensaver

Instalar um app **BrightScript/SceneGraph** (não-NDK) num slot oculto de
tema/screensaver falhava no launch (`503`/`EXIT_APP_ERROR`): o attr original do
tema tem `m.SDKLauncherSupported="0"`, e o Roku recusa abrir o app assim.
`tools/apps.sh` agora:
- no `write_patch_script` (install), para app não-NDK, grava
  `SDKLauncherSupported=1` no attr vivo via `patchtool rawstr` (a busca
  `attrset` não encontra essa chave na árvore do attr);
- no `write_patched_attr_json`, sincroniza `m.SDKLauncherSupported="1"`;
- no `restore_memory_attr` (remove), adiciona fallback `rawstr` para restaurar
  valores SSO quando `attrset` falha, devolvendo o attr original sem avisos.

NDK continua com `SDKLauncherSupported` original (0/ausente) e
`ndk_app_path` como antes.

## 2. Domínios bloqueados — evidência vs. inferência

Todos os domínios abaixo são gravados no hosts local/DNS e os padrões no
firewall; o script é a fonte de verdade (`tools/privacy.sh`).

| Domínio/padrão | Categoria | Evidência nesta TV/build |
|---|---|---|
| `logs.roku.com` | logs/telemetria | `/etc/init.d/S68rclogd` (`RCLOG_SERVER=https://liberty.logs.roku.com/cgi-bin/putlog`), `/bin/rclogd` (`scribe.logs.roku.com`), `/etc/CurlPolicy.json` (`scribe.logs.roku.com`) |
| `liberty.logs.roku.com` | logs/telemetria | argumento do processo `rclogd` em `/etc/init.d/S68rclogd` |
| `scribe.logs.roku.com` | logs/telemetria | string em `/bin/rclogd` e lista de `/etc/CurlPolicy.json` |
| `sw-update.cs.roku.com` | atualização de OS | string em `/bin/Application` e `/bin/SdkLauncher` |
| `update.roku.com` | atualização (legado/defensivo) | **não** encontrado em strings desta build; mantido por ser host histórico de update e já sinkholado no DNS da rede local; inferido |
| `component-cdn.cs.roku.com` | atualização de componentes/remotes | `/nvram/ServiceConfig.json`, `/nvram/config_service/*.json` e URLs `RemoteComponent/*/Url` no LinkDB |
| `lat-services.api.data.roku.com` | analytics/dados | URL `https://lat-services.api.data.roku.com` em `/bin/Application` |
| `i.ads.roku.com` | anúncios | URL `https://i.ads.roku.com/` em `/bin/Application` |
| `identity.ads.roku.com` | anúncios/AdID | URLs `https://identity.ads.roku.com/v1/...` em `/bin/Application` |
| `liberty.cores.roku.com` | upload/analytics | URL `/cgi-bin/st` em `/bin/Application`; DNS externo aponta para `core-upload-*` (interpretação: upload/telemetria) |
| `giga.cores.roku.com` | upload/analytics | URL `https://giga.cores.roku.com/cgi-bin/st` em `/bin/Application` |
| `voice.roku.com` | voz/áudio | string em `/bin/Application` |
| `voice-service.voice.roku.com` | voz/áudio | strings em `/bin/Application` e `/nvram/ServiceConfig.json` |
| `hints.voice.roku.com` | voz/áudio | string em `/bin/Application` e `ServiceConfig.json` |
| `wakeword4.cti.roku.com` | wakeword/áudio | URL `https://wakeword4.cti.roku.com:20001/...` em `/bin/Application` |
| `samples.voice.cti.roku.com` | voz/áudio | string em `/bin/Application` |

**Não incluídos por não terem evidência nesta build:** `acr.roku.com`,
`telemetry.roku.com`, `data.roku.com` (o ACR é desligado via LinkDB e os
endpoints de logs/upload conhecidos são bloqueados). **Mantidos permitidos**
(para não quebrar apps/Loja/Home/casting): `api.roku.com`,
`channels.roku.com`, `device.roku.com`, `device-group.roku.com`,
`keysvc.cs.roku.com`, `captive.roku.com`, `image.roku.com`,
`images.sr.roku.com`, `assets.sr.roku.com`, `search.roku.com`,
`www.roku.com`, `cloudservices.roku.com`, `roku-device-activate.web.roku.com`,
`tts.cti.roku.com`, `AirPlay/HomeKit/DIAL/SSDP/mDNS` locais, etc.

## 3. O que continua funcionando

Testado na TV após aplicar: Home/ECP 8060, manager 8090, SSH 22, shell 2222,
Loja/manager Miragem, inicialização de apps (**+SBT** aberto via ECP com
`active-app` confirmado), entrada `tvinput.hdmi1` (Xbox) restaurada, portas de
casting locais ouvindo (TCP 7000 AirPlay, 8080/8088/8089 DIAL/áreas Roku,
UDP 5353 mDNS, UDP 1900 SSDP, 7250 AirPlay etc.), DNS/HTTPS para domínios
permitidos (`api.roku.com`, `channels.roku.com`, `example.com`) e
`rclogd`/`dnsmasq`/`mdnsd`/`airplayd` vivos. DRM/Widevine não é tocado; apps
de terceiros continuam coletando o que coletam por conta própria (o bloqueio
é dos domínios Roku listados + ajustes do sistema).

## 4. Instalar, usar, remover

Pré-requisitos: root+superroot ativos na TV (sessão) e manager `miragemd` em
`127.0.0.1:8090` (com o endpoint `/api/tweaks/run`).

```sh
# build (local, sem rede/TV):
python3 apps/miragem-privacy/make_assets.py      # opcional (ícones/splash)
python3 tools/build_privacy_app.py --store       # gera dist/ + store/packages/

# instalar via manager/Miragem Studio (uploads do pacote):
#  POST /api/store/package/privacy (binário do ZIP)
#  POST /api/apps/install/privacy?slot=709724
# ou, com o pacote em store/packages/ e o tools/apps.sh atual no PC:
ROKU_HOST=192.168.1.100 bash tools/apps.sh install privacy 709724

# abrir: ECP /launch/709724 (ou tile “Miragem Privacy” na Home/aba Loja)
# a proteção é aplicada automaticamente ao abrir (preferência enabled=1/auto)
# desativar/restaurar: botão “Desativar e restaurar” (OK) ou:
curl -X POST http://192.168.1.100:8090/api/tweaks/run ... (script restore)
# remover o app (restaura o slot/tema original; proteção deve ser desativada antes):
curl -X POST http://192.168.1.100:8090/api/apps/remove/privacy
```

O `tools/privacy.sh` também pode ser testado direto via shell root:
`sh /tmp/miragem/privacy-dev.sh status|apply|restore` (usado nos testes).

**Após reboot:** root/superroot/manager/SSH e as regras são de sessão. Fluxo:
1) abrir o app **Miragem** (1.2.6) e aplicar root+superroot (ParseJSON UAF);
2) abrir o **Miragem Privacy** — ele vê `enabled=1` persistido em
`/nvram/miragem/privacy/enabled`, chama `apply` automaticamente e reaplica
hosts/firewall/LinkDB (o backup original das chaves LinkDB fica persistido).
O `after_root.sh`/`apps.sh reapply` do app Miragem reinstala o app no slot
registrado, mas **não** aplica o firewall sozinho; por isso o app é aberto
uma vez após o root. O app Miragem **1.2.7** / Studio **1.0.9** já traz o
`tools/apps.sh` corrigido (ver §1.3) para o reapply abrir o app SDK no slot
oculto sem intervenção manual.

## 5. Limitações e riscos

- **Sessão/RAM:** firewall, hosts e LinkDB overlay não sobrevivem a reboot;
  `enabled`/backup em `/nvram/miragem/privacy` sim. Nada é gravado em
  firmware/MTD/flash.
- **Dependência do root local:** o app usa o endpoint root já existente do
  manager (`POST /api/tweaks/run`, sem autenticação, escutando em
  `0.0.0.0:8090`). Isso é uma característica de segurança do manager atual,
  não algo criado por este app; recomenda-se rede confiável/firewall no PC.
- **DNS vs. SNI:** hosts/dnsmasq cobrem resoluções normais; apps com DoH/DoT/
  IP fixo só são contidos se o SNI/Host/QUIC em texto claro contiver um dos
  padrões. ESNI/ECH, IP literal ou domínio novo não listado não são
  bloqueados. Por isso a lista é curta e baseada em evidência; para ampliar,
  edite `tools/privacy.sh` (DOMAINS/PATTERNS) e reempacote.
- **Atualizações/apps:** bloquear `update.roku.com`/`component-cdn` pode
  impedir também atualização manual de firmware/remotes; apps que usem
  `logs.roku.com` para telemetria própria deixam de enviar logs (esperado).
  Se algum app de terceiro depender de um domínio bloqueado, remova-o da
  lista; os domínios de catálogo/conta/CDN de apps não foram bloqueados.
- **LinkDB:** os flags oficiais foram aplicados/restaurados e lidos por
  `linkdbedit`; não foi feita validação visual dentro de Settings > Privacy
  nem medição de tráfego ACR em tempo real (o ACR já estava com
  `ACR/Authorize=false`/`DAI/Enabled=false` antes). O bloqueio de rede cobre
  os endpoints de logs/upload/ads/update/voz.
- **Casting:** foram verificados listeners locais (AirPlay 7000/7250, DIAL,
  SSDP 1900, mDNS 5353) e permissoes de rede local; **não** foi feito teste
  físico de espelhamento AirPlay/HomeKit com iPhone real.
- **Slot oculto:** o app ocupa um slot de tema/screensaver oculto seguro na
  RAM (na validação `709724`, screensaver oculto). `remove` restaura attr,
  attr JSON, LinkDB e zip original do slot. Atualizar o pacote no mesmo slot
  **depois de ele já ter sido montado pelo ZipMountServer** pode reutilizar
  um loop antigo (inode deletado) até reiniciar o daemon/slot; em
  instalação/atualização normal escolha slot ainda não montado ou reinstale
  antes de abrir o app. Durante os testes, vários slots ocultos foram usados
  e restaurados; após o reboot de recuperação o pacote final foi instalado
  limpo em `709724`.
- **Reboot durante validação:** durante os testes a TV reiniciou inesperadamente duas vezes
  (uma durante um restore e outra numa tentativa de re-root); root/superroot
  foram recuperados abrindo o app Miragem e aplicando ParseJSON UAF. Os
  restore/apply já haviam passado em execuções anteriores; o estado final foi
  revalidado após a recuperação (ver `brightscript-re/PRIVACY-APP.md`).
  Não foi possível atribuir a causa dos reboots com certeza (script de
  restore e/ou fluxo de root/watchdog); não foram reproduzidos novamente
  após a recuperação.

## 6. Arquivos

- `apps/miragem-privacy/` — fontes do app (`manifest`, `source/main.brs`,
  `components/PrivacyScene.*`, `components/PrivacyTask.*`), `make_assets.py`,
  imagens, `package.py`, `README.md`, `dist/miragem-privacy.zip`.
- `tools/privacy.sh` — agente root (embutido como `data/privacy.sh` no ZIP).
- `tools/build_privacy_app.py` — build/empacotamento (wrapper de
  `apps/miragem-privacy/package.py`).
- `tools/apps.sh` — correção `SDKLauncherSupported` + restore `rawstr`.
- `store/index.json` e `store/packages/miragem-privacy.zip` — entrada e pacote
  para a Loja/fallback local.
- `studio/tests/privacy-app.test.mjs` — testes leves de estrutura/artefato.
- `brightscript-re/PRIVACY-APP.md` — relatório de evidências e limitações.
