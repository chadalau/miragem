/*
 * doomgeneric_roku.c - camada de plataforma Doom (doomgeneric) para Roku NDK.
 *
 * Roda como processo nativo do plugin (roNDK/ndk.Start), uid do app, chroot do
 * plugin. Renderiza Doom em 320x200 indexado (CMAP256) e expoe um servidor HTTP
 * minimo single-thread na porta 45679:
 *
 *   GET /frame.bmp        -> BMP 8-bit (paleta 256, top-down) 65 KB
 *   GET /frame8.bmp       -> idem
 *   GET /frame24.bmp      -> BMP 24-bit top-down 192 KB
 *   GET /status           -> texto/JSON simples (pid/uid/wad/frames/fps)
 *   GET /key?c=up&d=1     -> evento de botao (c=up/down/left/right/ok/play/
 *                            back/fwd/rev/info/...); d=1 press, d=0 release
 *   GET /raw?k=<int>&d=1  -> injeta keycode Doom cru (teste/automacao)
 *   GET /quit             -> encerra o processo nativo
 *
 * O wrapper BrightScript (canal dev) busca /frame.bmp com roUrlTransfer para
 * tmp:/ e mostra num Poster (loadSync) e manda onKeyEvent para /key.
 * O servidor e' drenado em DG_GetTicksMs/DG_SleepMs (mesma thread do engine,
 * sem locks).
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>
#include <time.h>
#include <signal.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <linux/fb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>

#include "doomgeneric.h"
#include "doomkeys.h"
#include "i_video.h"

#define ROKU_PORT 45679
#define FB_W 320
#define FB_H 200
#define FB_PIXELS (FB_W * FB_H)
#define BMP8_HDR 1078u
#define BMP24_HDR 54u
#define BMP8_SIZE (BMP8_HDR + FB_PIXELS)
#define BMP24_SIZE (BMP24_HDR + FB_PIXELS * 3u)
#define MAX_CONN 8
#define REQ_MAX 1024

/* ------------------------------------------------------------------ */
/* Estado global do frame / input                                      */
/* ------------------------------------------------------------------ */

static uint8_t s_fb[FB_PIXELS];       /* ultimo frame indexado (snapshot) */
static uint8_t s_pal[256 * 3];        /* RGB da paleta atual */
static volatile uint32_t s_frame_seq = 0;
static volatile uint32_t s_frames = 0;

static struct {
    int pressed;
    unsigned char key;
} s_keyq[256];
static unsigned s_keyq_r = 0, s_keyq_w = 0;

static int s_listen = -1;
static volatile int s_quit = 0;
static time_t s_start_time = 0;
static char s_wad_path[256] = "?";
static char s_last_key[64] = "-";
static unsigned s_conn_accepted = 0, s_http_requests = 0, s_frame_served = 0;
static char s_last_req[96] = "-";

/* framebuffer direto /dev/fb1 (UI) */
static int s_fb_fd = -1;
static uint8_t *s_fb_map = NULL;
static size_t s_fb_maplen = 0;
static int s_fb_w = 0, s_fb_h = 0, s_fb_stride = 0, s_fb_bpp = 0;
static uint8_t s_fb_rowmap[1024];

/* helper de input (libRokuNDK via processo dinamico) */
static int s_in_fd = -1;
static char s_in_buf[512];
static int s_in_len = 0;
static unsigned s_input_events = 0;
extern void roku_audio_pump(void);
extern unsigned long long roku_audio_bytes, roku_audio_frames, roku_audio_drops, roku_audio_started;
extern unsigned long long roku_music_frames, roku_music_notes;
extern int roku_opl_ready;
extern unsigned int roku_music_peak;
extern int roku_audio_helper_pid, roku_audio_active;
static int s_display_pid = -1;
static void display_stop(void);
static int s_orig_ppid = -1;
static unsigned s_parent_check = 0;
static int s_prev_yoff = -1;
static unsigned s_yoff_changes = 0;
static void handle_button(const char *name, size_t nlen, int down);

/* botoes de alto nivel e estado */
enum {
    BTN_UP, BTN_DOWN, BTN_LEFT, BTN_RIGHT, BTN_OK, BTN_PLAY,
    BTN_REV, BTN_FWD, BTN_INFO, BTN_BACK, BTN_OPTIONS, BTN_COUNT
};
static int s_btn_down[BTN_COUNT];
static int s_strafe_mod = 0;
static int s_cur_left_key = 0;   /* 0 = nenhum */
static int s_cur_right_key = 0;

static void key_push(int pressed, unsigned char key)
{
    unsigned next = (s_keyq_w + 1) % (sizeof(s_keyq) / sizeof(s_keyq[0]));
    if (next == s_keyq_r) return; /* cheia: descarta */
    s_keyq[s_keyq_w].pressed = pressed ? 1 : 0;
    s_keyq[s_keyq_w].key = key;
    s_keyq_w = next;
}

static void key_push_pair(int pressed, unsigned char k1, unsigned char k2)
{
    key_push(pressed, k1);
    if (k2) key_push(pressed, k2);
}

/* ------------------------------------------------------------------ */
/* Setup de rede                                                       */
/* ------------------------------------------------------------------ */

static void set_nonblock(int fd)
{
    int fl = fcntl(fd, F_GETFL, 0);
    if (fl >= 0) fcntl(fd, F_SETFL, fl | O_NONBLOCK);
    int one = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
}

