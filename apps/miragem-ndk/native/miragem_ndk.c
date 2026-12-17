/*
 * miragem_ndk.c - app nativo Miragem (Roku NDK, ARMv7 musl estatico).
 *
 * Segue o padrao provado do doom-ndk:
 *  - desenha 1280x720 ARGB no /dev/fb1 (double buffer, escreve as duas paginas);
 *  - sobe bin/miragem_display_helper (DirectFB 1.4 system=roku, copia do
 *    doom_display_helper) para aparecer na camada do compositor da TV;
 *  - sobe bin/roku_input_helper (libRokuNDK RokuInputContext_*) e le eventos
 *    "E <down> <keymask>" por pipe;
 *  - Cima/Baixo (ou Esq/Dir) navega, OK confirma, Back sai; Home e do sistema;
 *  - no exit mata os helpers, limpa /dev/fb1 e fecha o DirectFB.
 *
 * Nao toca DRM, assinatura, nvram ou firmware. Teste local/pessoal.
 *
 * Build: native/build_native.sh (ou ../apps/doom-ndk/build_native.sh como
 * referencia). Package: ../package.py (gera dist/miragem-ndk.zip).
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/fb.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define UI_W 1280
#define UI_H 720
#define FB_DEV "/dev/fb1"
#define MAX_TILES 2

/* ------------------------------------------------------------------ */
/* Cores ARGB (layout igual ao doom_ndk: 0xFFRRGGBB no uint32_t)       */
/* ------------------------------------------------------------------ */
#define C_BG_TOP    0xFF121528u
#define C_BG_BOT    0xFF070912u
#define C_CARD      0xFF191E38u
#define C_CARD_EDGE 0xFF2B3260u
#define C_SEL_BG    0xFF2A3168u
#define C_ACCENT    0xFFB79CFFu
#define C_ACCENT2   0xFF7DE2C3u
#define C_TEXT      0xFFF5F2FFu
#define C_TEXT_DIM  0xFFB8BEDFu
#define C_MUTED     0xFF7B82A8u
#define C_DARKTEXT  0xFF0B0E1Au

static uint32_t g_canvas[UI_W * UI_H];
static int g_fb_fd = -1;
static uint8_t *g_fb_map = NULL;
static size_t g_fb_maplen = 0;
static int g_fb_w = 0, g_fb_h = 0, g_fb_stride = 0, g_fb_bpp = 0;
static int g_fb_pages = 1;

static pid_t g_input_pid = -1;
static pid_t g_display_pid = -1;
static int g_input_fd = -1;
static char g_in_buf[512];
static int g_in_len = 0;
static pid_t g_orig_ppid = -1;
static volatile sig_atomic_t g_stop = 0;
static unsigned g_events = 0;
static unsigned g_last_key = 0;

/* estado da UI */
static int g_sel = 0;
static int g_ok_count = 0;
static char g_toast[160] = "CIMA/BAIXO NAVEGA - OK CONFIRMA - BACK ENCERRA";

