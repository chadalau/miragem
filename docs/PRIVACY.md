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