static void fb_init(void)
{
    int fd = open("/dev/fb1", O_RDWR);
    if (fd < 0) {
        fprintf(stderr, "doom_roku: open /dev/fb1 falhou: %s\n", strerror(errno));
        return;
    }
    struct fb_var_screeninfo vi;
    struct fb_fix_screeninfo fi;
    if (ioctl(fd, FBIOGET_VSCREENINFO, &vi) || ioctl(fd, FBIOGET_FSCREENINFO, &fi)) {
        fprintf(stderr, "doom_roku: ioctl fb falhou: %s\n", strerror(errno));
        close(fd);
        return;
    }
    if (vi.bits_per_pixel != 32) {
        fprintf(stderr, "doom_roku: fb1 bpp=%u nao suportado\n", vi.bits_per_pixel);
        close(fd);
        return;
    }
    size_t len = (size_t)fi.line_length * (size_t)vi.yres_virtual;
    uint8_t *m = mmap(NULL, len, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (m == MAP_FAILED) {
        fprintf(stderr, "doom_roku: mmap fb1 falhou: %s\n", strerror(errno));
        close(fd);
        return;
    }
    s_fb_fd = fd;
    s_fb_map = m;
    s_fb_maplen = len;
    s_fb_w = (int)vi.xres;
    s_fb_h = (int)vi.yres;
    s_fb_stride = (int)fi.line_length;
    s_fb_bpp = (int)vi.bits_per_pixel;
    int h = s_fb_h;
    if (h > (int)sizeof(s_fb_rowmap)) h = (int)sizeof(s_fb_rowmap);
    for (int y = 0; y < h; y++) {
        int sy = (y * FB_H) / s_fb_h;
        if (sy < 0) sy = 0;
        if (sy >= FB_H) sy = FB_H - 1;
        s_fb_rowmap[y] = (uint8_t)sy;
    }
    memset(m, 0, len);
    fprintf(stdout, "DOOM_ROKU_FB1 %dx%d virt_y=%u stride=%d bpp=%d yoff=%u\n",
            s_fb_w, s_fb_h, vi.yres_virtual, s_fb_stride, s_fb_bpp, vi.yoffset);
    fflush(stdout);
}

static void fb_clear(void)
{
    if (s_fb_map && s_fb_maplen) {
        memset(s_fb_map, 0, s_fb_maplen);
    }
}

static void mark_exit(const char *name, int sig)
{
    char path[80];
    snprintf(path, sizeof(path), "/tmp/%s_%d", name, sig);
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0666);
    if (fd >= 0) { ssize_t n = write(fd, "1\n", 2); (void)n; close(fd); }
}

static void on_term_signal(int sig)
{
    display_stop();
    static const char msg[] = "DOOM_ROKU_SIGNAL_EXIT\n";
    ssize_t n = write(1, msg, sizeof(msg) - 1); (void)n;
    fb_clear();
    mark_exit("doom_sig", sig);
    _exit(0);
}

static void fb_draw(const uint8_t *fb, const uint8_t *pal)
{
    if (s_fb_fd < 0 || !s_fb_map) return;
    uint32_t pal32[256];
    for (int i = 0; i < 256; i++) {
        pal32[i] = 0xFF000000u | ((uint32_t)pal[i*3+0] << 16) |
                   ((uint32_t)pal[i*3+1] << 8) | (uint32_t)pal[i*3+2];
    }
    size_t page_bytes = (size_t)s_fb_h * (size_t)s_fb_stride;
    int pages = 1;
    if (s_fb_maplen >= page_bytes * 2) pages = 2;
    int dh = s_fb_h;
    int dw = s_fb_w;
    if (dw == FB_W * 4) {
        /* 1280x720: converte cada linha-fonte 320 px uma vez (4x) e copia
           para as DUAS paginas do double-buffer (yoffset 0 e yres). */
        uint32_t rowbuf[FB_W * 4];
        int prev_sy = -1;
        for (int y = 0; y < dh; y++) {
            int sy = (int)s_fb_rowmap[y];
            if (sy != prev_sy) {
                const uint8_t *src = fb + sy * FB_W;
                uint32_t *dst = rowbuf;
                for (int x = 0; x < FB_W; x++) {
                    uint32_t c = pal32[src[x]];
                    dst[0] = c; dst[1] = c; dst[2] = c; dst[3] = c;
                    dst += 4;
                }
                prev_sy = sy;
            }
            memcpy(s_fb_map + (size_t)y * (size_t)s_fb_stride, rowbuf, (size_t)s_fb_stride);
            if (pages >= 2)
                memcpy(s_fb_map + page_bytes + (size_t)y * (size_t)s_fb_stride, rowbuf, (size_t)s_fb_stride);
        }
    } else {
        uint32_t rowbuf[1280];
        for (int y = 0; y < dh; y++) {
            const uint8_t *src = fb + (int)s_fb_rowmap[y] * FB_W;
            for (int x = 0; x < dw; x++) {
                int sx = (x * FB_W) / dw;
                if (sx >= FB_W) sx = FB_W - 1;
                rowbuf[x] = pal32[src[sx]];
            }
            memcpy(s_fb_map + (size_t)y * (size_t)s_fb_stride, rowbuf, (size_t)dw * 4u);
            if (pages >= 2)
                memcpy(s_fb_map + page_bytes + (size_t)y * (size_t)s_fb_stride, rowbuf, (size_t)dw * 4u);
        }
    }
}

