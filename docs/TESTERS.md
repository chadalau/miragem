# Guia de testadores — kernel novo com Miragem Studio 1.0.4

Objetivo: testar o **GhostLock runtime-config** em TVs Roku diferentes, sem
editar `kernels.json`/scripts à mão. Funciona em TV com **dev mode** e app dev
(sideload); o Studio deriva offsets/superroot pelo autoport JS e gera um
`miragem-roku.zip` com o alvo novo.

> **RISCO / ESCOPO:** GhostLock escreve na memória do kernel; um offset
> derivado errado pode causar **panic/reboot** na TV. Teste **somente na sua
> própria TV**, com aviso e dev mode. O Studio **não faz flash, MTD write,
> U-Boot, update nem reboot**; root/superroot são por sessão. Não rode se não
> aceitar o risco de reiniciar/perder a sessão.

## Fluxo no PC/Android

1. Abra o **Miragem Studio 1.0.4**, conecte na TV (IP + senha do portal dev
   definida por você no dev mode; o campo começa vazio e não há senha padrão)
   e conclua o assistente até a TV estar com o app **Miragem 1.2.1** no slot
   `dev` (ou use o Manager).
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
4. O app Roku 1.2.1 inicia o ParseJSON UAF/GhostLock automaticamente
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
- O `miragem-roku.zip` base (1.2.1) já leva `target.env` H536X e
  `bin/target.json`; o Studio só troca/adiciona o alvo novo.
- `srpatch` valida o endereço com leitura sysctl vs primitiva GhostLock antes
  de escrever `grsec_lock`; `sroot_tool` aplica `apply` via sysctl após o
  lock. O Studio valida no alvo: todos os 18 offsets, superroot/flags/apply,
  sem `TODO`, arch ARM, faixas, `thread_size` potência de 2 e
  `grsec_lock == grsec_block + flags.grsec_lock`.

## Limitações honestas

- O payload GhostLock é executado **na TV** (pelo app), não no PC; não há
  validação em hardware automática. O primeiro teste em kernel novo continua
  experimental.
- O ParseJSON UAF/descoberta dinâmica depende do layout `libBrightScript`/libc
  da build; se a descoberta falhar, o app mostra fallback/bloqueio sem escrever.
- Não há flash/MTD write/update/reboot pelo Studio; root/superroot somem no
  reboot.
- Testes unitários no Windows: `npm test` (62/62, inclui paridade H536X/Semp e
  geração de zip/runtime-config/test-result; sem fixtures reais os 2 testes de
  paridade pulam).
