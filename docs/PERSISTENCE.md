# Root persistente pós-boot (V2) — Miragem 1.1.0

> **Disponível na Miragem v1.1.0 / Studio 1.1.0; app Roku 1.2.8 inalterado.**
> Recurso **opcional** para **Roku H536X / Philco PTV24G5YR2CP, Roku OS 15.0.4
> build 5537 (`G1G.04E05537A`), kernel 4.9.118**. Não é o comportamento padrão
> do fluxo manual: por padrão root/superroot/manager/SSH continuam de sessão e
> se perdem no reboot; com `tools/root_persist.sh` eles são restaurados
> automaticamente no boot (o firewall/hosts do Miragem Privacy continua de
> sessão).

## 1. O que é

O `tools/root_persist.sh` instala um hook de boot **reversível** que, a cada
boot, executa a cadeia já validada do app Miragem **sem precisar abrir o app
nem do PC**:

```
S20nvram_sharedobject (rcS, uid=501)
  → boot.sh (V2) espera o Application assentar
  → copia bundle persistente para /tmp/appx
  → gx_bind_soft esc (legacy H536X) → GhostLock
  → rootagent_clean → after_root.sh (superroot, manager 8090, SSH 22, 2222)
  → apps.sh reapply (Doom/Privacy nos slots do registro)
  → restore_hook.sh recria /nvram/SharedObjectNumPages
```

Arquivos persistentes (em `/nvram/miragem/rootpersist/`): bundle extraído do
`miragem-roku.zip` 1.2.8 (binários legacy H536X já validados), `boot.sh`,
`restore_hook.sh`, `MANIFEST.md5`, `attempts`, logs `last-boot*.log` e
`ENABLED`. O único arquivo fora de `/nvram/miragem` criado pelo `enable` é
`/nvram/SharedObjectNumPages`. **Nada de flash/MTD/U-Boot/firmware, plugins
reais ou LinkDB real é alterado.**

## 2. Como funciona (H536X 15.0.4.5537)

1. No rcS, `/etc/init.d/S20nvram_sharedobject` lê
   `/nvram/SharedObjectNumPages` e executa:
   ```sh
   su app -c "shared_object_alloc $SHM_PAGES"
   ```
2. O `enable` grava no arquivo:
   ```
   ; /bin/sh /nvram/miragem/rootpersist/boot.sh
   ```
   O `;` mantém `shared_object_alloc` sendo chamado **sem argumentos**
   (comportamento stock) e em seguida executa `boot.sh` como `uid=501`.
3. **O Application apaga o arquivo ~9 s depois:** o
   `Roku::VirtualMemorySettings::Init()` (em `libResourceControl.so`,
   importado pelo `/bin/Application`) remove `/nvram/SharedObjectNumPages`
   quando o valor efetivo é o default 4096 páginas (16 MB). Por isso o hook é
   one-shot e precisa ser recriado a cada boot.
4. **V2 — settle antes do exploit:** `boot.sh` espera o marcador
   `/tmp/app_perf/start_app` + 20 s (ou uptime≥45 s) antes de montar
   `/tmp/appx` e chamar `gx_bind_soft esc` (evita a janela de startup do
   Application, que limpa `/tmp`/processos uid=501). Logs de diagnóstico são
   persistidos em `/nvram/miragem/rootpersist/` (`last-boot.log`,
   `last-boot-launch.log`, `last-boot-gx.stderr`, `last-boot-gx.log`,
   `last-boot-rootagent.log`, `last-boot-after.log`).
5. O bundle inclui um wrapper `after_root.sh` que chama o
   `after_root_orig.sh` legacy e depois o `restore_hook.sh`; o wrapper também
   agenda a restauração após `start_app`+20 s. O `restore_hook.sh` recria
   `/nvram/SharedObjectNumPages` (atomicamente com `.new` + `mv`) se
   `ENABLED` existir, deixando o próximo boot armado.
6. `attempts` limita a **3 tentativas** (persistente) para evitar bootloop se
   o kernel/watchdog reiniciar antes de root/manager subirem; em sucesso volta
   a 0.

## 3. Como usar

Pré-requisitos: TV **H536X 15.0.4.5537** com kernel `4.9.118` e build
`04E05537A`, `root`/superroot ativos inicialmente (SSH root na porta 22 já
configurado; fluxo manual do app Miragem/ParseJSON UAF ou Ginga). Ajuste o IP
da TV em `ROKU_HOST` (exemplo `192.168.1.100`):

