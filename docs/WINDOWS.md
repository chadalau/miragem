# Miragem no Windows (PC principal)

No Windows, dentro de `Desktop\pastas\miragem\repo`:

- Dê duplo clique em **`Miragem.bat`** (ou rode
  `powershell -ExecutionPolicy Bypass -File .\miragem.ps1`).
- O menu oferece:
  1. Abrir Doom na TV (usa SSH `homelab` para rodar o `run.sh` no Linux, que
     checa root/patch e lança; se o Linux estiver desligado, o erro aparece);
  2. Espelhar TV ao vivo com áudio: inicia o `fbserve` na TV via `tools/tvput.py`
     + `tools/tvcmd.py`, inicia a captura ALSA da TV no chroot Alpine
     (`tcp://0.0.0.0:2390?listen=1`), toca o áudio no Windows com `ffplay`
     (`-nodisp`) e abre a janela do espelho (`tvscreen.py` + `ffplay`, 640×360
     escalado 2x = 1280×720). Para OBS: Window Capture na janela "Miragem - TV"
     + Desktop Audio capturando o áudio do sistema;
  3. Abrir Doom e já espelhar com áudio;
  4. Status (root, canal dev, Doom/manager);
  5. Parar espelho/áudio na TV (fbserve/ffmpeg e chroot Alpine).
- Requisitos no Windows: Python 3 (instalado), `ffplay`/`ffmpeg` (WinGet FFmpeg),
  chave SSH `homelab` configurada (`~/.ssh/config`) e o pacote `lz4` do Python
  se usar gravação (o espelho ao vivo só usa stdlib/ffplay).
- O `run.sh` no Linux usa root ativo na TV (2222); o espelho/áudio também exige
  root para subir `fbserve` (2323) e o chroot/ALSA. Sem root o menu avisa.
- Para gravar arquivo direto (sem OBS) continue usando no Linux
  `tools/screen_record.sh`; no Windows o foco é o espelho ao vivo para OBS.
