# Miragem — app/canal Roku (SceneGraph + BrightScript) — instalador + manager

**Status (atualizado 2026-12-21):** o mesmo app é agora **instalador + manager**
e suporta **dois métodos** de root/instalação: **ParseJSON UAF** (app dev
BrightScript, sem Ginga) e **Ginga** (fluxo existente do repo, preservado).
Verificado na TV Philco 24" (H536X, Roku OS 15.0.4.5537, `192.168.18.76`):
boot frio sem root → app detecta sem root → ParseJSON UAF → GhostLock →
root/superroot/SSH/manager → o app abre o manager sozinho; sair/Home não
trava a TV. Este documento descreve a UI/manager histórico e a atualização;
o passo a passo novo está em `apps/miragem-roku/README.md` e no relatório
`brightscript-re/MIRAGEM-PORT-CONT.md`.

## Atualização 2026-12-20 — instalador embutido e dois métodos

- **Detecção de root**: `GET http://127.0.0.1:8090/api/status` (Task HTTP)
  no primeiro tick; `root:true` → manager; senão → tela de métodos.
- **ParseJSON UAF**: descobre em runtime classe `roString`/`roByteArray`, base
  ELF do `libBrightScript`, GOT `strtod`, base da `libc` e `system`
  (`discovery_*.json`, split-UAF reutilizável, interpretador ELF32/ARM +
  `GNU_HASH`); `targets.json` (`brightscript_targets.json`) é opcional/fallback
  e OS/build são apenas logados/validados quando presentes. Depois do shell
  uid501 o kernel é conferido separadamente (`/proc/version`, `/etc/build-info`,
  `arch`) contra `kernels.json`. Roda `gx_bind_soft esc` (fork: pai retorna
  rápido), `rootagent_clean` destacado + `after_root.sh` (`srpatch` +
  `sroot_tool`, `miragemd` 8090, Dropbear 22, `bindsh` 2222). Ao ver `DONE` no
  log, restaura o GOT e entra no manager. Validado no boot frio (H536X
  15.0.4.5537) e com `targets.json` vazio -> fallback uid501/2223.
- **Ginga**: opção de guia na tela do instalador (passos do instalador
  Ginga/DTV Play + `start_servers.sh`/`auto_root.py`/`install_manager.sh`) com
  polling de root; o fluxo Ginga do repo não foi modificado.
- **Fallback seguro**: descoberta dinâmica que não valide classes/ELF/GOT/libc
  (e sem tabela de fallback) → bloqueia o ParseJSON UAF antes de escrever;
  kernel/build fora de `kernels.json` → **não roda GhostLock**, sobe `u501sh`
  (porta 2223) e aponta para `tools/fallback_kernel.py` (coleta uid501, MTD
  read-only, rascunho de alvo).
- **Manager**: mesmas telas/APIs (Início, Tweaks, Sistema/Logs, Controle,
  Loja, Ajustes), agora com default `manager=http://127.0.0.1:8090` no
  `config.json` e logs no 8085 (`MIRAGEM: rootcheck/manager status/devinfo/
  target/kernel ...`).
- **Build/instalação**: `python3 tools/build_parsejson_app.py` gera
  `apps/miragem-roku/dist/miragem-roku.zip` (com `bin/` embutido: exploit
  soft-float, `rootagent_clean`, `srpatch`, `sroot_tool`, `u501sh`,
  `miragemd`, SSH, manager HTML/scripts). Instale no slot `dev` com
  `brightscript-re/tvtest/install_dev_app.py`.

## Entrega

- Fonte + pacote: `miragem-repo/apps/miragem-roku/`
  - `manifest` (título **Miragem**, versão 1.0.0, ícones FHD/HD/SD, splash)
  - `source/main.brs` (entrypoint `roSGScreen` → `MiragemScene`; shims SGDEX)
  - `components/MiragemScene.xml/.brs` (UI completa, 1920x1080 escalado para a
    resolução de design; HD usa `images/bg_hd.png`)
  - `components/MiragemTask.xml/.brs` (Task HTTP com `AsyncGetToString` /
    `AsyncPostFromString`, `roUrlEvent`, timeout 12 s, fila serial no scene)
  - `components/MiragemRow.xml/.brs`, `components/MiragemTile.xml/.brs`
  - `config.json` (defaults: manager `http://192.168.18.76:8090`, loja
    `http://192.168.18.150:8800`, `lang=pt`, `launchId=dev`)
  - `images/` (geradas por `make_assets.py` com PIL: fundo, logo, ícones,
    splash), `make_assets.py`
  - `dist/miragem-roku.zip` — pacote pronto (19 arquivos, ~414 KB)
  - `README.md` (instalação/teste/revert), `screenshots/` (10 capturas da TV)
- Relatório: este arquivo.

## Funcionalidades implementadas

