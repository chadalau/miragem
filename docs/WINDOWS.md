# Miragem no Windows (PC principal)

No Windows, dentro de `Desktop\pastas\miragem\repo`:

- **Para instalar/gerenciar com o app portátil v1.0.10:** baixe o **Miragem
  Studio 1.0.10** da release
  <https://github.com/teogabrielofc/miragem/releases/tag/v1.0.10>
  ([`Miragem-Studio-1.0.10-win-x64.exe`](https://github.com/teogabrielofc/miragem/releases/download/v1.0.10/Miragem-Studio-1.0.10-win-x64.exe)
  ou
  [`Miragem-Studio-1.0.10-win-x64-portable.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.0.10/Miragem-Studio-1.0.10-win-x64-portable.zip))
  e o app Roku
  [`miragem-roku.zip`](https://github.com/teogabrielofc/miragem/releases/download/v1.0.10/miragem-roku.zip)
  (`Miragem 1.2.8`; o ZIP já vai embutido no Studio). O Studio fala PT-BR/EN/ES
  e instala pelo portal dev Digest (`:80`): **a senha do portal é definida por
  você no dev mode da TV e o campo inicia vazio/obrigatório — não há senha
  padrão no Studio**. O APK Android sai pelo workflow `studio-android.yml`.
  Passo a passo em `docs/QUICKSTART.md` §2 e `docs/INSTALL.md` §3.
- **Menu clássico/alternativo (`Miragem.bat`/`miragem.ps1`):** dê duplo clique
  em **`Miragem.bat`** (ou rode
  `powershell -ExecutionPolicy Bypass -File .\miragem.ps1`).
- O menu oferece:
  1. Abrir Doom na TV (usa SSH `homelab` para rodar o `run.sh` no Linux, que
     checa root/patch e lança; se o Linux estiver desligado, o erro aparece);
  2. Espelhar TV ao vivo com áudio: inicia o `fbserve` na TV via SSH/SCP
     (`tools/tvput.py` + `tools/tvcmd.py`; porta 22, fallback legado 2222/2323),
     inicia a captura ALSA da TV no chroot Alpine
     (`tcp://0.0.0.0:2390?listen=1`), toca o áudio no Windows com `ffplay`
     (`-nodisp`) e abre a janela do espelho (`tvscreen.py` + `ffplay`, 640×360
     escalado 2x = 1280×720). Para OBS: Window Capture na janela "Miragem - TV"
     + Desktop Audio capturando o áudio do sistema;
  3. Abrir Doom e já espelhar com áudio;
  4. Status (root, canal dev, Doom/manager);
  5. Parar espelho/áudio na TV (fbserve/ffmpeg e chroot Alpine).
- Requisitos no Windows: Python 3 (instalado), `ffplay`/`ffmpeg` (WinGet FFmpeg),
  cliente **OpenSSH** (`ssh.exe`/`scp.exe`, já vem no Windows 10+ ou instale
  `OpenSSH Client`; tools usam `ssh`/`scp` para a TV e a chave em
  `%USERPROFILE%\.ssh` ou `ROKU_SSH_KEY`), chave SSH `homelab` configurada
  (`~/.ssh/config`) para o Linux e o pacote `lz4` do Python se usar gravação
  (o espelho ao vivo só usa stdlib/ffplay).
- O `run.sh` no Linux usa root ativo na TV (SSH 22; fallback legado 2222); o
  espelho/áudio também exige root para subir `fbserve` e o chroot/ALSA. Sem
  root o menu avisa. Para instalar/renovar a chave pública na TV:
  `ROKU_HOST=<TV> bash tools/ssh_setup.sh` (no Linux/WSL) — detalhes em
  `docs/SSH.md`.
- **Login manual no Windows:** `ssh root@<TV>`, `scp` e `sftp` (OpenSSH do
  Windows/Git) funcionam digitando a senha root; a senha default é **`miragem`**
  (é a senha root do SSH, diferente da senha do portal dev).
  Para trocar pelo Windows:
  `ssh root@<TV> "sh /nvram/miragem/ssh/start.sh --set-password 'novasenha'"`
  (ou use `tools/ssh_setup.sh --password` no Linux/WSL). As ferramentas do menu
  continuam usando a chave pública sem prompt (o `ssh_setup.sh` envia
  `%USERPROFILE%\.ssh\id_*.pub` quando executado no Windows/Git Bash).
- Para gravar arquivo direto (sem OBS) continue usando no Linux
  `tools/screen_record.sh`; no Windows o foco é o espelho ao vivo para OBS.
