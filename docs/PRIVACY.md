# Miragem Privacy — movido para repositório próprio

O app **Miragem Privacy (Dumb TV)** e o agente root `privacy.sh` agora vivem no
repositório próprio [github.com/teogabrielofc/miragem-privacy](https://github.com/teogabrielofc/miragem-privacy) (self-contained,
versão **1.0.2**, release [v1.0.2](https://github.com/teogabrielofc/miragem-privacy/releases/tag/v1.0.2); persistência do LinkDB no
NVRAM real via bind alias, firewall/hosts de sessão).

Este repositório principal (`miragem-repo`) mantém apenas o `tools/apps.sh`
(instalador/removedor de apps, incluindo a correção `SDKLauncherSupported` e o
hook de remoção que restaura o LinkDB real+overlay do app `privacy`). O pacote
`miragem-privacy.zip` e a entrada `privacy` do catálogo local foram removidos
daqui; o catálogo remoto `miragem-apps` lista `privacy` 1.0.2 (`packages/miragem-privacy.zip`).

## Auto-aplicação no boot com root persistente (Miragem 1.1.1 / app Roku 1.2.10)

Com o root persistente V2 ativo (ou qualquer root automático que rode
`after_root.sh`), o **Miragem Privacy é aplicado automaticamente no boot** se
estiver instalado e habilitado (`/nvram/miragem/apps/privacy.meta` existe e
`/nvram/miragem/privacy/enabled` ≠ `0`), **sem precisar abrir o app Privacy**:

- `tools/roku_after_root.sh` e `tools/legacy_h536x/roku_after_root.sh` chamam
  `privacy_auto_apply` depois de `apps.sh reapply`/manager/SSH (inclusive no
  bundle V2 do app 1.2.10);
- usa o script persistido `/nvram/miragem/privacy/privacy.sh` ou extrai
  `data/privacy.sh` de `/nvram/miragem/apps/packages/privacy.zip` para um
  temporário em `/tmp` e executa `sh ... apply` (firewall IPv4/IPv6,
  hosts/DNS e LinkDB idempotentes);
- **nunca** chama `restore`, não desmonta `/etc/hosts` nem o overlay de
  `/nvram/system.conf.db`, e falhas são apenas logadas
  (`/tmp/miragem/privacy-boot.log` e `/tmp/appx/after.log`) sem impedir o
  `DONE`/manager/SSH;
- o firewall/hosts continuam de sessão (reaplicados a cada boot); o LinkDB
  continua persistente no NVRAM real. Desativar o Privacy no app grava
  `enabled=0` e o boot seguintes não reaplica; remover o app pelo `apps.sh` usa
  o hook `linkdb-restore` de sempre.

O Studio 1.1.1 pergunta no wizard (passo 6) se deseja instalar o Privacy
(catálogo `miragem-apps`, `miragem-privacy.zip`, root ativo) e oferece
reconfigurar depois no Manager/Loja.
