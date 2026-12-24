# Guia de testadores — kernel novo com Miragem Studio 1.0.11

Objetivo: testar o **GhostLock runtime-config** em TVs Roku diferentes, sem
editar `kernels.json`/scripts à mão. Funciona em TV com **dev mode** e app dev
(sideload); o Studio deriva offsets/superroot pelo autoport JS e gera um
`miragem-roku.zip` com o alvo novo.

> **RISCO / ESCOPO:** GhostLock escreve na memória do kernel; um offset
> derivado errado pode causar **panic/reboot** na TV. Teste **somente na sua
> própria TV**, com aviso e dev mode. O Studio **não faz flash, MTD write,
> U-Boot, update nem reboot**; no fluxo padrão root/superroot são por sessão
> (não rode se não aceitar o risco de reiniciar/perder a sessão). A persistência
> opcional V2 (`tools/root_persist.sh`, H536X 15.0.4.5537, Miragem v1.1.1/Studio
> 1.1.1, app Roku 1.2.10) é separada e também não altera firmware; veja
> [`PERSISTENCE.md`](PERSISTENCE.md).

## Fluxo no PC/Android
>
> **Checagem de modelo específico:** o alvo estático/legacy/GhostLock só é usado
> se o par H536X (`modelNumber=H536X` + `modelName=PTV24G5YR2CP`, de
> roDeviceInfo/ECP pelo IP da TV) casar; `H000X` sozinho **não** valida (vários
> modelos retornam H000X). OS/build iguais **não bastam** e campos vazios/ECP
> 403/offline são conservadores: TCL com H000X, Element `G000X`/E450AC58R no
> mesmo OS 15.0.4 build 5537 (ou qualquer modelo não confirmado) caem em
> descoberta dinâmica ParseJSON + coleta uid501 segura com GhostLock bloqueado,
> e o log avisa “modelo não validado / talvez compatível”.

> **Antes de conectar (evita HTTP 403 em `/query/apps`):** na TV, ative
> **Settings → System → Advanced system settings → Control by mobile apps →
> Network access → Enabled** (em versões/aparelhos antigos: **External control
> → Network access → Enabled/Default**; alguns modelos: **Mobile app control**;
> em português: Configurações → Sistema → Configurações avançadas do sistema →
> Controle por aplicativos móveis → Acesso à rede → Ativado). É **separado do
> dev mode/portal Digest (senha `rokudev`)**: sem isso, `GET /query/apps` pode
> responder 403 e `keypress`/`launch` ECP podem falhar, mesmo com
> `/query/device-info` funcionando. O `POST /plugin_install` (portal 80) pode
> continuar instalando, mas o Studio avisa que não consegue confirmar/listar o
> app nem lançar pelo ECP até ativar a opção (ou abra o app Miragem manualmente
> na TV). O assistente inclui esse passo e segue com aviso quando `device-info`
> funciona.

1. Abra o **Miragem Studio 1.0.11**, conecte na TV (IP + senha do portal dev
   definida por você no dev mode; o campo começa vazio e não há senha padrão)
   e conclua o assistente até a TV estar com o app **Miragem 1.2.8** no slot
   `dev` (ou use o Manager). Se `/query/apps` responder 403, ative
   **Control by mobile apps** e use “Verificar novamente”; a instalação pelo
   portal pode ter funcionado mesmo assim.
2. No passo 5 (kernel não validado), o Studio coleta uid 501, faz o scan
   MTD read-only, analisa o kernel (kallsyms/Thumb-2/ctl_table) e deriva os 18
   offsets + `superroot` (`grsec_block`, `grsec_lock`, flags, `apply`). Se
   faltar qualquer campo/TODO, o botão de payload fica bloqueado com o motivo.
3. Clique **Gerar payload e tentar root** (Manager `#autoport-apply-tile` ou
   passo 5). Confirme o aviso de risco. O Studio:
   - valida o alvo derivado;
   - gera `miragem-roku.zip` em memória com `bin/kernels.json`,
     `bin/target.env`, `bin/target.json` e `config.json autoApplyRoot=true`;
   - instala no slot `dev` via portal Digest (senha obrigatória);
   - lança o app e acompanha `/api/status`, `/api/superroot`, Manager e SSH
     (até 85 s).
4. O app Roku 1.2.8 inicia o ParseJSON UAF/GhostLock automaticamente
   (`autoApplyRoot`); se ele não iniciar sozinho, na TV abra **Miragem →
   Iniciar (ParseJSON UAF)** e não saia do app durante o GhostLock.
5. Sucesso esperado: root + Manager 8090 + superroot ativo + SSH 22; o Studio
   abre o Manager. Se falhar/timeout/panic, o Studio guarda fases/checks/log
   redigido em `test-result.json`.
6. Clique **Salvar test-result.json** e/ou **Enviar teste ao GitHub** (abre
   issue com labels `teste-de-tv,kernel-port`; tokens/senha/serial/IP/MAC são
   redigidos). Envie o JSON/log e o modelo/OS/build/kernel da TV.

## Como o runtime-config funciona

