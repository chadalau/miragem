# Miragem Privacy — ELF nativo integrado ao Miragem

**Status (2026-12-24):** o Miragem Privacy deixou de ser app Roku separado e
passou a ser um **ELF nativo** (`miragem-privacy` 2.0.0, C99/POSIX, ARMv7
estático) embutido no app Miragem e executado pelo fluxo de root/superroot no
boot. A UI fica em **Ajustes do app Miragem** (`GET/POST /api/privacy` no
manager `miragemd`); o app Roku `miragem-privacy` e o script `privacy.sh`
antigos ficam apenas como legado/rollback de migração.

> **H536X 15.3.4.2402 / kernel 4.9.118 validado em reboots reais:** boot com
> root+superroot+manager/SSH, `after_root` com `SUPERROOT ok` e
> `PRIVACY elf rc=0 mode=config`; firewall IPv4 `sinkhole_only` (8 regras),
> IPv6 indisponível, hosts/DNS, LinkDB real 11/11 persistido e backup
> `linkdb.tsv` preservado; toggle ativar/desativar/restaurar idempotente; boot
> desabilitado (rollback) com `PRIVACY skip (desabilitado em autostart.conf)`;
> remoção do app Privacy antigo pelo `apps.sh` sem restaurar o LinkDB do ELF.

## 1. Arquitetura

| Peça | Caminho | Papel |
|---|---|---|
| Fonte C do ELF | `tools/privacy/privacy_core.c`, `main.c`, `privacy.h` | paridade funcional do `privacy.sh`, config/allowlist, status JSON, LinkDB/hosts/firewall |
| Build/tests C | `tools/privacy/build.sh`, `test_privacy.c`, `test_privacy.py`, `test_privacy_boot.py` | compilação ARM estática, unitários host e rootfs fake |
| Artefato ARM | `tools/miragem-privacy.arm` → `apps/miragem-roku/bin/miragem-privacy` | ELF32 ARM EABI5 `ET_EXEC` estático, stripped |
| Boot | `tools/roku_after_root.sh`, `tools/legacy_h536x/roku_after_root.sh` | `privacy_boot_autostart` após root+superroot confirmados, depois do `apps.sh reapply` |
| Persistência/bundle | `tools/root_persist_tv.sh`, `root_persist_boot.sh`, `root_persist.sh`, `tools/build_parsejson_app.py` | bundle V2 com **31 arquivos** (inclui `appx/miragem-privacy`), manifest/hashes atualizados |
| Manager | `tools/miragemd.c` → `tools/miragemd.arm` | `GET/POST /api/privacy`, `/api/persistence` com `privacy.mode=elf/legacy` |
| UI | `apps/miragem-roku/components/MiragemScene.brs` | Ajustes → Miragem Privacy (status, ativar, desativar/restaurar, refresh, confirmação, PT/EN) |
| Remoção app antigo | `tools/apps.sh` (`privacy_remove_linkdb`) | não restaura LinkDB se `autostart.conf` + ELF válido estiverem ativos; fora disso mantém o hook legado |

O repo separado `github.com/teogabrielofc/miragem-privacy` (app 1.0.2 +
`privacy.sh`) fica congelado como legado; a fonte única do Privacy novo é
`miragem-repo/tools/privacy/`.

## 2. Comportamento (paridade com o `privacy.sh` atual)

- **Hosts/DNS (sessão):** 16 domínios (`logs.roku.com`, `liberty/scribe`,
  `sw-update.cs.roku.com`, `update.roku.com`, `component-cdn`, `lat-services`,
  ads, cores, voz/wakeword) → `127.0.0.2`/`::1`; bind de `/etc/hosts` e
  `/var/run/dnsmasq/etc/hosts` em `/tmp/miragem/privacy/hosts` (tmpfs) e
  `SIGHUP` no dnsmasq.