/* ------------------------------------------------------------------ */
/* Fonte 5x7 embutida (colunas, bit0 = linha de cima)                  */
/* ------------------------------------------------------------------ */
static const uint8_t FONT5X7[64][5] = {
    [' ' - 32] = {0x00, 0x00, 0x00, 0x00, 0x00},
    ['!' - 32] = {0x00, 0x00, 0x5F, 0x00, 0x00},
    ['"' - 32] = {0x00, 0x07, 0x00, 0x07, 0x00},
    ['#' - 32] = {0x14, 0x7F, 0x14, 0x7F, 0x14},
    ['$' - 32] = {0x24, 0x2A, 0x7F, 0x2A, 0x12},
    ['%' - 32] = {0x23, 0x13, 0x08, 0x64, 0x62},
    ['&' - 32] = {0x36, 0x49, 0x55, 0x22, 0x50},
    ['\'' - 32] = {0x00, 0x05, 0x03, 0x00, 0x00},
    ['(' - 32] = {0x00, 0x1C, 0x22, 0x41, 0x00},
    [')' - 32] = {0x00, 0x41, 0x22, 0x1C, 0x00},
    ['*' - 32] = {0x14, 0x08, 0x3E, 0x08, 0x14},
    ['+' - 32] = {0x08, 0x08, 0x3E, 0x08, 0x08},
    [',' - 32] = {0x00, 0x50, 0x30, 0x00, 0x00},
    ['-' - 32] = {0x08, 0x08, 0x08, 0x08, 0x08},
    ['.' - 32] = {0x00, 0x60, 0x60, 0x00, 0x00},
    ['/' - 32] = {0x20, 0x10, 0x08, 0x04, 0x02},
    ['0' - 32] = {0x3E, 0x51, 0x49, 0x45, 0x3E},
    ['1' - 32] = {0x00, 0x42, 0x7F, 0x40, 0x00},
    ['2' - 32] = {0x42, 0x61, 0x51, 0x49, 0x46},
    ['3' - 32] = {0x21, 0x41, 0x45, 0x4B, 0x31},
    ['4' - 32] = {0x18, 0x14, 0x12, 0x7F, 0x10},
    ['5' - 32] = {0x27, 0x45, 0x45, 0x45, 0x39},
    ['6' - 32] = {0x3C, 0x4A, 0x49, 0x49, 0x30},
    ['7' - 32] = {0x01, 0x71, 0x09, 0x05, 0x03},
    ['8' - 32] = {0x36, 0x49, 0x49, 0x49, 0x36},
    ['9' - 32] = {0x06, 0x49, 0x49, 0x29, 0x1E},
    [':' - 32] = {0x00, 0x24, 0x24, 0x00, 0x00},
    [';' - 32] = {0x00, 0x50, 0x36, 0x00, 0x00},
    ['<' - 32] = {0x08, 0x14, 0x22, 0x41, 0x00},
    ['=' - 32] = {0x14, 0x14, 0x14, 0x14, 0x14},
    ['>' - 32] = {0x41, 0x22, 0x14, 0x08, 0x00},
    ['?' - 32] = {0x02, 0x01, 0x51, 0x09, 0x06},
    ['@' - 32] = {0x32, 0x49, 0x79, 0x41, 0x3E},
    ['A' - 32] = {0x7C, 0x12, 0x11, 0x12, 0x7C},
    ['B' - 32] = {0x7F, 0x49, 0x49, 0x49, 0x36},
    ['C' - 32] = {0x3E, 0x41, 0x41, 0x41, 0x22},
    ['D' - 32] = {0x7F, 0x41, 0x41, 0x22, 0x1C},
    ['E' - 32] = {0x7F, 0x49, 0x49, 0x49, 0x41},
    ['F' - 32] = {0x7F, 0x09, 0x09, 0x09, 0x01},
    ['G' - 32] = {0x3E, 0x41, 0x49, 0x49, 0x7A},
    ['H' - 32] = {0x7F, 0x08, 0x08, 0x08, 0x7F},
    ['I' - 32] = {0x00, 0x41, 0x7F, 0x41, 0x00},
    ['J' - 32] = {0x20, 0x40, 0x41, 0x3F, 0x01},
    ['K' - 32] = {0x7F, 0x08, 0x14, 0x22, 0x41},
    ['L' - 32] = {0x7F, 0x40, 0x40, 0x40, 0x40},
    ['M' - 32] = {0x7F, 0x02, 0x0C, 0x02, 0x7F},
    ['N' - 32] = {0x7F, 0x04, 0x08, 0x10, 0x7F},
    ['O' - 32] = {0x3E, 0x41, 0x41, 0x41, 0x3E},
    ['P' - 32] = {0x7F, 0x09, 0x09, 0x09, 0x06},
    ['Q' - 32] = {0x3E, 0x41, 0x51, 0x21, 0x5E},
    ['R' - 32] = {0x7F, 0x09, 0x19, 0x29, 0x46},
    ['S' - 32] = {0x46, 0x49, 0x49, 0x49, 0x31},
    ['T' - 32] = {0x01, 0x01, 0x7F, 0x01, 0x01},
    ['U' - 32] = {0x3F, 0x40, 0x40, 0x40, 0x3F},
    ['V' - 32] = {0x1F, 0x20, 0x40, 0x20, 0x1F},
    ['W' - 32] = {0x3F, 0x40, 0x38, 0x40, 0x3F},
    ['X' - 32] = {0x63, 0x14, 0x08, 0x14, 0x63},
    ['Y' - 32] = {0x07, 0x08, 0x70, 0x08, 0x07},
    ['Z' - 32] = {0x61, 0x51, 0x49, 0x45, 0x43},
    ['[' - 32] = {0x00, 0x7F, 0x41, 0x41, 0x00},
    ['\\' - 32] = {0x02, 0x04, 0x08, 0x10, 0x20},
    [']' - 32] = {0x00, 0x41, 0x41, 0x7F, 0x00},
    ['^' - 32] = {0x04, 0x02, 0x01, 0x02, 0x04},
    ['_' - 32] = {0x40, 0x40, 0x40, 0x40, 0x40},
};

