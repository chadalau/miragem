# Miragem — canal Roku (BrightScript/SceneGraph)

Canal Roku nativo do **Miragem** (não é Ginga): status da TV/manager, Tweaks
(instalar/restaurar via `miragemd`), Sistema/Diagnóstico/Logs, Controle ECP
(`/api/remote`), Loja de tweaks e Ajustes (URLs do manager/loja, idioma PT/EN,
ID do app).

## Estrutura

```
manifest              manifesto do canal (título Miragem, versão, ícones, splash)
config.json           defaults: manager http://192.168.18.76:8090 / loja http://192.168.18.150:8800
source/main.brs       entrypoint (roSGScreen -> MiragemScene; shims SGDEX)
components/MiragemScene.xml/.brs   UI SceneGraph completa (1920x1080 escalado p/ design res)
components/MiragemRow.xml/.brs     linha de lista focável
components/MiragemTile.xml/.brs    card de status
components/MiragemTask.xml/.brs    Task HTTP (AsyncGetToString / AsyncPostFromString + roUrlEvent)
images/               fundo, logo, ícones de foco (FHD/HD/SD) e splash
make_assets.py        gera as imagens acima com PIL
dist/miragem-roku.zip pacote pronto para sideload/dev slot
```

## O que o app faz

- **Início**: `/api/status` + `/api/sysinfo` (root, superroot, shell 2222, devmode,
  versão, modelo, uptime, IP da TV) e status da loja. Se o manager da TV estiver
  fechado, mostra aviso, continua tentando a loja e permite instalar/restaurar
  quando o manager voltar.
- **Tweaks**: lê `index.json` da loja (fallback para os repos do manager),
  agrupa por categoria, mostra instalados (`/api/tweaks/status`), baixa
  `install.sh`/`restore.sh`, codifica em base64 e envia POST para
  `/api/tweaks/run` com `id`, `kind`, `script`; exibe saída/erro num modal.
- **Sistema / Logs**: `/api/sysinfo`, `/api/diag` (checks com semáforo) e
  `/api/logs` (miragemd, home-lite, dmesg) com visualização.
- **Controle**: teclas ECP via `/api/remote` (`action=key`), recarregar Home
  (`action=reload`), consultar app ativo (`action=query path=active-app`) e
  abrir app por ID (`action=launch id=<id>`), com ID editável.
- **Loja**: catálogo direto de `GET <store>/index.json`, com instalar/restaurar
  usando a URL da loja como base dos scripts.
- **Ajustes**: editar URLs do manager/loja e ID do app (KeyboardDialog), trocar
  PT/EN, testar conexões e restaurar padrões. Persistência em
  `roRegistrySection("Miragem")`, com defaults de `pkg:/config.json`.

Navegação: `↑↓` no menu / nas linhas, `→` ou `OK` entra na lista, `OK` executa,
`←` volta ao menu, `Back` volta (ou sai na Home), `Replay` atualiza a tela.

## Instalação / teste (dev slot)

O instalador Ginga continua sendo o método de root; este app é um canal Roku
comum. O `tools/zipapp.sh` sobrepõe o app ao slot `dev` preservando o manifesto
original do slot (e faz restore sem tocar em `/nvram`):

```sh
cd miragem-repo
# backup do dev slot original (feito antes de qualquer teste)
ROKU_HOST=192.168.18.76 python3 tools/tvget.py /nvram/incoming/dev.zip        backup/dev.zip
ROKU_HOST=192.168.18.76 python3 tools/tvget.py /nvram/incoming/dev.zip.metadata.json backup/dev.zip.metadata.json
ROKU_HOST=192.168.18.76 python3 tools/tvget.py /nvram/incoming/dev.zip.info   backup/dev.zip.info
ROKU_HOST=192.168.18.76 python3 tools/tvget.py /nvram/incoming/dev.zip.info.md5 backup/dev.zip.info.md5

# manager na TV (root 2222 + agente 2323) se estiver fechado
ROKU_HOST=192.168.18.76 bash tools/install_manager.sh   # ou suba miragemd manualmente
# (o install_manager também sobe o relay ECP no PC: 8092 -> TV:8060)

# aplica o Miragem no slot dev (preserva o manifesto original)
ROKU_HOST=192.168.18.76 bash tools/zipapp.sh push dev apps/miragem-roku
ROKU_HOST=192.168.18.76 bash tools/zipapp.sh apply dev

# restaurar o app original do slots dev
ROKU_HOST=192.168.18.76 bash tools/zipapp.sh restore dev
```

O ZIP pronto fica em `dist/miragem-roku.zip`; para pacote dev completo (com
manifesto próprio, título "Miragem") ele pode substituir
`/nvram/incoming/dev.zip` (com `.metadata.json`/`.info`/`.info.md5` correspondentes)
ou ser instalado em um segundo slot do multi-plugin quando disponível.

### Manager manual na TV

```sh
ROKU_HOST=192.168.18.76 python3 tools/tvput.py /tmp/miragem/www/index.html app/manager.html
ROKU_HOST=192.168.18.76 python3 tools/tvput.py /tmp/miragem/ecp tools/ecp.arm
ROKU_HOST=192.168.18.76 python3 /tmp/opencode/tvcmd.py \
  'chmod 755 /tmp/miragem/ecp; nohup /tmp/miragem/miragemd -a 0.0.0.0 -p 8090 -d /tmp/miragem/www >/tmp/miragem/miragemd.log 2>&1 &'
printf '192.168.18.150:8092\n' > /tmp/relay.addr
ROKU_HOST=192.168.18.76 python3 tools/tvput.py /tmp/miragem/ecp_relay /tmp/relay.addr
# no PC: python3 tools/ecp_relay.py 8092
```

## Teste manual

1. `curl -X POST http://192.168.18.76:8060/launch/dev` (ou `zipapp.sh apply dev`).
2. Início deve mostrar Manager/Loja online e os tiles Root/Superroot/Shell/Loja.
3. Tweaks → escolher `hello` (categoria Geral) → OK instala; OK de novo restaura.
4. Sistema → diagnóstico/logs; Controle → Enviar/Consultar app ativo; Loja → catálogo.
5. Ajustes → editar URL/idioma; `Replay` recarrega.

## Reverter

```sh
ROKU_HOST=192.168.18.76 bash tools/zipapp.sh restore dev
ROKU_HOST=192.168.18.76 curl -X POST http://192.168.18.76:8060/launch/dev
```

Se o `dev.zip` original tiver sido substituído em `/nvram/incoming`, restaure os
4 arquivos do backup (`dev.zip`, `dev.zip.metadata.json`, `dev.zip.info`,
`dev.zip.info.md5`).
