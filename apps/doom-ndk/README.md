# Doom NDK (Roku TV H536X / 15.0.4.5537) — app nativo via `roNDK`/`ndk.Start`

Doom de verdade (doomgeneric + `DOOM1.WAD` shareware) rodando como processo
nativo ARMv7 no canal **dev** (`roNDK`/`ndk.Start`), renderizando em tela cheia
1280x720 direto em `/dev/fb1` e lendo o controle remoto da TV via
`libRokuNDK.so` (`RokuInputContext_*`). Sem áudio.

Relatório completo: [`miragem-repo/docs/DOOM-NDK.md`](../../docs/DOOM-NDK.md)
(cópia/notas e evidências em `roku/analysis/doom-ndk/`).

## Controles (controle remoto / ECP equivalente)

| Controle | Ação |
|---|---|
| D-pad ↑ / ↓ | andar para frente / trás |
| D-pad ← / → | girar esquerda / direita |
| OK / Select | atirar (e confirmar em menus) |
| Play / Pause | usar / abrir portas (spaces) |
| Rewind / Rev (segurar) | strafe: ←/→ viram strafe lateral |
| Forward / Fwd (segurar) | correr |
| Info (`*`) | alternar automap |
| Back | menu / pausa (abre o menu do Doom; não fecha o app) |
| Home | sai para a Tela Inicial (sistema; encerra o processo nativo) |

## Arquitetura

1. `components/DoomNdkTask.brs`: Task (MAIN/TASK) espera 8 s pelo patch
   RAM-only do `SdkLauncher`, cria `roNDK` e chama
   `ndk.Start("pkg:/bin/doom_ndk", [], ["DOOM_PORT=45679", ...])`.
   O `ndk.Start` bloqueia a VM BrightScript enquanto o processo nativo vive
   (por isso o app pai é mínimo; **não** há wrapper BrightScript desenhando
   frames nem recebendo teclas).
2. `bin/doom_ndk` (estático musl, ARMv7, doomgeneric 320x200 indexado CMAP256):
   - lê `/pkg_/doom1.wad` (`assets/doom1.wad` shareware, md5
     `f0cefca49926d00903cf57551d901abe`);
   - desenha em `/dev/fb1` (mmap 1280x720 32bpp, stride 5120, double buffer
     com `yoffset`): escala 320x200 → 1280x720 (4x horizontal, nearest
     vertical), paleta → XRGB; limpa a página oculta quando o compositor troca
     o `yoffset` (evita resíduo na Home);
   - sobe servidor HTTP de debug em `0.0.0.0:45679` (`/status`, `/frame8.bmp`,
     `/frame24.bmp`, `/frame.bmp`, `/key?c=...&d=...`, `/raw?k=..&d=..`,
     `/quit`) usado para evidências/testes no PC;
   - dispara `bin/roku_input_helper` como filho (pipe no stdout) para ler o
     controle remoto e traduzir os bitmasks para keycodes Doom.
3. `bin/roku_input_helper`: ELF dinâmico ARM (glibc do Roku, poucos KB) que
   linka em `/lib/libRokuNDK.so` e usa `RokuInputContext_create`,
   `RokuInputContext_getEvent`, `RokuInputEvent_getType/getKey/release`.
   Imprime `E <down 0|1> <keymask>`; o Doom lê o pipe sem bloqueio.
   Bitmasks: `0x1` up, `0x2` down, `0x4` left, `0x8` right, `0x10` OK,
   `0x20` play, `0x40` rev, `0x80` fwd, `0x100` back, `0x200` info.

## Arquivos

```text
manifest                     # title=Doom NDK; ndk_app_path=/bin/doom_ndk
source/main.brs              # roSGScreen + DoomScene
components/DoomScene.*       # Scene mínima (fundo preto + status)
components/DoomNdkTask.*     # Task: espera 8 s -> roNDK -> ndk.Start
native/doomgeneric_roku.c    # camada de plataforma: fb1 + input helper + HTTP debug
native/doomgeneric/          # fonte doomgeneric (GPLv2)
native/roku_input_helper.c   # helper de input libRokuNDK
native/build_input_helper.sh # rebuild do helper (sysroot glibc do Roku)
build_native.sh              # build do bin/doom_ndk (estático musl ARMv7)
build_app.py                 # empacota doom_dev.zip (com +x em bin/*)
assets/doom1.wad             # DOOM1.WAD shareware 1.9 (4.196.020 bytes)
bin/doom_ndk                 # binário ARM estático
bin/roku_input_helper        # binário ARM dinâmico (glibc Roku)
doom_dev.zip                 # ZIP final do app dev
apply.sh                     # apply|restore|status dev (overlay + patch RAM)
evidence/                    # screenshots, logs, estados
```

## Instalar / rodar / reverter (TV com root ativo)

Requer root/superroot (2222) e agente 2323; o script usa os helpers do
`native-poc` (`procwrite`, `ptraceput`, `patch_both.sh`).

```bash
cd /home/teogabriel/roku-2
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh apply dev
# joga na TV (controle remoto). Para sair: Home.
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh status
ROKU_HOST=192.168.18.76 bash miragem-repo/apps/doom-ndk/apply.sh restore dev
# restore: Home, restaura GOTs (0x00041698), umount do overlay, devolve
# mod_cache dev.{ccc,mod} original e relança tvinput.hdmi1 (Xbox).
```

`restore` é seguro/idempotente para o estado final; `apply` só usa o slot
`dev` e não altera `/nvram/incoming/dev.zip` (md5
`da932bab0954b86d1483f732f16f2df3`), LinkDB nem outros plugins. O overlay e o
patch GOT são de sessão (RAM/tmp), reversíveis; somem no reboot junto com o
root.

## Build

```bash
# Doom estático musl (ARMv7, ~22 s, single-thread nice)
bash build_native.sh arm

# Helper dinâmico (já versionado em bin/roku_input_helper; ver script)
bash native/build_input_helper.sh

# ZIP dev
python3 build_app.py
```

O helper dinâmico foi linkado com `crt1.o` do Debian
`libc6-dev-armhf-cross` e as libs glibc do próprio Roku (`/lib`, `/usr/lib`)
extraídas para `/tmp/opencode/glibc-arm`; veja `native/build_input_helper.sh`.
O binário pronto está no repo; o build do helper só é necessário se mudar o
fonte.

## Licença / créditos

- Engine: [doomgeneric](https://github.com/ozkl/doomgeneric) (GPLv2), derivado
  de Chocolate Doom / Doom (id Software, GPLv2).
- `DOOM1.WAD` 1.9 shareware da id Software (licença shareware; uso local,
  não commitar em repo público). MD5 `f0cefca49926d00903cf57551d901abe`.
- Plataforma: Roku OS 15.0.4.5537, H536X / Philco PTV24G5YR2CP.