static uint32_t lerp_color(uint32_t a, uint32_t b, int t, int max)
{
    if (max <= 0) return a;
    int ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
    int br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
    int r = ar + ((br - ar) * t) / max;
    int g = ag + ((bg - ag) * t) / max;
    int bl = ab + ((bb - ab) * t) / max;
    return 0xFF000000u | ((uint32_t)r << 16) | ((uint32_t)g << 8) | (uint32_t)bl;
}

static void fill_rect(int x, int y, int w, int h, uint32_t color)
{
    int x0 = x < 0 ? 0 : x;
    int y0 = y < 0 ? 0 : y;
    int x1 = x + w > UI_W ? UI_W : x + w;
    int y1 = y + h > UI_H ? UI_H : y + h;
    if (x1 <= x0 || y1 <= y0) return;
    for (int yy = y0; yy < y1; yy++) {
        uint32_t *row = &g_canvas[yy * UI_W];
        for (int xx = x0; xx < x1; xx++) row[xx] = color;
    }
}

static void fill_vgradient(uint32_t top, uint32_t bot)
{
    for (int y = 0; y < UI_H; y++) {
        uint32_t c = lerp_color(top, bot, y, UI_H - 1);
        uint32_t *row = &g_canvas[y * UI_W];
        for (int x = 0; x < UI_W; x++) row[x] = c;
    }
}

static void draw_text(int x, int y, int scale, uint32_t color, const char *s)
{
    if (!s || scale <= 0) return;
    int cx = x;
    for (; *s; s++) {
        unsigned char ch = (unsigned char)*s;
        if (ch >= 'a' && ch <= 'z') ch = (unsigned char)(ch - 'a' + 'A');
        if (ch < 32 || ch > 95) ch = '?';
        const uint8_t *g = FONT5X7[ch - 32];
        for (int col = 0; col < 5; col++) {
            uint8_t bits = g[col];
            for (int row = 0; row < 7; row++) {
                if (bits & (1u << row)) {
                    fill_rect(cx + col * scale, y + row * scale, scale, scale, color);
                }
            }
        }
        cx += 6 * scale;
    }
}