Navegação: `↑↓` menu/linhas, `→`/`OK` entra na lista, `OK` executa, `←` volta
ao menu, `Back` volta/sai na Home, `Replay` atualiza (e há linha “Atualizar” em
cada tela). PT/EN nas telas e mensagens (persistido em `roRegistrySection("Miragem")`).

1. **Início** (`/api/status`, `/api/sysinfo`, `/index.json`)
   - Tiles: Root, Superroot (`findtask`/`lock`), Shell 2222 + devmode, Loja.
   - Versão/modelo/uptime/IP da TV (`roDeviceInfo.GetIPAddrs`), manager/loja
     online/offline no topo, atalhos para Tweaks/Sistema/Controle/Loja.
   - Se o manager está fechado: tile Root “Offline”, banner de aviso
     (“Manager offline — a loja ainda pode ser usada; instalar tweaks exige o
     manager”) e a loja continua sendo consultada.
2. **Tweaks** (`/index.json` da loja; fallback para repos do manager;
   `/api/tweaks/status`; `/api/tweaks/run` POST form)
   - Lista por categoria (`home-system` primeiro, depois `general`), com versão,
     tipo, descrição, marca `[EXPERIMENTAL]`, e botão `Instalar`/`Restaurar`
     conforme instalado.
   - Ao executar: baixa `install.sh`/`restore.sh` da loja, codifica em base64
     (`roByteArray.ToBase64String`), envia POST
     `id=<id>&kind=install|restore&script=<base64>` para `/api/tweaks/run` e
     mostra a saída/erro num modal (`Tweak concluído` / `Falha no tweak`).
   - Manager offline: aviso na tela, catálogo da loja continua visível, e ao
     tentar instalar mostra “Manager offline…” sem executar.
3. **Sistema / Logs** (`/api/sysinfo`, `/api/diag`, `/api/logs`)
   - Info de firmware/modelo/uptime/IP, memória/disco, root/superroot, DNS,
     update bloqueado, tweaks instalados; checks do diagnóstico com semáforo
     ok/warn/fail e resumo; visualização de logs (Miragemd, Home Lite, Kernel
     dmesg) em modal com cauda do texto.
4. **Controle** (`POST /api/remote`)
   - Botões ECP: Home, Voltar, Cima, Baixo, Esquerda, Direita, OK, Play/Pause,
     Vol+, Vol−, Mudo, Power, Info, Replay, Avançar, Retroceder.
   - `Recarregar Home` (`action=reload`), `Consultar app ativo`
     (`action=query path=active-app`, mostra XML), `Abrir app por ID`
     (`action=launch id=<id>`) e `Definir ID do app…` (KeyboardDialog).
5. **Loja** (`GET <store>/index.json` direto)
   - Metadados do repositório, contagem, lista por categoria e
     instalar/restaurar usando a URL da loja como base dos scripts.
6. **Ajustes**
   - Editar URL do manager, URL da loja e ID do app (KeyboardDialog com
     Cancelar/OK), alternar PT/EN, testar conexões, restaurar padrões.
   - Persistência em `roRegistrySection("Miragem")` com defaults de
     `pkg:/config.json`.

Tratamento de erro: cada requisição é identificada (`reqId`), há timeout no
Task (12 s) e watchdog no Scene (14 s), fila serial com cooldown de 1,2 s entre
requisições (evita corrida no Task neste firmware), e todos os erros de
HTTP/JSON/manager offline viram aviso/modal em vez de travar a UI.

## Testes executados na TV (192.168.18.76, 15.0.4.5537)

Método: `tools/zipapp.sh push dev apps/miragem-roku` + `apply dev` (overlay
FUSE no slot `dev`, preservando o manifesto original do slot) com o **dev slot
original “Canais (Launcher) 1.0.2”** antes copiado para
`/home/teogabriel/roku-2/backup/miragem-dev-20261216/`
(`dev.zip` md5 `da932bab0954b86d1483f732f16f2df3` + `.metadata.json`, `.info`,
`.info.md5`). `/nvram/incoming/dev.zip` não foi alterado (md5 conferido antes e
depois).

Pré-requisitos de teste: `miragemd` na TV em `0.0.0.0:8090` (arquivos
`/tmp/miragem/www/index.html`, `/tmp/miragem/ecp`, `/tmp/miragem/ecp_relay`),
relay ECP no PC `192.168.18.150:8092 -> TV:8060`, loja `serve.py` em
`192.168.18.150:8800`.