static void input_spawn(void)
{
    int pfd[2];
    if (pipe(pfd) != 0) { perror("doom_roku: pipe"); return; }
    pid_t pid = fork();
    if (pid < 0) {
        perror("doom_roku: fork");
        close(pfd[0]); close(pfd[1]);
        return;
    }
    if (pid == 0) {
        close(pfd[0]);
        if (pfd[1] != 1) {
            dup2(pfd[1], 1);
            close(pfd[1]);
        }
        prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0);
        const char *paths[] = {
            "/pkg_/bin/roku_input_helper",
            "/pkg/bin/roku_input_helper",
            "/pkg:/bin/roku_input_helper",
            NULL
        };
        for (int i = 0; paths[i]; i++) {
            execl(paths[i], "roku_input_helper", (char *)NULL);
        }
        fprintf(stderr, "doom_roku: exec input helper falhou: %s\n", strerror(errno));
        _exit(127);
    }
    close(pfd[1]);
    set_nonblock(pfd[0]);
    s_in_fd = pfd[0];
    fprintf(stdout, "DOOM_ROKU_INPUT_HELPER pid=%d\n", (int)pid);
    fflush(stdout);
}

static void display_spawn(void)
{
    pid_t pid = fork();
    if (pid < 0) { perror("doom_roku: fork display"); return; }
    if (pid == 0) {
        prctl(PR_SET_PDEATHSIG, SIGTERM, 0, 0, 0);
        setenv("LD_LIBRARY_PATH", "/pkg_/libDfb:/pkg_/lib:/lib:/usr/lib", 1);
        setenv("DFBARGS", "module-dir=/pkg_/libDfb/directfb-1.4-2,system=roku,mode=1280x720,bg-none", 1);
        const char *paths[] = {
            "/pkg_/bin/doom_display_helper",
            "/pkg/bin/doom_display_helper",
            "/pkg:/bin/doom_display_helper",
            NULL
        };
        for (int i = 0; paths[i]; i++) execl(paths[i], "doom_display_helper", (char *)NULL);
        fprintf(stderr, "doom_roku: exec display helper falhou: %s\n", strerror(errno));
        _exit(127);
    }
    s_display_pid = (int)pid;
    fprintf(stdout, "DOOM_ROKU_DISPLAY_HELPER pid=%d\n", (int)pid);
    fflush(stdout);
}

static void display_stop(void)
{
    int pid = s_display_pid;
    if (pid <= 0) return;
    s_display_pid = -1;
    kill(pid, SIGTERM);
    int st;
    for (int i = 0; i < 25; i++) {
        pid_t r = waitpid(pid, &st, WNOHANG);
        if (r == pid || r < 0) break;
        usleep(10000);
    }
}

static void handle_roku_key(int down, int km)
{
    switch (km) {
        case 0x1: handle_button("up", 2, down); break;
        case 0x2: handle_button("down", 4, down); break;
        case 0x4: handle_button("left", 4, down); break;
        case 0x8: handle_button("right", 5, down); break;
        case 0x10: handle_button("ok", 2, down); break;
        case 0x20: handle_button("play", 4, down); break;
        case 0x40: handle_button("rev", 3, down); break;
        case 0x80: handle_button("fwd", 3, down); break;
        case 0x100: handle_button("back", 4, down); break;
        case 0x200: handle_button("info", 4, down); break;
        default:
            snprintf(s_last_key, sizeof(s_last_key), "roku:0x%x", km);
            fprintf(stdout, "DOOM_ROKU_UNKNOWN_KEY km=0x%x down=%d\n", km, down);
            fflush(stdout);
            break;
    }
}

static void input_poll(void)
{
    if ((++s_parent_check & 255u) == 0 && s_orig_ppid > 0) {
        if (getppid() != s_orig_ppid) {
            fprintf(stdout, "DOOM_ROKU_PARENT_GONE -> clear fb\n");
            fflush(stdout);
            mark_exit("doom_parent_gone", s_orig_ppid);
            display_stop();
            fb_clear();
            _exit(0);
        }
    }
    if (s_in_fd < 0) return;
    for (;;) {
        int room = (int)sizeof(s_in_buf) - 1 - s_in_len;
        if (room <= 0) {
            s_in_len = 0;
            room = (int)sizeof(s_in_buf) - 1;
        }
        ssize_t n = read(s_in_fd, s_in_buf + s_in_len, (size_t)room);
        if (n > 0) {
            s_in_len += (int)n;
        } else if (n == 0) {
            close(s_in_fd);
            s_in_fd = -1;
            fprintf(stdout, "DOOM_ROKU_INPUT_EOF events=%u\n", s_input_events);
            fflush(stdout);
            break;
        } else {
            if (errno == EINTR) continue;
            break;
        }
    }
    int start = 0;
    for (int i = 0; i < s_in_len; i++) {
        if (s_in_buf[i] == '\n') {
            s_in_buf[i] = 0;
            char *line = s_in_buf + start;
            int down = 0, km = 0;
            if (sscanf(line, "E %d %i", &down, &km) == 2) {
                s_input_events++;
                handle_roku_key(down, km);
            } else if (line[0] == 'X' || line[0] == '!') {
                fprintf(stdout, "DOOM_ROKU_INPUT_HELPER_MSG=%s\n", line);
                fflush(stdout);
            }
            start = i + 1;
        }
    }
    if (start > 0) {
        int rem = s_in_len - start;
        if (rem > 0) memmove(s_in_buf, s_in_buf + start, (size_t)rem);
        s_in_len = rem;
    }
}