- `exploit/parsejson/target_config.h` define defaults H536X e lê
  `/tmp/appx/target.env` (também `/tmp/miragem/target.env`). `gx_bind_soft`,
  `srpatch` e `sroot_tool` usam offsets/flags do alvo; arquivo ausente =
  H536X default; arquivo presente incompleto/inválido/fora de faixa/`supported!=1`
  **recusa escrever** (código 9/10).
- O `miragem-roku.zip` base (1.2.8) já leva `target.env` H536X e
  `bin/target.json`; o Studio só troca/adiciona o alvo novo.
- `srpatch` valida o endereço com leitura sysctl vs primitiva GhostLock antes
  de escrever `grsec_lock`; `sroot_tool` aplica `apply` via sysctl após o
  lock. O Studio valida no alvo: todos os 18 offsets, superroot/flags/apply,
  sem `TODO`, arch ARM, faixas, `thread_size` potência de 2 e
  `grsec_lock == grsec_block + flags.grsec_lock`.

## Correção 1.0.5 (importante para H536X)

- O `after_root.sh` usa **`srpatch step grsec_lock --no-prim --allow-lock`**
  (uma corrida GhostLock; `--no-prim` evita um `kread2` extra que dobrava a
  corrida).
- **H536X validado = legacy 1.2.0:** o app Roku (1.2.3+; atual **1.2.8**,
  `build_version=5`) seleciona automaticamente `bin/legacy_h536x/` para o alvo
  `h536x-15.0.4.5537` (`build 04E05537A`, kernel 4.9.118): `gx_bind_soft`
  produção 1.2.0 (md5 `99f5bbc5...`), `srpatch` validado (md5 `68fb42c4...`),
  `sroot_tool` (md5 `8fe1ddc5...`) e `after_root.sh` 1.2.0
  (`--no-prim --allow-lock`). O runtime-config fica para alvos novos.
  No app 1.2.8, `after_root.sh` também persiste `/nvram/miragem/apps.sh` e roda
  `apps.sh reapply` (e o app chama `POST /api/apps/reapply`) para reaplicar os
  apps do registro após reboot/root; se o slot for screensaver/tema visível
  (sem `m.hidden=1`, ex. `5534`), o reapply migra para slot oculto seguro
  (`696778`).
- Captura do freeze residual (app 1.2.2): `after.log` parava em
  `[ghost] ... requeue=-1 e=35` sem `chain trigger`; com o `srpatch` validado
  o mesmo requeue completa `[ghost] chain trigger=0 e=0`.
- `miragem-roku.zip` 3.172.534 B md5 `536bdfe819ec38f2334d8fda66ea48f8`.

## Validação em TV (H536X, 2026-12-21)

- App 1.2.3 instalado via portal Digest (`Install Success`, 3.172.534 B);
  boot frio sem root → Select no ParseJSON UAF → **sem freeze**: root,
  superroot (`active:true lock:0 findtask:0`), manager 8090, SSH 22 e shell
  2222 ativos; `Home` + `launch dev` + `Home` mantiveram tudo ativo;
  `/nvram/incoming/dev.zip` = 3.172.534 B md5 `536bdfe8...`.
- O primeiro teste de um kernel **novo** (runtime-config) continua
  experimental e com risco de panic/reboot; o H536X usa o caminho validado.

## Limitações honestas

- O payload GhostLock é executado **na TV** (pelo app), não no PC; não há
  validação em hardware automática para kernels novos.
- O ParseJSON UAF/descoberta dinâmica depende do layout `libBrightScript`/libc
  da build; se a descoberta falhar, o app mostra fallback/bloqueio sem escrever.
  O relato de campo do **Roku OS 16.0.4 build 853 (issue #3)** não completa a
  descoberta (reader NUL-terminado/header contíguo truncado em 4 B, leitura
  endereço-relativa; app kill antes de GOT/kernel no relato da TV) —
  **não validado/não corrigido em hardware**; a main tem uma correção
  candidata que reconstrói headers em torno de NUL com limites de página/região
  e registra o diagnóstico (`MIRAGEM: dyn diag`: `hdrRaw12`/`hdrRec`/
  `hdrPage`, layout/leitura/walk), bloqueando sem escrever. Não atualize para
  16.0 para testar; veja [`PARSEJSON-UAF.md`](PARSEJSON-UAF.md) §5.
- Não há flash/MTD write/update/reboot pelo Studio; no fluxo padrão
  root/superroot somem no reboot. O root persistente V2 opcional (`tools/root_persist.sh`,
  H536X 15.0.4.5537, Miragem v1.1.1/Studio 1.1.1; app Roku 1.2.10) restaura root/superroot/manager/SSH no boot — veja
  [`PERSISTENCE.md`](PERSISTENCE.md).
- Testes unitários no Windows: `npm test` (inclui paridade H536X/Semp e
  geração de zip/runtime-config/test-result; sem fixtures reais os 2 testes de
  paridade pulam; também cobre ECP 403 em `/query/apps` e paridade i18n
  PT/EN/ES).
- Se `GET /query/apps` retornar 403 e `POST /launch/dev` falhar, confira
  **Control by mobile apps → Network access → Enabled** na TV e abra o app
  Miragem manualmente; o restante do fluxo (portal Digest/coleta/autoport) é
  separado e não exige essa opção.
