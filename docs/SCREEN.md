# Tela no PC (mirror, tipo scrcpy)

`tools/screen.sh` mostra a **UI da TV** (`/dev/fb1`) numa janela do PC, com
**áudio opcional/por padrão no modo ao vivo** (`SCREEN_AUDIO=1` via ALSA
`hw:0,1`; `SCREEN_AUDIO=0` deixa só vídeo; `shot`/`--record` não usam o
streaming de áudio). É o mesmo princípio do scrcpy, sem encoder de vídeo: a TV
envia apenas os tiles 64×64 que mudaram e o PC monta o frame localmente (ou
LZ4/downsample — veja §Atualização).

Funciona com root ativo vindo dos **dois fluxos** da v1.0.11: app Roku
`Miragem 1.2.8` (ParseJSON UAF, dev mode/sideload) ou fluxo Ginga; o SSH/SCP
na porta 22 é instalado no pós-root (`docs/SSH.md`). Testado no **H536X /
PTC24G5** com **15.0.4.5537** (fb1 1280×720, 32 bpp, stride 5120, double
buffer de 1440 linhas). Serve para qualquer Roku com root e framebuffer
compatível; o `fbserve` avisa se o formato não for 16/32 bpp.

## Uso

```sh
# janela ao vivo (Ctrl-C encerra)
ROKU_HOST=192.168.1.100 bash tools/screen.sh

# screenshot (PNG) sem abrir janela
ROKU_HOST=192.168.1.100 bash tools/screen.sh shot tela.png

# gravar vídeo (MP4) da UI — Ctrl-C encerra
ROKU_HOST=192.168.1.100 bash tools/screen.sh start --record video.mp4

# gravar 30 s e sair (fps padrão 15; use --fps N)
ROKU_HOST=192.168.1.100 bash tools/screen.sh start --record video.mp4 --duration 30

# forçar Tk (sem ffplay) e ampliar 2x
ROKU_HOST=192.168.1.100 bash tools/screen.sh start --tk --scale 2

# controlar a TV pelo teclado do PC (Tk + ECP)
ROKU_HOST=192.168.1.100 bash tools/screen.sh start --control

# modo leve: RGB565 (metade da banda, leve banding de cor)
ROKU_HOST=192.168.1.100 SCREEN_BPP=16 bash tools/screen.sh

# encerrar o servidor na TV (caso algo fique rodando)
ROKU_HOST=192.168.1.100 bash tools/screen.sh stop
```

Requisitos:

- **shell root** na TV (SSH 22 via Dropbear ou fallback legado 2222); o
  upload/download usa `tvput.py`/`tvget.py` (SCP/SFTP por SSH, fallback 2323).
  O `tools/install_manager.sh`/bootstrap sobe o SSH (veja `docs/SSH.md`);
- no PC, `ffplay` (pacote `ffmpeg`) **ou** `python3-tk` (Tk). Com PIL a janela
  fica mais rápida; sem PIL o Tk usa PPM.
- o binário vai para `/tmp/fbserve` a cada uso (some no reboot). A porta padrão
  é **2331** (`SCREEN_PORT`), a taxa **10 fps** (`SCREEN_FPS`).

## Build do binário ARM

```sh
TC=~/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf
$TC-gcc -O2 -static -no-pie -s -o tools/fbserve.arm tools/fbserve.c
```

O `tools/fbserve.arm` já vai versionado no repo; o build só é necessário se
mexer no `fbserve.c`.

## Pelo gerenciador (TV)

Em **Ajustes → Sessão (runtime) → Tela no PC (mirror)** dá para **iniciar/parar**
o `fbserve` na TV e ver a porta/bpp. Depois, no PC, rode só o viewer:

```sh
ROKU_HOST=192.168.1.100 python3 tools/tvscreen.py --host 192.168.1.100
```

O botão usa `/api/screen` (GET status, POST start/stop) no `miragemd`; o
`fbserve` é instalado em `/tmp/miragem/fbserve` pelo `install_manager.sh`.
A porta 2331 fica aberta só enquanto estiver ligado.

## Controle pelo PC (`--control`)

No modo Tk, o teclado manda ECP para `http://TV:8060` (sem root; a TV recusa
ECP vindo de loopback, mas do PC funciona). Se a rede bloquear, use o relay do
gerenciador: `--ecp http://IP-DO-PC:8092`.