static void net_init(void)
{
    int s = socket(AF_INET, SOCK_STREAM, 0);
    if (s < 0) { perror("doom_roku: socket"); return; }
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    struct sockaddr_in a;
    memset(&a, 0, sizeof(a));
    a.sin_family = AF_INET;
    a.sin_port = htons(ROKU_PORT);
    a.sin_addr.s_addr = htonl(INADDR_ANY);
    if (bind(s, (struct sockaddr *)&a, sizeof(a)) < 0) {
        fprintf(stderr, "doom_roku: bind %d falhou: %s\n", ROKU_PORT, strerror(errno));
        close(s);
        return;
    }
    if (listen(s, 16) < 0) {
        fprintf(stderr, "doom_roku: listen falhou: %s\n", strerror(errno));
        close(s);
        return;
    }
    set_nonblock(s);
    s_listen = s;
    fprintf(stdout, "DOOM_ROKU_HTTP_LISTEN port=%d\n", ROKU_PORT);
    fflush(stdout);
}

/* ------------------------------------------------------------------ */
/* Montagem de BMP / status                                            */
/* ------------------------------------------------------------------ */

static void put16(uint8_t *p, uint16_t v) { p[0] = v & 0xff; p[1] = (v >> 8) & 0xff; }
static void put32(uint8_t *p, uint32_t v)
{
    p[0] = v & 0xff; p[1] = (v >> 8) & 0xff;
    p[2] = (v >> 16) & 0xff; p[3] = (v >> 24) & 0xff;
}

static size_t build_bmp8(uint8_t *out)
{
    memset(out, 0, BMP8_HDR);
    out[0] = 'B'; out[1] = 'M';
    put32(out + 2, BMP8_SIZE);
    put32(out + 10, BMP8_HDR);
    put32(out + 14, 40);
    put32(out + 18, FB_W);
    put32(out + 22, (uint32_t)(-(int32_t)FB_H)); /* top-down */
    put16(out + 26, 1);
    put16(out + 28, 8);
    put32(out + 30, 0);
    put32(out + 34, FB_PIXELS);
    put32(out + 38, 2835);
    put32(out + 42, 2835);
    put32(out + 46, 256);
    put32(out + 50, 256);
    for (int i = 0; i < 256; i++) {
        uint8_t *e = out + 54 + i * 4;
        e[0] = s_pal[i * 3 + 2]; /* B */
        e[1] = s_pal[i * 3 + 1]; /* G */
        e[2] = s_pal[i * 3 + 0]; /* R */
        e[3] = 0;
    }
    memcpy(out + BMP8_HDR, s_fb, FB_PIXELS);
    return BMP8_SIZE;
}

static size_t build_bmp24(uint8_t *out)
{
    memset(out, 0, BMP24_HDR);
    out[0] = 'B'; out[1] = 'M';
    put32(out + 2, BMP24_SIZE);
    put32(out + 10, BMP24_HDR);
    put32(out + 14, 40);
    put32(out + 18, FB_W);
    put32(out + 22, (uint32_t)(-(int32_t)FB_H)); /* top-down */
    put16(out + 26, 1);
    put16(out + 28, 24);
    put32(out + 30, 0);
    put32(out + 34, FB_PIXELS * 3u);
    put32(out + 38, 2835);
    put32(out + 42, 2835);
    put32(out + 46, 0);
    put32(out + 50, 0);
    uint8_t *p = out + BMP24_HDR;
    for (int i = 0; i < FB_PIXELS; i++) {
        int c = s_fb[i];
        const uint8_t *pal = &s_pal[c * 3];
        *p++ = pal[2];
        *p++ = pal[1];
        *p++ = pal[0];
    }
    return BMP24_SIZE;
}

static size_t build_status(char *out, size_t sz)
{
    uint32_t age = (uint32_t)(time(NULL) - s_start_time);
    char exe[256] = "?";
    ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
    if (n > 0) exe[n] = 0;
    const char *ipc = getenv("ROKU_NDK_IPC_ROOT");
    const char *pal = getenv("ROKU_NDK_PAL_ROOT");
    if (!ipc) ipc = "(nil)";
    if (!pal) pal = "(nil)";
    int r = snprintf(out, sz,
        "{\"ok\":true,\"pid\":%d,\"ppid\":%d,\"uid\":%d,\"euid\":%d,"
        "\"exe\":\"%s\",\"wad\":\"%s\",\"ipc_root\":\"%s\",\"pal_root\":\"%s\","
        "\"frames\":%u,\"frame_seq\":%u,\"fps\":%.1f,\"uptime_s\":%u,"
        "\"port\":%d,\"last_key\":\"%s\",\"fb\":\"%dx%d\","
        "\"conn_accepted\":%u,\"http_requests\":%u,\"frames_served\":%u,\"last_req\":\"%s\","
        "\"audio_active\":%d,\"audio_helper_pid\":%d,\"audio_ok\":%d,"
        "\"audio_packets\":%llu,\"audio_bytes\":%llu,\"audio_drops\":%llu,"
        "\"audio_sounds_started\":%llu,\"music_samples\":%llu,\"music_notes\":%llu,\"opl_ready\":%d,\"music_peak\":%u}\n",
        (int)getpid(), (int)getppid(), (int)getuid(), (int)geteuid(),
        exe, s_wad_path, ipc, pal,
        (unsigned)s_frames, (unsigned)s_frame_seq,
        age > 0 ? (double)s_frames / (double)age : 0.0, (unsigned)age,
        ROKU_PORT, s_last_key, FB_W, FB_H,
        (unsigned)s_conn_accepted, (unsigned)s_http_requests,
        (unsigned)s_frame_served, s_last_req,
        roku_audio_active, roku_audio_helper_pid,
        (roku_audio_bytes > 0 && roku_audio_active) ? 1 : 0,
        roku_audio_frames, roku_audio_bytes, roku_audio_drops, roku_audio_started,
        roku_music_frames, roku_music_notes, roku_opl_ready, roku_music_peak);
    return (r > 0) ? (size_t)r : 0;
}