- **Firewall (sessão):** cadeias `MIRAGEM_PRIVACY`/`MIRAGEM_PRIVACY6` em
  `OUTPUT`, 10 padrões substring em TCP 80/443 e UDP 443; allowlist
  loopback/LAN/link-local/multicast; sonda `xt_string`/`REJECT`/`ip6tables`.
  - **15.0.4:** modo completo payload v4+v6 com `REJECT`.
  - **15.3.4:** sem `xt_string`/`REJECT` → IPv4 `sinkhole_only` (DROP
    `127.0.0.2/32` + 7 RETURN = 8 regras), `target=drop`, IPv6 pulado;
    `limited=true`, `limitations=["firewall_payload_unavailable","ipv6_unavailable"]`.
- **LinkDB (persistente):** 11 chaves via `/bin/linkdbedit`; grava
  `/nvram/system.conf.db` real e a cópia overlay da sessão (se existir); sem
  overlay opera direto; com overlay usa bind alias temporário de `/nvram` em
  `/tmp/miragem/privacy/nvram-real` validado como yaffs `/dev/mtdblock3` e
  desmonta só o alias. Backup original em
  `/nvram/miragem/privacy/backup/linkdb.tsv` (TSV `chave|valor`, nunca
  sobrescrito se inválido; removido só após restore completo).
- **Nunca** faz flash/MTD/U-Boot/reboot/firmware update; nunca desmonta o
  overlay global de `/nvram/system.conf.db` nem hosts alheios.
- **Status JSON** compatível com o app antigo + `implementation:"elf"`,
  `version:"2.0.0"`, `config`, `legacy`, `boot_enabled`.

CLI: `miragem-privacy status|apply|restore|disable|off|linkdb-apply|linkdb-restore|linkdb-status|version`.

## 3. Configuração de boot (`/nvram/miragem/autostart.conf`)

Fonte de verdade do auto-start; **não é execução genérica de ELF**.

```
# Miragem autostart v1 - root:root 0644
miragemprivacy:/nvram/miragem/bin/miragem-privacy
```

- Sem a linha (ou arquivo ausente/comentado) = desabilitado; **linha/id/path
  fora da allowlist, duplicada, symlink, modo ≠ 0644 ou owner inválido =
  fail-closed** (log e não executa). Path aceito é exatamente
  `/nvram/miragem/bin/miragem-privacy`.
- Quem escreve é somente root: `POST /api/privacy` no manager grava de forma
  atômica (`tmp` 0600 + `fchown 0:0` + `fchmod 0644` + `fsync` + `rename` +
  `fsync(dir)` + `sync()`); o app Roku (uid 501) só fala HTTP com o manager,
  nunca escreve em `/nvram`.
- **Particularidade real da H536X:** `/nvram` é yaffs montado `noexec` e o
  owner dos arquivos volta para `app:app` após reboot. Por isso:
  1. o binário confiável fica armazenado em `/nvram/miragem/bin/miragem-privacy`
     (root:root 0755, validado por magic ELF32 ARM `ET_EXEC`, limites e sidecar
     `.md5`) e é copiado atomicamente pelo boot/manager para
     **`/tmp/miragem/miragem-privacy`** (root:root 0755) antes de executar;
  2. `after_root` já roda como root+superroot e normaliza **somente owner/gid**
     de `autostart.conf` para `0:0` antes da validação estrita (não altera
     conteúdo nem modo; modo errado/symlink/linha inválida continuam
     fail-closed);
  3. o modo `0644` e o conteúdo persistem normalmente.
- **Migração legada:** se `autostart.conf` **não existe** e o estado antigo
  indica Privacy habilitado (`/nvram/miragem/apps/privacy.meta` com
  `enabled != 0` e `/nvram/miragem/privacy/enabled != 0` ou ausente=auto), o
  boot executa o ELF em modo legado (`legacy=true`) reutilizando o backup
  existente. Se `autostart.conf` existe (habilitado ou desabilitado) ou é
  inválido, ele manda e o legado não é usado.