| tecla | TV |
|---|---|
| setas | direcional |
| Enter | OK/Select |
| Backspace | voltar |
| Esc ou H | Home |
| espaço / P | Play |
| S | Stop |
| R / F | retroceder / avançar |
| + / − | volume |
| M | mudo |
| I | Info |
| PageUp/PageDown | canal +/− |

O `ffplay` não repassa teclas; com `--control` o viewer usa Tk automaticamente.

## Modo 16 bpp (`SCREEN_BPP=16`)

O servidor converte BGRX→RGB565 na TV; o payload cai pela metade (tiles de
64×64 com 2 B/pixel). Custa um pouco de cor (banding), mas ajuda muito em Wi-Fi
fraca. O PC continua montando o frame local e o `--shot` funciona igual.

## Como funciona

1. `screen.sh` envia `fbserve.arm` e o inicia na TV:
   `fbserve -d /dev/fb1 -p 2331 -f 10`.
2. `fbserve` abre `/dev/fb1`, faz `mmap` e lê só a área visível
   (`yoffset` do double buffer do compositor).
3. Compara com o frame anterior e manda **somente os tiles 64×64 alterados**
   (cabeçalho `FBS2`, little-endian; detalhes no topo de `tools/fbserve.c`).
4. `tools/tvscreen.py` recebe, aplica os tiles num frame local e mostra via
   `ffplay` (rawvideo BGRA/RGB565) ou Tk; `--shot` salva PNG.
5. Sem mudança na tela, **não trafega nada** (0 B/s parado).

Medição no H536X: tela parada = 0 B/s; navegando no Home = ~0,7–2,3 MB por
frame alterado e ~6 fps efetivos na Wi-Fi. É suficiente para acompanhar o
controle remoto; não é vídeo em 30/60 fps nem transmissão de vídeo.

## Limites conhecidos

- **Só a UI (fb1).** O plano de vídeo (`/dev/fb0`) não é capturado: conteúdo de
  vídeo (apps de streaming, HDMI, canais) aparece preto/estático no espelho.
  Para conteúdo DRM isso é intencional.
- **Áudio:** o `screen.sh` ao vivo espelha o áudio da TV por padrão
  (`SCREEN_AUDIO=1`, chroot Alpine/ALSA → TCP 2390 → `pw-play`/`ffplay` no PC);
  `SCREEN_AUDIO=0` desliga. `tools/screen_record.sh` grava vídeo+áudio em MP4
  (seção própria); `--record` do `screen.sh` grava só vídeo.
- **Controle remoto pelo PC:** `--control` (Tk) mapeia o teclado para ECP
  (`http://TV:8060` ou o relay `--ecp http://IP-DO-PC:8092`, porque o ECP
  recusa loopback na própria TV); `ffplay` não repassa teclas. Também é
  possível mandar teclas pelo `miragemd`/`/api/remote` ou
  `curl -X POST .../keypress/<Key>`.
- **Root necessário** só para subir o binário e ler o framebuffer; o app em si
  roda como root em `/tmp/fbserve`.
- A porta 2331 **não tem autenticação**: qualquer um na LAN que conecte vê a
  tela. Use `screen.sh stop` quando terminar ou restrinja no firewall.
- Resolução/formato: 16 ou 32 bpp; se o fb tiver outra profundidade o
  `fbserve` recusa e mostra o motivo no `/tmp/fbserve.log`.

## Problemas comuns

| sintoma | causa/providência |
|---|---|
| `sem shell root na TV ... (SSH 22/legado 2222)` | rode o instalador/root (a TV perdeu o root no boot) ou `tools/install_manager.sh` |
| `envio do fbserve` / upload falhou | SSH/SCP ou fallback 2323 sem acesso | `ROKU_HOST=TV bash tools/install_manager.sh` (instala SSH) e teste `ssh root@TV id` |
| `ffplay nao abriu a janela (sem DISPLAY?)` | rode no desktop ou use `--tk` |
| `bind: Address in use` | outro `fbserve` vivo: `screen.sh stop` e tente de novo |
| janela preta | tela realmente preta (HDMI/entrada de vídeo) ou fb0; abra o Home |
| cores trocadas | fb não é BGRX; confira `fbserve.log` (bpp/stride) |

## Atualização — FPS alto (LZ4 + downsample) e gravação