/* ------------------------------------------------------------------ */
/* Mapeamento de botoes -> keycodes Doom                               */
/* ------------------------------------------------------------------ */

static int str_eq_n(const char *a, const char *b, size_t n)
{
    return strncmp(a, b, n) == 0 && b[n] == 0;
}

static int parse_query(const char *q, const char **c, size_t *clen, int *d, int *v)
{
    *c = NULL; *clen = 0; *d = 1; *v = -1;
    while (q && *q) {
        const char *amp = strchr(q, '&');
        size_t len = amp ? (size_t)(amp - q) : strlen(q);
        if (len >= 2 && q[0] == 'c' && q[1] == '=') {
            *c = q + 2; *clen = len - 2;
            const char *sp = memchr(*c, ' ', *clen);
            if (sp) *clen = (size_t)(sp - *c);
            const char *cr = memchr(*c, '\r', *clen);
            if (cr) *clen = (size_t)(cr - *c);
        } else if (len >= 2 && q[0] == 'd' && q[1] == '=') {
            *d = atoi(q + 2) ? 1 : 0;
        } else if (len >= 2 && q[0] == 'v' && q[1] == '=') {
            *v = atoi(q + 2);
        }
        if (!amp) break;
        q = amp + 1;
    }
    return 0;
}

static void emit_dir_key(int which, int pressed, unsigned char key)
{
    int *cur = (which < 0) ? &s_cur_left_key : &s_cur_right_key;
    if (*cur == key) return;
    if (*cur) key_push(0, (unsigned char)*cur);
    if (pressed) key_push(1, key);
    *cur = pressed ? key : 0;
}

static void set_dir_buttons(void)
{
    /* left/right seguram a tecla atual; se o modificador de strafe mudar,
       troca turn <-> strafe mantendo o botao pressionado. */
    if (s_btn_down[BTN_LEFT]) {
        unsigned char want = s_strafe_mod ? KEY_STRAFE_L : KEY_LEFTARROW;
        emit_dir_key(-1, 1, want);
    } else {
        emit_dir_key(-1, 0, 0);
    }
    if (s_btn_down[BTN_RIGHT]) {
        unsigned char want = s_strafe_mod ? KEY_STRAFE_R : KEY_RIGHTARROW;
        emit_dir_key(1, 1, want);
    } else {
        emit_dir_key(1, 0, 0);
    }
}

static void handle_button(const char *name, size_t nlen, int down)
{
    if (nlen > 0 && nlen < sizeof(s_last_key)) {
        memcpy(s_last_key, name, nlen);
        s_last_key[nlen] = 0;
    }
    int btn = -1;
    if (str_eq_n(name, "up", nlen)) btn = BTN_UP;
    else if (str_eq_n(name, "down", nlen)) btn = BTN_DOWN;
    else if (str_eq_n(name, "left", nlen)) btn = BTN_LEFT;
    else if (str_eq_n(name, "right", nlen)) btn = BTN_RIGHT;
    else if (str_eq_n(name, "ok", nlen) || str_eq_n(name, "select", nlen)) btn = BTN_OK;
    else if (str_eq_n(name, "play", nlen) || str_eq_n(name, "use", nlen)) btn = BTN_PLAY;
    else if (str_eq_n(name, "rev", nlen) || str_eq_n(name, "rewind", nlen) || str_eq_n(name, "strafe", nlen)) btn = BTN_REV;
    else if (str_eq_n(name, "fwd", nlen) || str_eq_n(name, "forward", nlen) || str_eq_n(name, "speed", nlen)) btn = BTN_FWD;
    else if (str_eq_n(name, "info", nlen) || str_eq_n(name, "map", nlen)) btn = BTN_INFO;
    else if (str_eq_n(name, "back", nlen) || str_eq_n(name, "escape", nlen)) btn = BTN_BACK;
    else if (str_eq_n(name, "options", nlen)) btn = BTN_OPTIONS;

    if (btn >= 0) {
        if (s_btn_down[btn] == down) return; /* ignora repeticao */
        s_btn_down[btn] = down;
        switch (btn) {
            case BTN_UP: key_push(down, KEY_UPARROW); break;
            case BTN_DOWN: key_push(down, KEY_DOWNARROW); break;
            case BTN_LEFT:
            case BTN_RIGHT: set_dir_buttons(); break;
            case BTN_OK:
                /* OK = atirar no jogo e confirmar em menus (KEY_ENTER) */
                if (down) { key_push(1, KEY_ENTER); key_push(1, KEY_FIRE); }
                else { key_push(0, KEY_FIRE); key_push(0, KEY_ENTER); }
                break;
            case BTN_PLAY: key_push(down, KEY_USE); break;
            case BTN_REV:
                s_strafe_mod = down;
                set_dir_buttons();
                break;
            case BTN_FWD: key_push(down, KEY_RSHIFT); break;
            case BTN_INFO: key_push(down, KEY_TAB); break;
            case BTN_BACK: key_push(down, KEY_ESCAPE); break;
            case BTN_OPTIONS: key_push(down, KEY_BACKSPACE); break;
            default: break;
        }
        return;
    }
    /* nomes crus / aliases */
    if (str_eq_n(name, "fire", nlen)) key_push(down, KEY_FIRE);
    else if (str_eq_n(name, "space", nlen)) key_push(down, KEY_USE);
    else if (str_eq_n(name, "enter", nlen)) key_push(down, KEY_ENTER);
    else if (str_eq_n(name, "tab", nlen)) key_push(down, KEY_TAB);
    else if (str_eq_n(name, "y", nlen)) key_push(down, 'y');
    else if (str_eq_n(name, "n", nlen)) key_push(down, 'n');
    else if (str_eq_n(name, "bs", nlen)) key_push(down, KEY_BACKSPACE);
    else if (nlen == 1 && name[0] >= '1' && name[0] <= '9') key_push(down, (unsigned char)name[0]);
    else if (str_eq_n(name, "leftarrow", nlen)) key_push(down, KEY_LEFTARROW);
    else if (str_eq_n(name, "rightarrow", nlen)) key_push(down, KEY_RIGHTARROW);
}