- `/nvram/miragem/privacy/enabled` continua como espelho legado (`1`/`0`)
  escrito pelo manager para compatibilidade com o app/scripts antigos.
- `/tmp/miragem/privacy/privacy.log` e `/tmp/miragem/privacy-boot.log` guardam
  os logs da sessão; o resumo também vai para `/tmp/appx/after.log`.

## 4. Fluxo de boot

```
S20nvram_sharedobject → /nvram/SharedObjectNumPages → rootpersist/boot.sh (uid501)
 → settle + manifest (31 arquivos) + GhostLock → rootagent → after_root.sh (root)
 → srpatch/sroot_tool (superroot) → confirma findtask=0/lock=0/flags
 → miragemd 8090 + SSH 22 → apps.sh reapply
 → privacy_boot_autostart:
     stage /nvram/miragem/bin/miragem-privacy (root:root 0755 + .md5)
     privacy_normalize_config_owner (só owner/gid)
     valida config allowlist + binário ELF ARM estático
     prepara cópia exec /tmp/miragem/miragem-privacy (root:root 0755)
     se habilitado (ou legado): executa ELF apply (timeout 20s, log)
     falha do Privacy nunca derruba root/superroot/manager/SSH/DONE
 → STATUS uid=0 findtask=0 lock=0 superroot=ok → DONE
```

`APPLY` é idempotente; o boot nunca chama `restore`. O auto apply antigo via
`privacy.sh` foi removido dos dois `after_root.sh` para não haver execução
dupla.

## 5. UI e Manager

- `GET /api/privacy` → JSON de status do ELF (faz staging se necessário).
- `POST /api/privacy` (`action=enable|disable|off|restore|apply|status`):
  valida root+superroot, escreve `autostart.conf` atomicamente (enable/disable),
  executa `/tmp/miragem/miragem-privacy` com argv fixo e timeout 25s, retorna
  `{ok,action,command,rc,config_written,status,error?}`. `restore` desfaz
  firewall/hosts/DNS e restaura LinkDB real+overlay; `disable` grava config
  desabilitado e chama `restore`.
- `/api/persistence` acrescenta em `privacy`: `mode` (`elf`/`legacy`), `elf`,
  `config`, `config_enabled`, `legacy`.
- **Ajustes do Miragem** (`MiragemScene.brs`): linha `Miragem Privacy (ELF
  nativo)` com resumo (Ativo/limitado/Desligado/Parcial/legado + LinkDB +
  modo firewall), ação Ativar/Desativar e restaurar, linha de refresh
  (`GET /api/privacy`), modais de confirmação (`pv_enable`/`pv_disable`) e
  textos PT/EN. Ativar aplica na hora e persiste; desativar restaura na hora e
  impede reaplicação no próximo boot.

## 6. Migração, remoção e rollback

- Migração na TV: atualizar app/bundle (o ZIP Miragem embute
  `bin/miragem-privacy`), re-stage do rootpersist (`root_persist_tv.sh stage`
  → 31 arquivos), depois ativar/desativar pelo Ajustes/manager. Se o bundle
  antigo ainda estiver estagiado, o `privacy_auto_apply` antigo continua
  funcionando até o novo stage (fallback seguro).
- Remover o app Privacy antigo (`apps.sh remove privacy`): com
  `autostart.conf` habilitado + ELF root:root 0755, o hook loga
  `LinkDB/backup preservados (restore ignorado)` e não restaura o LinkDB;
  sem o serviço ELF ativo, mantém o `linkdb-restore` legado.
- Rollback: `POST /api/privacy action=disable` (ou desativar em Ajustes) grava
  config desabilitado e executa `restore`; backup/LinkDB originais voltam.
  Para voltar ao app antigo: `<script antigo> linkdb-apply` ou backup local +
  remover `autostart.conf`; o `privacy.sh` persistido em
  `/nvram/miragem/privacy/privacy.sh` permanece como emergência até a
  limpeza definitiva.