O `fbserve` agora tem compressão **LZ4** (`-z`), aceleração configurável
(`-a N`, default 8) e **downsample** opcional (`-s N`, `2` = metade X/Y).
No modo LZ4 o frame cru inteiro é comprimido e enviado como um bloco só
(flags=2), evitando o custo de tiles no viewer Python. `tvscreen.py` descomprime
com o módulo Python `lz4` (instale `python3-lz4`/`pip install lz4`; se faltar,
use `SCREEN_LZ4=0` para voltar ao modo tiles sem compressão).

Padrões do `tools/screen.sh`:
- visualização/gravação (**rápido**): `SCREEN_BPP=16`, `SCREEN_SCALE=2`
  (640x360), `SCREEN_FPS=30`, `SCREEN_LZ4=1`.
- `shot` (PNG): força `SCREEN_BPP=32`, `SCREEN_SCALE=1` (1280x720).
- para qualidade máxima ao vivo/gravar: `SCREEN_BPP=32 SCREEN_SCALE=1
  bash tools/screen.sh start ...` (mais banda/CPU; ~12 fps de jogo em movimento).
- gravação: `--record out.mp4` usa 30 fps por padrão, x264 `veryfast` CRF 20;
  quando o stream é 640x360 ele faz upscale nearest 2x para 1280x720
  (`--out-scale N` para controlar). Exemplo:
  `ROKU_HOST=192.168.1.100 bash tools/screen.sh start --record jogo.mp4 --duration 60`
- logs da TV: `/tmp/fbserve.log` (tamanho comprimido, read/comp ms por frame).

Medição na TV com Doom rodando: `-z -16 -s 2` ≈ 25 fps recebidos
(~80-95 KB/frame LZ4; read ~12-16 ms, comp ~4-12 ms); `-z -32 -s 2` ≈ 21 fps;
`-z -32` (720p cheio) ≈ 12 fps. `fbserve.arm` é compilado com `lz4.c`:

```sh
TC=~/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-gcc
$TC -O2 -static -no-pie -s -Itools -o tools/fbserve.arm tools/fbserve.c tools/lz4.c
```

Observação: gravar direto na TV pelo chroot Alpine + ffmpeg é possível em
tese, mas o `ffmpeg` do chroot não estava validado para capturar o fb1 double
buffer e a codificação x264 no ARM da TV tende a ser mais lenta; para gravar o
jogo o caminho recomendado é o espelho LZ4 acima (o PC codifica em x264).

## Gravar vídeo + áudio (`tools/screen_record.sh`)

O `screen.sh --record` grava só vídeo. Para gravar **com áudio da TV**:

```bash
ROKU_HOST=192.168.1.100 bash tools/screen_record.sh ~/doom_av.mp4 --duration 60
```

Como funciona: com root ativo (SSH 22 ou legado 2222), monta o chroot Alpine do pendrive
(`/media/RW/ext1:/alpine/alpine.img` em `/tmp/alp`), captura o playback loopback
do ALSA `hw:0,1` (`ffmpeg -f alsa -i hw:0,1` → WAV 48 kHz estéreo), grava o
vídeo pelo espelho LZ4 (`screen.sh start --record ...`) e no PC faz o mux
H.264 + AAC (`-shortest`, cortando o offset de início do áudio). O MP4 final
fica 1280x720 30 fps (upscale nearest de 640x360) com áudio; sem root na TV o
script avisa e grava só vídeo. O chroot é desmontado/limpo ao final (se já
estava montado, é reutilizado). O `screen.sh` normal continua só vídeo.

## Espelho ao vivo com áudio (OBS / janela)

`tools/screen.sh start` agora também espelha o **áudio da TV** por padrão
(`SCREEN_AUDIO=1`): o áudio do ALSA `hw:0,1` é capturado no chroot Alpine,
enviado por TCP (`2390`) e tocado no PC (`pw-play` ou `ffplay`). Assim dá para
fazer *Window Capture* da janela do espelho + *Desktop Audio* no OBS (ou
qualquer gravador de tela) sem arquivo intermediário. `SCREEN_AUDIO=0` desliga
e deixa só vídeo; `SCREEN_AUDIO_PORT=2390` muda a porta. O áudio só liga com
root ativo na TV (SSH 22 ou legado 2222); sem root avisa e segue só vídeo. `tools/screen.sh
stop` encerra vídeo e áudio; `--record` e `shot` não usam esse streaming (para
arquivo use `tools/screen_record.sh`).

Exemplo:
```bash
ROKU_HOST=192.168.1.100 bash tools/screen.sh start --control
# janela no PC (ffplay/Tk) + áudio no PC; Ctrl-C encerra tudo
```