/* ------------------------------------------------------------------ */
/* Conexoes HTTP                                                        */
/* ------------------------------------------------------------------ */

typedef struct {
    int fd;
    int active;
    time_t t0;
    char req[REQ_MAX];
    int reqlen;
    int parsed;
    uint8_t *resp;
    size_t total;
    size_t sent;
} Conn;

static Conn s_conn[MAX_CONN];

static void conn_close(Conn *c)
{
    if (c->fd >= 0) close(c->fd);
    if (c->resp) free(c->resp);
    memset(c, 0, sizeof(*c));
    c->fd = -1;
}

static void conn_set_response(Conn *c, const char *ctype, uint8_t *body, size_t blen)
{
    char hdr[256];
    int hn = snprintf(hdr, sizeof(hdr),
        "HTTP/1.1 200 OK\r\n"
        "Content-Type: %s\r\n"
        "Content-Length: %u\r\n"
        "Cache-Control: no-store\r\n"
        "Connection: close\r\n\r\n",
        ctype, (unsigned)blen);
    if (hn < 0) { conn_close(c); return; }
    c->resp = (uint8_t *)malloc((size_t)hn + blen);
    if (!c->resp) { conn_close(c); return; }
    memcpy(c->resp, hdr, (size_t)hn);
    memcpy(c->resp + hn, body, blen);
    c->total = (size_t)hn + blen;
    c->sent = 0;
    c->parsed = 1;
}

static void conn_set_raw(Conn *c, uint8_t *body, size_t blen)
{
    c->resp = body;
    c->total = blen;
    c->sent = 0;
    c->parsed = 1;
}

