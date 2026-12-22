# Rodar app NDK sem canal `dev` (slot oculto multi-plugin) — método validado

> **Nota (app Roku 1.2.4 / `apps.sh` atual):** este relatório do PoC histórico
> usava o ID derivado `<slot>mir` (ex. `696778mir`). O backend atual usa o
> **mesmo ID do slot original** (ex. `696778`), preserva `title`/`description`
> em SSO, espelha os overlays no chroot do `SdkLauncher` e restaura attr json
> + symlinks no `remove` — ver `docs/BOOTSTRAP.md` e
> `brightscript-re/STORE-SLOT-BUG.md`.

Data: 2026-12-17 · Roku TV H536X (Philco PTV24G5YR2CP) · Roku OS 15.0.4.5537
(`G1G.04E05537A`) · kernel Linux 4.9.118 ARMv7 · TB `192.168.18.76`.

Este é o método que fez o **Miragem NDK** (`roNDK` + `ndk.Start`) rodar de
verdade **sem usar o slot `dev`**, sem substituir app de sistema, sem GOT global
e sem flash/MTD/reboot. A implementação de referência é `tools/apps.sh`
(`install`/`remove`); o alvo validado ao vivo foi o tema oculto
`696684` → `696684mir` (“Hora mágica: Outono”), com UI DirectFB, input, Back e
Home limpos.

> Escopo: uso local/laboratório; não burla DRM/assinatura/firmware. Todos os
> patches/overlays/retags são de **sessão (RAM/tmpfs)**; os únicos estados
> persistentes são pacotes/registro/backups em `/nvram/miragem/apps/` e o
> `srpatch` (aplicado só quando o Miragem inicia).

## 1. Resumo do que era o bloqueio

1. `CreateObject("roNDK")` chama `Whitelist::allow(Feature::NDK=2,
   PluginAttributes)`; o plugin retagado não tem a permissão `ndk` no
   `AuthToken` local.
2. `ndk.Start("pkg:/bin/...")` exige `m.ndk_app_path` no `PluginAttributes`.
3. O `pkg:` do plugin é montado em FUSE com `noexec`.
4. O diretório do plugin em `/tmp/plugin/<dir>` nasce `777` (world-writable) e
   o grsecurity nega `exec` “untrusted” a partir dele.
5. O helper DirectFB precisa mapear `/dev/fb1` corretamente e o wrapper não
   pode ter `roSGScreen` cobrindo a camada DirectFB.

O caminho do `dev` (patch GOT no `SdkLauncher` + overlay) não é necessário nem
suficiente aqui: em slot retagado o `roNDK` é criado no processo
`Application`, então o patch tem que ser no `PluginAttributes`/AuthToken do
próprio plugin.

## 2. Slot oculto e retag em memória

- Escolha um **slot seguro**: tema/screensaver oculto (`_c.has_theme=1` ou
  `_c.has_screensaver=1`), sem `bs_libs_provided`/`sg_component_libs_provided`
  e fora de `rom_only`/apps críticos. Exemplos nesta TV: `696684`, `696778`,
  `696832`.
- Overlay de sessão para `/nvram/plugins`: diretório `plugin_view` em tmpfs
  com symlinks para os originais e o ZIP novo (o `/nvram/plugins` real não é
  alterado). A view precisa ser **`777`** para o plugin manager (uid app) criar
  `<runtime>.unloaded`/`images`; o backup original fica em
  `/nvram/miragem/apps/backups/<id>/`.
- ZIP do app vai para `/nvram/plugins/<runtime_id>.zip` (na view). O package
  `manifest` tem `id=miragem`, `title=Miragem`, `ndk_app_path=/bin/miragem_ndk`
  etc.
- Retag via `patchtool` (ptrace, só RAM):
  - `attrsetid <attr> <runtime_id>` — `PluginAttributes+0x164` (`<slot>mir`,
    cabe em SSO);
  - `repokey 0x41d1ada0 <slot> <runtime_id>` — chave do `repository` map;
  - `rawstr <attr+0xac> /nvram/plugins/<runtime_id>.zip` — `_pkg_path` (valor
    ≤ tamanho do buffer antigo);
  - ajusta `title`, `classification=Video`, `hidden=0`, `_c.has_theme=0`,
    `_c.has_ui=1`, `_c.has_screensaver=0`, versões, tema vazio,
    `ui_resolutions`, `description`, `usingBytecodeURL=0`, `bytecodeURL=""`,
    `bytecodeVersion=0`. **Não** é preciso renomear
    `ndk_libs_required`/`paymentSchedule` nem escrever `SDKLauncherSupported`
    (fica `0`, como no tema original).
- LinkDB em overlay de sessão (`/nvram/system.conf.db` → cópia em tmpfs) via
  `/bin/linkdbedit`: adiciona `<runtime_id>` em `PluginOrder` (depois do slot
  original) e em `HomeScreenVisibleTileOrder` (antes de `dev`), se visível.
  Nada é persistido no DB real.