/* ------------------------------------------------------------------ */
/* Framebuffer                                                         */
/* ------------------------------------------------------------------ */
static int fb_init(void)
{
    int fd = open(FB_DEV, O_RDWR);
    if (fd < 0) {
        fprintf(stderr, "MIRAGEM_NDK_ERR open %s: %s\n", FB_DEV, strerror(errno));
        return -1;
    }
    struct fb_var_screeninfo vi;
    struct fb_fix_screeninfo fi;
    if (ioctl(fd, FBIOGET_VSCREENINFO, &vi) || ioctl(fd, FBIOGET_FSCREENINFO, &fi)) {
        fprintf(stderr, "MIRAGEM_NDK_ERR fb ioctl: %s\n", strerror(errno));
        close(fd);
        return -1;
    }
    if (vi.bits_per_pixel != 32) {
        fprintf(stderr, "MIRAGEM_NDK_ERR fb bpp=%u (esperado 32)\n", vi.bits_per_pixel);
        close(fd);
        return -1;
    }
    size_t len = (size_t)fi.line_length * (size_t)vi.yres_virtual;
    uint8_t *m = mmap(NULL, len, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (m == MAP_FAILED) {
        fprintf(stderr, "MIRAGEM_NDK_ERR mmap fb1: %s\n", strerror(errno));
        close(fd);
        return -1;
    }
    g_fb_fd = fd;
    g_fb_map = m;
    g_fb_maplen = len;
    g_fb_w = (int)vi.xres;
    g_fb_h = (int)vi.yres;
    g_fb_stride = (int)fi.line_length;
    g_fb_bpp = (int)vi.bits_per_pixel;
    size_t page = (size_t)g_fb_stride * (size_t)g_fb_h;
    g_fb_pages = (g_fb_maplen >= page * 2) ? 2 : 1;
    memset(g_fb_map, 0, g_fb_maplen);
    printf("MIRAGEM_NDK_FB_OK %dx%d virt_y=%u stride=%d bpp=%d pages=%d\n",
           g_fb_w, g_fb_h, vi.yres_virtual, g_fb_stride, g_fb_bpp, g_fb_pages);
    fflush(stdout);
    return 0;
}

static void fb_present(void)
{
    if (!g_fb_map || g_fb_w <= 0 || g_fb_h <= 0) return;
    size_t page = (size_t)g_fb_stride * (size_t)g_fb_h;
    if (g_fb_w == UI_W && g_fb_h == UI_H && g_fb_stride == UI_W * 4) {
        memcpy(g_fb_map, g_canvas, (size_t)UI_W * UI_H * 4);
        if (g_fb_pages >= 2)
            memcpy(g_fb_map + page, g_canvas, (size_t)UI_W * UI_H * 4);
        return;
    }
    /* fallback: nearest-neighbor para resolucoes diferentes de 1280x720 */
    for (int y = 0; y < g_fb_h; y++) {
        int sy = (y * UI_H) / g_fb_h;
        if (sy >= UI_H) sy = UI_H - 1;
        const uint32_t *src = &g_canvas[sy * UI_W];
        uint32_t *dst = (uint32_t *)(g_fb_map + (size_t)y * (size_t)g_fb_stride);
        for (int x = 0; x < g_fb_w; x++) {
            int sx = (x * UI_W) / g_fb_w;
            if (sx >= UI_W) sx = UI_W - 1;
            dst[x] = src[sx];
        }
        if (g_fb_pages >= 2) {
            uint32_t *dst2 = (uint32_t *)(g_fb_map + page + (size_t)y * (size_t)g_fb_stride);
            memcpy(dst2, dst, (size_t)g_fb_w * 4);
        }
    }
}

static void fb_clear(void)
{
    if (g_fb_map && g_fb_maplen) memset(g_fb_map, 0, g_fb_maplen);
}

/* ------------------------------------------------------------------ */
/* Helpers (display DirectFB + input libRokuNDK)                       */
/* ------------------------------------------------------------------ */
static void spawn_input_helper(void)
{
    int pfd[2];
    if (pipe(pfd) != 0) {
        perror("MIRAGEM_NDK pipe input");
        return;
    }
    pid_t pid = fork();
    if (pid < 0) {
        perror("MIRAGEM_NDK fork input");
        close(pfd[0]);
        close(pfd[1]);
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
        for (int i = 0; paths[i]; i++) execl(paths[i], "roku_input_helper", (char *)NULL);
        fprintf(stderr, "MIRAGEM_NDK_ERR exec input helper: %s\n", strerror(errno));
        _exit(127);
    }
    close(pfd[1]);
    int fl = fcntl(pfd[0], F_GETFL, 0);
    if (fl >= 0) fcntl(pfd[0], F_SETFL, fl | O_NONBLOCK);
    g_input_fd = pfd[0];
    g_input_pid = pid;
    printf("MIRAGEM_NDK_INPUT_HELPER pid=%d\n", (int)pid);
    fflush(stdout);
}

static void spawn_display_helper(void)
{
    pid_t pid = fork();
    if (pid < 0) {
        perror("MIRAGEM_NDK fork display");
        return;
    }
    if (pid == 0) {
        prctl(PR_SET_PDEATHSIG, SIGTERM, 0, 0, 0);
        setenv("LD_LIBRARY_PATH", "/pkg_/libDfb:/pkg_/lib:/lib:/usr/lib", 1);
        setenv("DFBARGS",
               "module-dir=/pkg_/libDfb/directfb-1.4-2,system=roku,mode=1280x720,bg-none", 1);
        const char *paths[] = {
            "/pkg_/bin/miragem_display_helper",
            "/pkg_/bin/doom_display_helper",
            "/pkg/bin/miragem_display_helper",
            "/pkg:/bin/miragem_display_helper",
            NULL
        };
        for (int i = 0; paths[i]; i++)
            execl(paths[i], "miragem_display_helper", (char *)NULL);
        fprintf(stderr, "MIRAGEM_NDK_ERR exec display helper: %s\n", strerror(errno));
        _exit(127);
    }
    g_display_pid = pid;
    printf("MIRAGEM_NDK_DISPLAY_HELPER pid=%d\n", (int)pid);
    fflush(stdout);
}

static void stop_pid(pid_t *pid, int sig)
{
    if (!pid || *pid <= 0) return;
    pid_t p = *pid;
    *pid = -1;
    kill(p, sig);
    int st;
    for (int i = 0; i < 30; i++) {
        pid_t r = waitpid(p, &st, WNOHANG);
        if (r == p || r < 0) return;
        usleep(10000);
    }
    kill(p, SIGKILL);
    waitpid(p, &st, 0);
}

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */
static const char *MENU_TITLE[MAX_TILES] = {
    "MIRAGEM NDK",
    "LOJA / GERENCIADOR",
};
static const char *MENU_SUB[MAX_TILES] = {
    "APP NATIVO ARMv7 VIA RONDK",
    "PORTAL :8090 - TOOLS/APPS.SH",
};
static const char *DETAIL_HEAD[MAX_TILES] = {
    "MIRAGEM NDK - APP ATIVO",
    "LOJA DE APPS MIRAGEM",
};
static const char *DETAIL_BODY[MAX_TILES][6] = {
    {
        "PROCESSO NATIVO VIA RONDK",
        "RENDER DIRETO NO FB1 1280X720",
        "CAMADA DIRECTFB 1.4 SYSTEM=ROKU",
        "ENTRADA REMOTA VIA LIBROKUNDK",
        "CIMA/BAIXO NAVEGA - OK CONFIRMA",
        "BACK ENCERRA - HOME VOLTA A HOME",
    },
    {
        "ABRA O GERENCIADOR NA TV :8090",
        "OU USE TOOLS/APPS.SH NO PC",
        "SE O APP NAO APARECER, SELECIONE",
        "OUTRO SLOT/ALVO NO GERENCIADOR",
        "REPOSITORIOS DA LOJA: INDEX.JSON",
        "REINSTALE SEM REBOOT/FLASH",
    },
};

static void render_ui(void)
{
    fill_vgradient(C_BG_TOP, C_BG_BOT);

    /* cabecalho */
    fill_rect(72, 56, 10, 116, C_ACCENT);
    draw_text(104, 52, 5, C_TEXT, "MIRAGEM");
    draw_text(108, 142, 2, C_TEXT_DIM, "APPS NATIVOS E LOJA DA TV");
    draw_text(924, 64, 2, C_ACCENT2, "NDK ARMv7");
    draw_text(908, 100, 1, C_MUTED, "DIRECTFB 1.4 - SYSTEM=ROKU");
    draw_text(908, 120, 1, C_MUTED, "MIRAGEM-NDK 1.0.0");

    /* card esquerdo: menu */
    fill_rect(72, 212, 520, 372, C_CARD);
    fill_rect(72, 212, 520, 2, C_CARD_EDGE);
    fill_rect(72, 582, 520, 2, C_CARD_EDGE);
    draw_text(96, 232, 2, C_MUTED, "APPS");

    for (int i = 0; i < MAX_TILES; i++) {
        int y = 274 + i * 100;
        int selected = (i == g_sel);
        if (selected) {
            fill_rect(88, y - 8, 488, 86, C_SEL_BG);
            fill_rect(88, y - 8, 6, 86, C_ACCENT);
        } else {
            fill_rect(88, y - 8, 488, 86, C_CARD);
            fill_rect(88, y + 69, 488, 1, C_CARD_EDGE);
        }
        draw_text(112, y + 4, 3, selected ? C_TEXT : C_TEXT_DIM, MENU_TITLE[i]);
        draw_text(112, y + 42, 1, selected ? C_ACCENT2 : C_MUTED, MENU_SUB[i]);
    }

    /* card direito: detalhes */
    fill_rect(620, 212, 588, 372, C_CARD);
    fill_rect(620, 212, 588, 2, C_CARD_EDGE);
    fill_rect(620, 582, 588, 2, C_CARD_EDGE);
    fill_rect(620, 212, 8, 372, C_ACCENT2);
    draw_text(656, 232, 2, C_MUTED, "DETALHES");
    draw_text(656, 270, 3, C_TEXT, DETAIL_HEAD[g_sel]);
    fill_rect(656, 308, 520, 2, C_CARD_EDGE);
    for (int i = 0; i < 6; i++) {
        uint32_t col = (i == 0) ? C_ACCENT2 : C_TEXT_DIM;
        draw_text(656, 330 + i * 38, 2, col, DETAIL_BODY[g_sel][i]);
    }

    /* barra de status */
    fill_rect(72, 604, 1136, 76, 0xFF14182Fu);
    fill_rect(72, 604, 1136, 2, C_CARD_EDGE);
    char line[240];
    snprintf(line, sizeof(line),
             "PID %d | UID %d | FB %dx%d | PAGINAS %d | EVENTOS %u | OK %d",
             (int)getpid(), (int)getuid(), g_fb_w, g_fb_h, g_fb_pages, g_events,
             g_ok_count);
    draw_text(96, 618, 2, C_TEXT, line);
    draw_text(96, 650, 1, C_ACCENT2, g_toast);
    draw_text(72, 690, 1, C_MUTED,
              "MIRAGEM NDK - ROOT+SUPERROOT PARA RONDK - SEM DRM/ASSINATURA - USO LOCAL");

    fb_present();
}

static void set_toast(const char *s)
{
    snprintf(g_toast, sizeof(g_toast), "%s", s ? s : "");
}

/* ------------------------------------------------------------------ */
/* Entrada                                                             */
/* ------------------------------------------------------------------ */
static void handle_key(unsigned km, int down)
{
    if (!down) return;
    g_last_key = km;
    switch (km) {
        case 0x1: /* up */
        case 0x4: /* left */
            g_sel = (g_sel + MAX_TILES - 1) % MAX_TILES;
            set_toast("CIMA/BAIXO NAVEGA - OK CONFIRMA - BACK ENCERRA");
            render_ui();
            break;
        case 0x2: /* down */
        case 0x8: /* right */
            g_sel = (g_sel + 1) % MAX_TILES;
            set_toast("CIMA/BAIXO NAVEGA - OK CONFIRMA - BACK ENCERRA");
            render_ui();
            break;
        case 0x10: /* ok/select */
        case 0x20: /* play */
            g_ok_count++;
            if (g_sel == 0)
                set_toast("OK: MIRAGEM NDK ATIVO - USE A LOJA PARA INSTALAR APPS");
            else
                set_toast("OK: LOJA/GERENCIADOR - ABRA O PORTAL :8090 OU TOOLS/APPS.SH");
            render_ui();
            break;
        case 0x200: /* info */
            g_ok_count++;
            set_toast("INFO: RENDER VIA DIRECTFB ROKU - ENTRADA VIA LIBROKUNDK");
            render_ui();
            break;
        case 0x100: /* back */
            printf("MIRAGEM_NDK_BACK -> exit\n");
            fflush(stdout);
            g_stop = 1;
            break;
        default:
            break;
    }
}

static void poll_input(void)
{
    if (g_input_fd < 0) return;
    for (;;) {
        int room = (int)sizeof(g_in_buf) - 1 - g_in_len;
        if (room <= 0) {
            g_in_len = 0;
            room = (int)sizeof(g_in_buf) - 1;
        }
        ssize_t n = read(g_input_fd, g_in_buf + g_in_len, (size_t)room);
        if (n > 0) {
            g_in_len += (int)n;
        } else if (n == 0) {
            close(g_input_fd);
            g_input_fd = -1;
            printf("MIRAGEM_NDK_INPUT_EOF eventos=%u\n", g_events);
            fflush(stdout);
            break;
        } else {
            if (errno == EINTR) continue;
            break;
        }
    }
    int start = 0;
    for (int i = 0; i < g_in_len; i++) {
        if (g_in_buf[i] == '\n') {
            g_in_buf[i] = 0;
            char *line = g_in_buf + start;
            int down = 0, km = 0;
            if (sscanf(line, "E %d %i", &down, &km) == 2) {
                g_events++;
                handle_key((unsigned)km, down);
            } else if (line[0] == 'X' || line[0] == '!') {
                printf("MIRAGEM_NDK_INPUT_HELPER_MSG=%s\n", line);
                fflush(stdout);
            }
            start = i + 1;
        }
    }
    if (start > 0) {
        int rem = g_in_len - start;
        if (rem > 0) memmove(g_in_buf, g_in_buf + start, (size_t)rem);
        g_in_len = rem;
    }
}

static void on_signal(int sig)
{
    (void)sig;
    g_stop = 1;
}

static void cleanup(void)
{
    stop_pid(&g_display_pid, SIGTERM);
    stop_pid(&g_input_pid, SIGKILL);
    if (g_input_fd >= 0) {
        close(g_input_fd);
        g_input_fd = -1;
    }
    fb_clear();
    if (g_fb_map && g_fb_map != MAP_FAILED) munmap(g_fb_map, g_fb_maplen);
    g_fb_map = NULL;
    if (g_fb_fd >= 0) close(g_fb_fd);
    g_fb_fd = -1;
}

int main(int argc, char **argv)
{
    (void)argc;
    (void)argv;
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);
    g_orig_ppid = getppid();
    prctl(PR_SET_PDEATHSIG, SIGTERM, 0, 0, 0);
    signal(SIGTERM, on_signal);
    signal(SIGINT, on_signal);
    signal(SIGHUP, on_signal);
    signal(SIGQUIT, on_signal);
    signal(SIGPIPE, SIG_IGN);

    printf("MIRAGEM_NDK_START pid=%d ppid=%d uid=%d\n",
           (int)getpid(), (int)g_orig_ppid, (int)getuid());

    if (fb_init() != 0) return 1;
    render_ui();
    spawn_display_helper();
    usleep(120000);
    spawn_input_helper();
    set_toast("CIMA/BAIXO NAVEGA - OK CONFIRMA - BACK ENCERRA");
    render_ui();

    time_t last_redraw = time(NULL);
    while (!g_stop) {
        if (g_orig_ppid > 0 && getppid() != g_orig_ppid) {
            printf("MIRAGEM_NDK_PARENT_GONE\n");
            break;
        }
        poll_input();
        time_t now = time(NULL);
        if (now != last_redraw) {
            last_redraw = now;
            render_ui();
        }
        usleep(40000); /* 25 Hz; display helper atualiza a camada a ~40 fps */
    }

    printf("MIRAGEM_NDK_STOP sel=%d eventos=%u ok=%d last_key=0x%x\n",
           g_sel, g_events, g_ok_count, g_last_key);
    cleanup();
    printf("MIRAGEM_NDK_EXIT_OK\n");
    return 0;
}