## 7. Build e testes locais

```sh
ARMEL_ROOT=/home/teogabriel/roku-2/brightscript-re/armel-root ./tools/privacy/build.sh
python3 tools/privacy/test_privacy.py     # rootfs fake: config/LinkDB/firewall 15.0.4 vs 15.3.4
python3 tools/privacy/test_privacy_boot.py # lógica shell do boot (novo+legacy)
gcc -DPRIVACY_TEST_BUILD -I tools/privacy -o /tmp/unit tools/privacy/test_privacy.c tools/privacy/privacy_core.c && /tmp/unit
ARMEL_ROOT=... python3 tools/build_parsejson_app.py            # recompila + ZIP
python3 tools/test_release_split.py
node --test studio/tests/*.test.mjs
```

Artefatos (ver relatório da rodada): `tools/miragem-privacy.arm` /
`apps/miragem-roku/bin/miragem-privacy` (ELF32 ARM estático),
`tools/miragemd.arm` / `apps/miragem-roku/bin/miragemd`,
`apps/miragem-roku/dist/miragem-roku.zip` e
`studio/www/resources/miragem-roku.zip` (app 1.2.11).

## 8. Validação na TV (H536X / PTV24G5YR2CP, OS 15.3.4.2402, kernel 4.9.118)

- `miragem-privacy status` read-only: paridade campo a campo com o
  `privacy.sh status` atual (`applied=true`, `state=active`, `limited=true`,
  `limitations` iguais, `firewall` 8 regras `sinkhole_only`/`drop`, IPv6
  indisponível, hosts/DNS, LinkDB 11/11 real).
- `/api/privacy` via manager novo: GET status, POST enable/disable idempotentes;
  config root:root 0644 escrita atomicamente; sem duplicar mounts/regras;
  `linkdb.tsv` original preservado com o mesmo md5 (`db0f15a4...` original da
  TV) após disable+enable.
- Reboot controlado 5x (com bundle 31 arquivos re-estagiado): root/superroot/
  manager/SSH ativos, `attempts=0`, hook mantido; boot habilitado executou
  `PRIVACY elf rc=0 mode=config` e aplicou firewall/hosts/LinkDB 11/11;
  boot desabilitado (rollback) logou `PRIVACY skip (desabilitado em
  autostart.conf)` sem aplicar e com LinkDB restaurado; reativado e
  rebootado voltou ao estado ativo/limitado.
- Remoção do app Privacy 1.0.1 antigo pelo `apps.sh`: `removed=true`, backup
  LinkDB e firewall/hosts/LinkDB do ELF preservados.
- Pendências desta rodada: app Miragem 1.2.11 novo não foi instalado via
  portal/Studio (senha do portal não manipulada); validação visual da nova
  linha de Ajustes e validação em hardware 15.0.4/3940X2 ficam para o owner.

## 9. Limitações e riscos

- **15.3.4 continua limitado:** sem `xt_string`/`ip6_tables` no kernel, o
  firewall IPv4 só faz sinkhole (`127.0.0.2`) e IPv6 não é aplicado; hosts/DNS
  e LinkDB seguem ativos. DoH/DoT/IP fixo não são bloqueados por esse modo.
- **15.0.4 (hardware não retestado nesta rodada):** o ELF preserva detecção de
  capacidades e modo payload v4+v6/`REJECT`; bundle `validated`/legacy v1
  continua coberto pelos testes `test_release_split.py`.
- **Execução root:** o endpoint `/api/privacy` não aceita path/comando vindo do
  app; argv é fixo e o binário é validado (ELF ARM estático, root:root 0755,
  sidecar md5). `/api/tweaks/run` existente continua sendo uma superfície root
  genérica pré-existente do Miragem.
- `miragem.sh`/app Privacy antigo não é mais distribuído; o repo separado não
  deve receber novas features (congelar/apontar para cá).