static void parse_request(Conn *c)
{
    /* primeira linha: GET /path HTTP/1.1  ou  FRAME8 / FRAME24 / KEY <nome> <d> */
    char *line = c->req;
    s_http_requests++;
    { const char *e = strpbrk(line, "\r\n"); size_t n = e ? (size_t)(e - line) : strlen(line); if (n >= sizeof(s_last_req)) n = sizeof(s_last_req) - 1; memcpy(s_last_req, line, n); s_last_req[n] = 0; }
    if (strncmp(line, "FRAME24", 7) == 0) {
        uint8_t *b = (uint8_t *)malloc(BMP24_SIZE);
        if (!b) { conn_close(c); return; }
        size_t n = build_bmp24(b);
        s_frame_served++;
        conn_set_raw(c, b, n);
        return;
    }
    if (strncmp(line, "FRAME8", 6) == 0 || strncmp(line, "FRAME", 5) == 0) {
        uint8_t *b = (uint8_t *)malloc(BMP8_SIZE);
        if (!b) { conn_close(c); return; }
        size_t n = build_bmp8(b);
        s_frame_served++;
        conn_set_raw(c, b, n);
        return;
    }
    if (strncmp(line, "KEY ", 4) == 0) {
        char *nm = line + 4;
        char *spc = strchr(nm, ' ');
        int down = 1;
        if (spc) {
            *spc = 0;
            down = atoi(spc + 1) ? 1 : 0;
        }
        if (*nm) handle_button(nm, strlen(nm), down);
        const char *ok = "OK\n";
        uint8_t *b = (uint8_t *)malloc(3);
        if (!b) { conn_close(c); return; }
        memcpy(b, ok, 3);
        conn_set_raw(c, b, 3);
        return;
    }
    char *sp = strchr(line, ' ');
    if (!sp) { conn_close(c); return; }
    char *path = sp + 1;
    char *sp2 = strchr(path, ' ');
    if (sp2) *sp2 = 0;
    char *cr = strpbrk(path, "\r\n");
    if (cr) *cr = 0;

    if (strncmp(path, "/status", 7) == 0) {
        char st[1024];
        size_t n = build_status(st, sizeof(st));
        uint8_t *b = (uint8_t *)malloc(n);
        if (!b) { conn_close(c); return; }
        memcpy(b, st, n);
        conn_set_response(c, "application/json", b, n);
        free(b);
        return;
    }
    if (strncmp(path, "/quit", 5) == 0) {
        const char *ok = "bye\n";
        uint8_t *b = (uint8_t *)malloc(4);
        if (!b) { conn_close(c); return; }
        memcpy(b, ok, 4);
        s_quit = 1;
        conn_set_response(c, "text/plain", b, 4);
        free(b);
        return;
    }
    if (strncmp(path, "/key?", 5) == 0) {
        const char *name = NULL; size_t nlen = 0; int down = 1, v = -1;
        parse_query(path + 5, &name, &nlen, &down, &v);
        if (name && nlen) handle_button(name, nlen, down);
        const char *ok = "OK\n";
        uint8_t *b = (uint8_t *)malloc(3);
        if (!b) { conn_close(c); return; }
        memcpy(b, ok, 3);
        conn_set_response(c, "text/plain", b, 3);
        free(b);
        return;
    }
    if (strncmp(path, "/raw?", 5) == 0) {
        const char *name = NULL; size_t nlen = 0; int down = 1, v = -1;
        parse_query(path + 5, &name, &nlen, &down, &v);
        if (v >= 0) {
            snprintf(s_last_key, sizeof(s_last_key), "raw:%d", v);
            key_push(down, (unsigned char)v);
        }
        const char *ok = "OK\n";
        uint8_t *b = (uint8_t *)malloc(3);
        if (!b) { conn_close(c); return; }
        memcpy(b, ok, 3);
        conn_set_response(c, "text/plain", b, 3);
        free(b);
        return;
    }
    if (strncmp(path, "/frame24", 8) == 0) {
        uint8_t *b = (uint8_t *)malloc(BMP24_SIZE);
        if (!b) { conn_close(c); return; }
        size_t n = build_bmp24(b);
        s_frame_served++;
        conn_set_response(c, "image/bmp", b, n);
        free(b);
        return;
    }
    if (strncmp(path, "/frame", 6) == 0) {
        uint8_t *b = (uint8_t *)malloc(BMP8_SIZE);
        if (!b) { conn_close(c); return; }
        size_t n = build_bmp8(b);
        s_frame_served++;
        conn_set_response(c, "image/bmp", b, n);
        free(b);
        return;
    }
    if (strncmp(path, "/", 1) == 0) {
        const char *ok = "DOOM_ROKU_OK\n";
        size_t n = strlen(ok);
        uint8_t *b = (uint8_t *)malloc(n);
        if (!b) { conn_close(c); return; }
        memcpy(b, ok, n);
        conn_set_response(c, "text/plain", b, n);
        free(b);
        return;
    }
    conn_close(c);
}

static void net_poll(void)
{
    input_poll();
    if (s_listen >= 0) {
        for (int i = 0; i < 4; i++) {
            struct sockaddr_in ca; socklen_t cl = sizeof(ca);
            int fd = accept(s_listen, (struct sockaddr *)&ca, &cl);
            if (fd < 0) {
                if (errno == EINTR) continue;
                break;
            }
            int slot = -1;
            for (int k = 0; k < MAX_CONN; k++) {
                if (!s_conn[k].active) { slot = k; break; }
            }
            if (slot < 0) { close(fd); continue; }
            set_nonblock(fd);
            s_conn_accepted++;
            memset(&s_conn[slot], 0, sizeof(Conn));
            s_conn[slot].fd = fd;
            s_conn[slot].active = 1;
            s_conn[slot].t0 = time(NULL);
        }
    }
    time_t now = time(NULL);
    for (int i = 0; i < MAX_CONN; i++) {
        Conn *c = &s_conn[i];
        if (!c->active) continue;
        if (now - c->t0 > 5) { conn_close(c); continue; }
        if (!c->parsed) {
            for (int tries = 0; tries < 4 && !c->parsed; tries++) {
                int room = REQ_MAX - 1 - c->reqlen;
                if (room <= 0) { conn_close(c); break; }
                ssize_t n = recv(c->fd, c->req + c->reqlen, (size_t)room, 0);
                if (n > 0) {
                    c->reqlen += (int)n;
                    c->req[c->reqlen] = 0;
                    if (strstr(c->req, "\r\n\r\n") || strstr(c->req, "\n\n")) {
                        parse_request(c);
                    }
                } else if (n == 0) {
                    conn_close(c); break;
                } else {
                    if (errno == EAGAIN || errno == EWOULDBLOCK) break;
                    if (errno == EINTR) continue;
                    conn_close(c); break;
                }
            }
        }
        if (c->active && c->parsed && c->resp) {
            for (int tries = 0; tries < 8 && c->sent < c->total; tries++) {
                ssize_t n = send(c->fd, c->resp + c->sent, c->total - c->sent, MSG_NOSIGNAL);
                if (n > 0) {
                    c->sent += (size_t)n;
                } else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
                    break;
                } else if (n < 0 && errno == EINTR) {
                    continue;
                } else {
                    conn_close(c);
                    break;
                }
            }
            if (c->active && c->sent >= c->total) conn_close(c);
        }
    }
}

/* ------------------------------------------------------------------ */
/* API doomgeneric                                                     */
/* ------------------------------------------------------------------ */