| Teste | Resultado |
|---|---|
| Compilar/carregar cena SceneGraph no slot dev | OK (após corrigir cor ARGB→RGBA do Roku e APIs `StrI`/`AddHeader`) |
| Início online: `/api/status`, `/api/sysinfo`, `/index.json` | OK: Root Ativo, Superroot Ativo (findtask=0 lock=0), Shell/dev Ativo, Loja Online 6 tweaks, IP 192.168.18.76 (`screenshots/01-inicio.png`) |
| Tweaks: lista por categoria da loja | OK: 6 tweaks, `[EXPERIMENTAL]`, botões Instalar (`02-tweaks.png`) |
| Instalar `hello` pelo app (`install.sh`→base64→`/api/tweaks/run`) | OK: modal “Tweak concluído / hello: instalado em /tmp/miragem/tweaks/hello/installed”; `GET /api/tweaks/status` = `{"installed":[{"id":"hello"}]}`; arquivo criado na TV (`03-tweak-instalado.png`) |
| Restaurar `hello` pelo app (`restore.sh`) | OK: modal “hello: restaurado”; status `installed: []`; `.installed` removido |
| Sistema: sysinfo + diagnóstico (`/api/diag`) | OK: firmware DD, modelo MT5867, uptime, RAM 44/431 MB, /tmp 189/199 MB, NVRAM 223/388 MB, resumo 9 ok / 3 avisos / 0 falhas (`04-sistema.png`) |
| Logs (`/api/logs`) e visualização do dmesg | OK: Miragemd 54 chars, Home Lite 0, Kernel 4500 chars; modal com dmesg (`05-logs-dmesg.png`) |
| Controle: consultar `active-app` (`/api/remote`) | OK: modal “App ativo” com XML `<app id="dev" ...>Canais (Launcher)</app>` (`06-controle-active-app.png`) |
| Loja: catálogo direto do `serve.py` | OK: Miragem Tweaks, 6 tweaks, categorias (`07-loja.png`) |
| Ajustes + idioma EN | OK: alterna PT/EN e persiste; `08-ajustes-en.png` |
| KeyboardDialog (editar Manager) | OK: abre com URL atual, botões OK/Cancelar; botão Cancelar fecha e volta aos Ajustes |
| Manager desligado (kill `miragemd`) + refresh | OK: aviso “Manager offline”, Loja continua Online; Tweaks mostra aviso + lista da loja carregada do `serve.py`; tentar instalar mostra modal “Falha no tweak / Manager offline…” (`09-offline-home.png`, `10-offline-tweaks.png`) |
| Manager religado | OK: `/api/status` volta a responder; app volta a mostrar manager online no refresh |
| Restaurar dev original | OK: `zipapp.sh restore dev`; `active-app` volta a `dev` / “Canais (Launcher) 1.0.2”; `/nvram/incoming/dev.zip` md5 inalterado |

Limitações/observações:

- O `Replay` via ECP remoto não foi confirmado como gatilho de refresh no teste
  (a linha “Atualizar”/`OK` funciona e foi usada); o handler `replay` existe no
  `onKeyEvent`.
- O `KeyboardDialog` não fecha com `Back` (comportamento do diálogo nativo neste
  firmware); feche com `Cancelar` (setas até o botão + OK).
- Os textos de rodapé e alguns rótulos técnicos permanecem em PT quando o
  idioma é EN (telas/mensagens principais estão traduzidas).
- O manager na TV **precisa** ouvir em `0.0.0.0:8090` (ou IP da LAN) para o
  canal acessar via `192.168.18.76:8090`; o `tools/install_manager.sh` foi
  ajustado para subir com `-a 0.0.0.0` (o default do `miragemd` é 127.0.0.1).
  Neste teste o manager foi subido manualmente com `-a 0.0.0.0` e está no ar.
- `tools/tvcmd.py` foi corrigido para detectar o marcador de fim de comando
  mesmo quando o echo do terminal quebra a linha (comandos longos); o
  `tools/zipapp.sh` (`slot_dir_remote`) foi corrigido para ignorar linhas em
  branco extras do `tvcmd`. Sem isso, `zipapp.sh push/apply/restore dev`
  travava em comandos longos.
- O slot `dev` foi restaurado ao original ao final; o app não foi deixado
  instalado. Para reaplicar: ver `apps/miragem-roku/README.md`. Quando o
  multi-plugin/second slot estiver disponível, basta empacotar/instalar o
  conteúdo de `apps/miragem-roku` (ou `dist/miragem-roku.zip`, que tem manifesto
  próprio com título “Miragem”) no novo slot.

## Como instalar/testar/reverter (resumo)

```sh
cd /home/teogabriel/roku-2/miragem-repo
export ROKU_HOST=192.168.18.76
# manager na TV (se necessário)
bash tools/install_manager.sh   # agora sobe miragemd com -a 0.0.0.0
# aplicar no slot dev (preserva manifesto do slot, reversível)
bash tools/zipapp.sh push dev apps/miragem-roku
bash tools/zipapp.sh apply dev
# reverter
bash tools/zipapp.sh restore dev
```

Backup do dev original no PC:
`/home/teogabriel/roku-2/backup/miragem-dev-20261216/{dev.zip,dev.zip.metadata.json,dev.zip.info,dev.zip.info.md5}`.

Pacote dev pronto: `apps/miragem-roku/dist/miragem-roku.zip` (414 KB).
