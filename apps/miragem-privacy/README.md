# Miragem Privacy — app Roku “Dumb TV” (bloqueio de ACR/telemetria/updates)

App separado do ecossistema Miragem, **BrightScript/SceneGraph puro** (sem
binário nativo/NDK), que aplica proteção de privacidade na TV com
root+superroot ativos e mantém apps/casting funcionando.

- **ID:** `privacy`; versão `1.0.1` (manifest `major 1 / minor 0 / build 1`; Roku exibe `major.minor.build`).
- **Pacote:** `dist/miragem-privacy.zip` (337.930 B, md5
  `29fa309b906dea231dded4dfdbd1e142`, SHA-256
  `13028267384c3906643e6878aad5fe0ce422914dd52d31d51896185c86ba24f3`),
  também em `store/packages/miragem-privacy.zip`.
- **Dependência:** manager `miragemd` em `127.0.0.1:8090` com
  `/api/tweaks/run` (root) e root+superroot de sessão.

## O que faz

1. **DNS/hosts locais:** `/etc/hosts` e o hosts do chroot do dnsmasq (bind
   tmpfs, sem editar squashfs) apontam 16 domínios de ACR/logs/telemetria/
   ads/voz/update para `127.0.0.2`/`::1`; `SIGHUP` recarrega o dnsmasq.
2. **Firewall:** cadeias `MIRAGEM_PRIVACY`/`MIRAGEM_PRIVACY6` em OUTPUT
   rejeitam SNI/Host/QUIC em texto claro (TCP 80/443, UDP 443) contendo os
   padrões dos domínios bloqueados; loopback, LAN, link-local e multicast
   são liberados; o resto do tráfego segue normal.
3. **LinkDB:** desliga ACR/DAI/auto-sugestão, `AdIdTrackingDisabled=true`,
   `IsOptOutVoice=true`, `HbbTVDoNotTrack=true`, auto-update Bluetooth off;
   guarda o original em `/nvram/miragem/privacy/backup/linkdb.tsv` e restaura
   fielmente no `restore`.
4. **Preferência:** `/nvram/miragem/privacy/enabled` (`1`/`0`/ausente=auto).
   Ao abrir, se estiver ativa/auto e inativa, aplica automaticamente;
   “Desativar e restaurar” remove tudo e volta ao estado original.

Nada é gravado em firmware/MTD/flash; tudo é sessão/RAM e some no reboot.
Após reboot: abra o **Miragem**, reative root+superroot e abra este app para
reaplicar (o backup/preferência permanecem em `/nvram/miragem/privacy`).

## UI

- Tema próprio (fundo escuro/menta, escudo/cadeado), PT/EN/ES automático.
- Estado (ativa/desativada/inativa/parcial/offline), métricas de firewall
  (IPv4+IPv6, regras e bloqueios), DNS/hosts, LinkDB e root/superroot.
- Ações: **Ativar/Reaplicar proteção**, **Desativar e restaurar**,
  **Atualizar status**; OK confirma, ↑↓ escolhe, Replay atualiza, Back sai.
- Painel com domínios/categorias bloqueadas e o que continua funcionando
  (apps/streaming, Loja, cast local, ECP/manager/SSH, HDMI/Xbox).

## Estrutura

```
manifest                 título/subtítulo/ícones/splash (ui FHD/HD)
source/main.brs          entrada roSGScreen -> PrivacyScene
components/PrivacyScene.xml/.brs   UI, i18n PT/EN/ES, estado e ações
components/PrivacyTask.xml/.brs    POST assíncrono ao manager + tmp:/ resposta
images/                  ícones, splash, logo, escudo (gerados por make_assets.py)
make_assets.py           gera PNGs (PIL, sem rede)
package.py               empacota dist/miragem-privacy.zip + tools/privacy.sh
README.md                este arquivo
```

Fonte do agente root: `tools/privacy.sh` (copiado para `data/privacy.sh` no
ZIP). Build: `python3 tools/build_privacy_app.py [--store]`.

## Instalação/uso

```sh
ROKU_HOST=192.168.1.100 bash tools/apps.sh install privacy 709724
# ou via manager: POST /api/store/package/privacy + POST /api/apps/install/privacy?slot=709724
```

Use um slot oculto seguro livre (`apps.sh list-slots`: `709724`, `696684`,
`696832`, `55545`...). O `tools/apps.sh` do app Miragem **1.2.7** / Studio
**1.0.9** libera `SDKLauncherSupported=1` para app SDK em slot de
tema/screensaver. **Cuidado:** o restore mexe em mounts de `/etc/hosts` e já
coincidiu com reboot durante a validação; use em janela de manutenção e
mantenha o Miragem à mão. Para remover e restaurar o slot original:

```sh
ROKU_HOST=192.168.1.100 bash tools/apps.sh remove privacy
```

Detalhes completos (domínios/evidências, limitações, riscos e testes):
[`../../docs/PRIVACY.md`](../../docs/PRIVACY.md) e
`brightscript-re/PRIVACY-APP.md`.