void DG_Init(void)
{
    s_start_time = time(NULL);
    memset(s_fb, 0, sizeof(s_fb));
    for (int i = 0; i < 256; i++) {
        s_pal[i * 3 + 0] = s_pal[i * 3 + 1] = s_pal[i * 3 + 2] = 0;
    }
    signal(SIGPIPE, SIG_IGN);
    signal(SIGTERM, on_term_signal);
    signal(SIGINT, on_term_signal);
    signal(SIGHUP, on_term_signal);
    signal(SIGQUIT, on_term_signal);
    s_orig_ppid = getppid();
    net_init();
    fb_init();
    input_spawn();
    display_spawn();
    fprintf(stdout, "DOOM_ROKU_DG_INIT ppid=%d\n", s_orig_ppid);
    fflush(stdout);
}

void DG_DrawFrame(void)
{
    /* DG_ScreenBuffer e' 320x200 indexado (CMAP256) */
    memcpy(s_fb, DG_ScreenBuffer, FB_PIXELS);
    for (int i = 0; i < 256; i++) {
        s_pal[i * 3 + 0] = colors[i].r;
        s_pal[i * 3 + 1] = colors[i].g;
        s_pal[i * 3 + 2] = colors[i].b;
    }
    s_frames++;
    s_frame_seq++;
    fb_draw(s_fb, s_pal);
    net_poll();
}

void DG_SleepMs(uint32_t ms)
{
    roku_audio_pump();
    net_poll();
    if (s_quit) {
        fprintf(stdout, "DOOM_ROKU_QUIT frames=%u\n", (unsigned)s_frames);
        fflush(stdout);
        display_stop();
        fb_clear();
        _exit(0);
    }
    if (ms == 0) return;
    if (ms > 50) ms = 50;
    struct timespec ts;
    ts.tv_sec = ms / 1000;
    ts.tv_nsec = (long)(ms % 1000) * 1000000L;
    nanosleep(&ts, NULL);
    net_poll();
}

uint32_t DG_GetTicksMs(void)
{
    roku_audio_pump();
    net_poll();
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return (uint32_t)((tv.tv_sec * 1000L) + (tv.tv_usec / 1000L));
}

int DG_GetKey(int *pressed, unsigned char *doomKey)
{
    if (s_keyq_r == s_keyq_w) return 0;
    *pressed = s_keyq[s_keyq_r].pressed;
    *doomKey = s_keyq[s_keyq_r].key;
    s_keyq_r = (s_keyq_r + 1) % (sizeof(s_keyq) / sizeof(s_keyq[0]));
    return 1;
}

void DG_SetWindowTitle(const char *title)
{
    (void)title;
}

/* ------------------------------------------------------------------ */
/* main: descobre WAD e sobe doomgeneric                               */
/* ------------------------------------------------------------------ */

static int file_ok(const char *p)
{
    struct stat st;
    if (stat(p, &st) != 0) return 0;
    return S_ISREG(st.st_mode) && st.st_size > 1000000;
}

int main(int argc, char **argv)
{
    (void)argc; (void)argv;
    signal(SIGPIPE, SIG_IGN);
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);

    const char *cands[] = {
        "/pkg_/doom1.wad",
        "/pkg_/assets/doom1.wad",
        "/pkg/doom1.wad",
        "/pkg/assets/doom1.wad",
        "/pkg:/doom1.wad",
        "/tmp/doom1.wad",
        "./doom1.wad",
        "/pkg_/bin/../doom1.wad",
        NULL
    };
    const char *wad = NULL;
    for (int i = 0; cands[i]; i++) {
        if (file_ok(cands[i])) { wad = cands[i]; break; }
    }
    const char *envwad = getenv("DOOM_WAD");
    if (envwad && file_ok(envwad)) wad = envwad;
    if (!wad) {
        fprintf(stdout, "DOOM_ROKU_WAD_NOT_FOUND cwd=?\n");
        for (int i = 0; cands[i]; i++) {
            struct stat st;
            int r = stat(cands[i], &st);
            fprintf(stdout, "  candidate %s: rc=%d size=%ld errno=%d\n",
                    cands[i], r, (r == 0) ? (long)st.st_size : -1L, errno);
        }
        fflush(stdout);
        /* mesmo sem WAD, sobe servidor para /status reportar o erro */
        net_init();
        while (!s_quit) { net_poll(); usleep(10000); }
        return 1;
    }
    char wad_abs[1024];
    if (realpath(wad, wad_abs)) wad = wad_abs;
    snprintf(s_wad_path, sizeof(s_wad_path), "%s", wad);
    fprintf(stdout, "DOOM_ROKU_WAD=%s pid=%d uid=%d\n", wad, (int)getpid(), (int)getuid());
    fflush(stdout);

    /* tenta usar /tmp para config/save (opcional) */
    if (chdir("/tmp") != 0) {
        /* segue no cwd atual */
    }

    static char *nargv[16];
    int nargc = 0;
    nargv[nargc++] = "doom_ndk";
    nargv[nargc++] = "-iwad";
    nargv[nargc++] = (char *)wad;
    nargv[nargc++] = "-config";
    nargv[nargc++] = "/tmp/doomrc";
    nargv[nargc++] = "-extraconfig";
    nargv[nargc++] = "/tmp/doomextra";
    nargv[nargc] = NULL;

    doomgeneric_Create(nargc, nargv);
    while (1) {
        doomgeneric_Tick();
    }
    return 0;
}