## 3. `ndk_app_path` sem renomear chaves

No primeiro launch o próprio Roku faz o **merge do `manifest`** no
`PluginAttributes` em memória e adiciona `ndk_app_path=/bin/miragem_ndk` (além
de `subtitle`, `splash_*`, `supports_input_launch` etc.). O `main.brs` chama
`CreateObject("roNDK")` e `ndk.Start` **depois** desse merge (a janela de 8 s
do wrapper cobre também o watcher de execução). Por isso não é necessário
alterar o mapa de atributos no install.

## 4. Whitelist NDK: vtable fake no AuthToken local

Desmontagem de `Whitelist::allow` em `libUILib.so` (base `0x41000000`, mesma
build 15.0.4.5537):

- Feature `NDK = 2`; o objeto AuthToken vem do `shared_ptr` em
  `PluginAttributes+0x38` (`ptr` em `+0x38`, `ctrl` em `+0x3c`).
- O código faz `r3 = [r0]` (vptr do AuthToken) e `r3 = [r3+8]` (slot 2 =
  `hasPerm`), chamando a função com a string `"ndk"`.
- A vtable original em `0x41cac734` tem 12 words (48 bytes):

```
0: 0x418aee9d  1: 0x418aeeb9  2: 0x418aede9  3: 0x418b6961
4: 0x418b6875  5: 0x418aee2f  6: 0x418aee59  7: 0x418aee89
8: 0x418aee97  9: 0x418aee53 10: 0x00000000 11: 0x41cf244c
```

- O wrapper do slot 2 (`0x418aede9`) testa `AuthToken::expired` e depois chama
  `AuthToken::hasPerm("ndk")`.
- **Gadget:** `0x4113c7b3` em `libUILib` é o ponteiro Thumb para
  `movs r0,#1; bx lr` (endereço 0x4113c7b2 + bit Thumb 1), ou seja,
  `hasPerm("ndk") = true`.
- **Implementação sem alocar memória:** ao preparar o attr, `bytecodeURL`
  original (string longa, ~76 B) é limpo para `""`, deixando o buffer antigo
  alocado (leak) em `fake_vptr`. Escrevemos nesse buffer uma cópia das 12 words
  da vtable real com a word 2 trocada pelo gadget. Depois gravamos
  `*(uint32_t *)token_obj = fake_vptr`, onde `token_obj` é o ponteiro lido de
  `attr+0x38`.
- `backups/<id>/ndk.env` guarda `token_obj`, `token_vptr` (original
  `0x41cac734`), `fake_vptr` e `fake_orig_hex` (os primeiros 48 bytes
  originais do buffer). O `remove` restaura o vptr **somente se** ainda for o
  fake, restaura os 48 bytes originais, devolve id/repo/pkg_path e restaura os
  atributos lendo o mapa **vivo** (nós atuais), com `attrset` para strings
  curtas e `strref` verificado para strings longas.

Resultado prático validado: com o AuthToken original o `roNDK` vem invalid
(`MiragemErrorScene`); com a vtable fake `roNDK=roNDK` e o `ndk.Start` sobe o
binário nativo.

## 5. Execução do binário: `noexec` do FUSE + dir 777 (grsec)

O `pkg:` do plugin é FUSE `noexec`; além disso `/tmp/plugin/<dir>` é criado
`777`, então o grsecurity bloqueia:

```
grsec: denied untrusted exec (due to file in world-writable directory)
  of /tmp/plugin/<dir>/pkg_/bin/<bin> ...
```

Solução (watcher root de sessão, iniciado por `apps.sh install`, parado no
`remove`):

1. extrai o ZIP persistente (`/nvram/miragem/apps/packages/<id>.zip`) em
   `/tmp/miragem/ndk_exec/<id>` com **todos os diretórios `755`** e binários
   `755`, gravando o marcador `.miragem_exec`;
2. localiza o dir montado do runtime em `/tmp/ipc/plugins/*.attr`
   (`_id` → `_install_path`) e faz `mount --bind` da árvore sobre
   `/tmp/plugin/<dir>/pkg:` (tmpfs sem `noexec`), o que propaga para o
   namespace do `SdkLauncher`;
3. mantém `/tmp/plugin/<dir>` em **`775`** (dono/grupo 500, app uid 501 está
   no grupo 500), revertendo o `777` que o plugin manager recria;
4. na falha de bind, remove bind antigo `//deleted` e repete (self-heal);
5. usa `sleep 1` (BusyBox desta TV **não** aceita `sleep 0.4`; fração vira
   spin/erro).

O `main.brs` espera 8 s antes de `CreateObject("roNDK")`/`ndk.Start` para dar
janela ao watcher. `remove` mata o watcher, desmonta os binds e apaga
`/tmp/miragem/ndk_exec`.