```sh
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh status
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh stage
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh check
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh enable --confirm-enable
# reinicie a TV manualmente quando quiser (o enable NÃO reinicia)
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh disable
ROKU_HOST=192.168.1.100 bash tools/root_persist.sh purge --confirm-purge
```

- `stage` envia o bundle V2 para `/nvram/miragem/rootpersist` sem ativar o
  hook; `check` valida sintaxe/manifest, `boot.sh --check/--selftest` como
  uid=501 e a injeção simulada (sem executar `shared_object_alloc`/GhostLock).
- `enable --confirm-enable` exige staging **V2** (`restore_hook.sh` +
  `MIRAGEM_ROOT_PERSIST_BOOT_V2`), faz backup de
  `/nvram/SharedObjectNumPages.pre` se já existir, grava o hook e zera
  `attempts`. **Não reinicia a TV.**
- `disable` remove o hook somente se for o nosso (ou restaura o `.pre`) e
  remove `ENABLED` (o `restore_hook.sh` para de recriar). `purge` apaga o
  staging apenas com o hook desativado.

## 4. Validação real (2026-12-23)

Teste com reboot controlado autorizado (sem intervenção manual):

- V1 (sem settle/logs persistentes) falhou: o hook rodou no S20, mas o
  `Application` iniciou em ~9,3 s, apagou `/nvram/SharedObjectNumPages` e o
  worker/gx não chegou a root; `/tmp` foi limpo. Correções: settle, logs em
  `/nvram`, wrapper/restore do hook.
- **V2 — sucesso:** worker uid=501 iniciou em uptime ~5,3 s; detectou
  `start_app` e aguardou settle (`uptime=28 s, wait=20 s`); copiou o bundle
  para `/tmp/appx`; `gx_bind_soft esc` rc=0; heartbeats até `uptime≈97 s` com
  `worker: SUCCESS root+superroot+manager ativos`, `attempts=0`.
- `after.log`: `SUPERROOT status findtask=0 lock=0 deny_mount=0 caps=0
  deny_sysctl=0`, `MANAGER pid=...`, `SSH pid=...`, `APPS reapply rc=0
  {"reapplied":2,"apps":["doom","privacy"]}`, `END rc=0 DONE`.
- `restore_hook.sh` recriou `/nvram/SharedObjectNumPages` (`uptime=66,15 s
  restore_hook ok`); root/superroot ativos (`0 0`), portas 22/2222/8090/8060
  abertas; Doom (696778) e Privacy (709724) reaplicados; firewall/hosts do
  Privacy reativados manualmente (continua de sessão); input da TV preservado.

## 5. Riscos, rollback e limites

- **SSH root automático:** com o hook ativo, SSH 22/bindsh 2222 sobem em todo
  boot; use somente em rede confiável. Não há segredo novo embutido nos
  scripts (a chave/senha persistida em `/nvram/miragem/ssh` é a já existente).
- **Risco de freeze/watchdog:** o GhostLock usa offsets/binários validados
  para esta build/kernel; o limite `attempts=3` interrompe novas tentativas se
  houver reboot antes de root/manager. Recuperação em falha: ligar a TV,
  abrir o app **Miragem** no slot `dev` e rodar o fluxo manual (ParseJSON
  UAF) para obter root; depois rode `root_persist.sh disable` (ou `enable`
  de novo após revisar).
- **Rollback:** `disable` remove `/nvram/SharedObjectNumPages` (ou restaura o
  backup `.pre`) e desliga o restaurador; o próximo boot volta ao
  comportamento stock (root só de sessão). `purge --confirm-purge` remove o
  staging. Sem flash/MTD/U-Boot/firmware em nenhum passo.
- **O que não persiste:** firewall/hosts do Miragem Privacy continuam de
  sessão (reaplicar abrindo o Privacy ou via script); apps/plugins/NDK
  continuam sendo reaplicados em sessão pelo `apps.sh reapply` após o root;
  LinkDB do Privacy já é persistente no NVRAM real pelo próprio app.
- **Limitações:** validado **uma vez** em H536X 15.0.4.5537 /
  `G1G.04E05537A` / kernel 4.9.118; não usar em outra build/kernel sem
  revalidar (`boot.sh` aborta se kernel/build/MD5 do bundle não conferirem).
  O `check` V2 foi corrigido (grep do marker V1→V2) após o teste real; o
  teste do `check` atualizado deve ser refeito antes de novo reboot. O app
  Roku permanece **1.2.8 inalterado**; esta é a funcionalidade da
  **Miragem 1.1.0 / Studio 1.1.0** (artefatos 1.1.0 a serem gerados pelo
  Commander).