## 6. Vídeo DirectFB e tela preta

- No caminho normal o wrapper **não cria `roSGScreen`/SceneGraph** (só usa
  `MiragemErrorScene` se `roNDK` vier invalid). UI SceneGraph cobriria a
  camada DirectFB.
- `miragem_ndk` desenha no `/dev/fb1` (1280×720, 32 bpp, 2 páginas) e sobe
  `miragem_display_helper` (o `doom_display_helper` do Doom), que lê a página
  visível (`yoffset`) e copia para uma surface DirectFB 1.4 `system=roku`
  (`IPC Compositor layer`), que aparece na TV.
- **Causa da tela preta encontrada:** o helper foi compilado com headers musl
  (`off_t` 64 bits) mas linkado à `libc` glibc ARM (cujo `mmap` espera `off_t`
  32 bits). O chamado `mmap` lia lixo no stack como offset e retornava
  `EINVAL`: o helper morria zumbi e a TV ficava preta, embora o `fb1` bruto
  tivesse a UI (o `screen.sh` mostrava imagem; o painel não). **Fix:** chamar o
  símbolo `mmap64` da glibc explicitamente
  (`apps/doom-ndk/native/doom_display_helper.c`). Validado com
  `DOOM_DISPLAY_HELPER_READY`, surface e layer `1280x720`, processo vivo
  (`state=R`).
- Diagnóstico útil: `miragem_display` zumbi (`state=Z`) em `/proc` = helper
  morreu; `DOOM_DISPLAY_HELPER_ERR mmap fb1` no log do plugin = esse ABI.

## 7. UI nativa

A UI do Miragem usa fonte bitmap 5×7 desenhada em `g_canvas` 1280×720. A
primeira versão tinha textos em escala 1–2 (7–14 px), que na TV pareciam
borrados, e `|` caía em `?` (fora da tabela 32–95). A versão validada:

- todo texto em **escala ≥ 3** (títulos 4–6, corpo 3; traços de 3–6 px),
  contraste alto, bordas 2–3 px;
- glifo `|` implementado no `draw_text`;
- toasts curtos; captura de referência `/tmp/opencode/ui_v3.png` (fb1).

## 8. Checklist de validação ao vivo (2026-12-17)

- [x] `apps.sh install miragem 696684` (slot oculto) → retag, patch do
      AuthToken, watcher e alvo de execução.
- [x] AuthToken original → `MiragemErrorScene`; com vtable fake →
      `MRG_RONDK_TYPE=roNDK` e `ndk.Start` OK.
- [x] Processos: `miragem_ndk` (uid 500, ppid `Application`), `miragem_display`
      (`state=R`), `roku_input_helper`.
- [x] DirectFB surface/layer 1280×720, `DOOM_DISPLAY_HELPER_READY`.
- [x] UI no fb1; D-pad muda seleção, OK confirma, Back mostra
      `MIRAGEM_NDK_EXIT_OK`/`EXIT_USER_NAV` e volta à Home limpa; Home do
      sistema mata os helpers sem resíduo.
- [x] `apps.sh remove miragem` restaura attr/token/pkg, para watcher, desmonta
      binds (inclusive cópias propagadas no namespace do `SdkLauncher`), limpa
      LinkDB/registro; `install` de novo + launch automático passou.
- [ ] Validação pós-reboot do bootstrap (root→superroot→manager; **não**
      instala NDK automaticamente — só reabilita `.meta` existente).

## 9. Limitações

- Endereços (`0x41cac734`, `0x41d1ada0`, `0x4113c7b3`, offsets de attr) são da
  build Roku OS `15.0.4.5537` H536X; outra build exige re-derivar.
- Root+superroot são obrigatórios (retag/overlay/watcher/mount) e vêm do app
  Roku `Miragem 1.2.3` (ParseJSON UAF, dev mode/sideload) ou do fluxo Ginga;
  são de sessão (resetam no reboot). A instalação/remoção atual de apps usa a
  Loja GitHub (`miragem-apps/index.json`) / `tools/apps.sh` com os helpers do
  `tools/install_manager.sh`; o app Roku tem 5 abas (sem Tweaks) e idioma
  automático PT/EN.
- O `remove` não apaga chaves extras criadas pelo merge do `manifest`
  (`ndk_app_path`, `subtitle`, etc.) nem sempre recupera a `description` longa
  do tema (cosmético; some no reboot).
- `doom_dev.zip` pré-empacotado ainda carrega o helper antigo; o binário/fonte
  em `apps/doom-ndk/{bin,native}` já tem o fix `mmap64`, e o pacote do Miragem
  (`store/packages/miragem-ndk.zip`, md5
  `19a58726c1b02faa8fc70fd2e07d49f7`) já sai com ele.
