/*
 * fbserve.c - Miragem: transmite o framebuffer da UI (/dev/fb1) por TCP.
 *
 * Roda na TV (ARM), sem dependencias. Le o buffer visivel do fb (respeita o
 * yoffset do double buffer via mmap) e envia apenas os tiles 64x64 que
 * mudaram. E o mesmo principio do scrcpy, sem encoder de video: o PC recebe
 * pedacos crus e monta o frame localmente.
 *
 * Protocolo (little-endian):
 *   cabecalho de sessao (32 B):
 *     char magic[4] = "FBS2"; u32 w, h, stride, bpp, fps, format, tile
 *     format: 1 = BGRX (32 bpp), 2 = RGB565 (16 bpp); tile = 64
 *   cada frame:
 *     u32 payload_len, u32 seq, u32 flags
 *     payload:
 *       u32 ntiles
 *       ntiles x { u16 tx, u16 ty, dados do tile (tw*th*bpp/8, linhas
 *                  compactas; tw/th = min(tile, borda)) }
 *     flags bit0 = 1 -> tiles (atual protocolo); 0 -> frame cru (w*h*bpp/8)
 *     flags bit1 = 1 -> payload LZ4 comprimido (u32 tamanho_original + bloco)
 *
 * Build:
 *   arm-linux-musleabihf-gcc -O2 -static -no-pie -s \
 *     -o tools/fbserve.arm tools/fbserve.c
 *
 * Uso:
 *   fbserve [-d /dev/fb1] [-p 2331] [-f 10] [-b 0.0.0.0] [-n 1] [-q]
 *     -n N   encerra depois de entregar N frames (1 = screenshot)
 */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/fb.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
#include "lz4.h"

#define MAX_W 4096
#define MAX_H 4096
#define MAGIC "FBS2"
#define TILE 64

static volatile sig_atomic_t g_stop = 0;
static unsigned char *g_map = NULL;
static size_t g_maplen = 0;

static void on_signal(int sig) { (void)sig; g_stop = 1; }

static void die(const char *msg) {
    perror(msg);
    exit(1);
}

static int write_all(int fd, const void *buf, size_t n) {
    const unsigned char *p = (const unsigned char *)buf;
    while (n) {
        ssize_t k = send(fd, p, n, MSG_NOSIGNAL);
        if (k < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (k == 0) return -1;
        p += k;
        n -= (size_t)k;
    }
    return 0;
}

static int fb_open_dev(const char *dev, int *w, int *h, int *stride, int *bpp) {
    int fd = open(dev, O_RDWR);
    struct fb_var_screeninfo vi;
    struct fb_fix_screeninfo fi;
    if (fd < 0) return -1;
    if (ioctl(fd, FBIOGET_VSCREENINFO, &vi) || ioctl(fd, FBIOGET_FSCREENINFO, &fi)) {
        close(fd);
        return -1;
    }
    *w = (int)vi.xres;
    *h = (int)vi.yres;
    *stride = (int)fi.line_length;
    *bpp = (int)vi.bits_per_pixel;
    if (*w <= 0 || *h <= 0 || *w > MAX_W || *h > MAX_H || (*bpp != 16 && *bpp != 32) ||
        *stride < *w * (*bpp / 8)) {
        close(fd);
        errno = EINVAL;
        return -1;
    }
    return fd;
}

/* Le apenas a area visivel (yoffset do double buffer do compositor). */
static int read_visible(int fd, unsigned char *buf, int w, int h, int stride, int bpp) {
    struct fb_var_screeninfo vi, vi2;
    int row = w * (bpp / 8);
    int attempt;
    if (!g_map || !g_maplen) {
        errno = ENODEV;
        return -1;
    }
    for (attempt = 0; attempt < 4; attempt++) {
        int y;
        size_t base;
        if (ioctl(fd, FBIOGET_VSCREENINFO, &vi)) return -1;
        base = (size_t)vi.yoffset * (size_t)stride;
        if (base + (size_t)(h - 1) * (size_t)stride + (size_t)row > g_maplen) return -1;
        for (y = 0; y < h; y++) {
            memcpy(buf + (size_t)y * (size_t)row,
                   g_map + base + (size_t)y * (size_t)stride, (size_t)row);
        }
        if (ioctl(fd, FBIOGET_VSCREENINFO, &vi2)) return -1;
        if (vi2.yoffset == vi.yoffset) return 0;
    }
    return 0;
}

/* Retorna ponteiro para a area visivel do fb (sem copiar), se o layout for
 * contiguo (stride == w*bytes_per_pixel). */
static int visible_direct(int fd, int w, int h, int stride, int *row_bytes,
                          const unsigned char **out) {
    struct fb_var_screeninfo vi;
    size_t base;
    if (!g_map || !g_maplen) return -1;
    if (ioctl(fd, FBIOGET_VSCREENINFO, &vi)) return -1;
    *row_bytes = stride;
    base = (size_t)vi.yoffset * (size_t)stride;
    if (base + (size_t)h * (size_t)stride > g_maplen) return -1;
    *out = g_map + base;
    return 0;
}

static int visible_to_rgb565(int fd, unsigned char *dst, int w, int h,
                             int stride, int src_bpp) {
    struct fb_var_screeninfo vi;
    size_t base;
    int y;
    if (!g_map || !g_maplen) return -1;
    if (ioctl(fd, FBIOGET_VSCREENINFO, &vi)) return -1;
    base = (size_t)vi.yoffset * (size_t)stride;
    if (base + (size_t)h * (size_t)stride > g_maplen) return -1;
    for (y = 0; y < h; y++) {
        const unsigned char *s = g_map + base + (size_t)y * (size_t)stride;
        unsigned char *d = dst + (size_t)y * (size_t)w * 2;
        if (src_bpp == 32) {
            const uint32_t *sp = (const uint32_t *)s;
            uint16_t *dp = (uint16_t *)d;
            int x;
            for (x = 0; x < w; x++) {
                uint32_t p = sp[x];
                uint16_t r = (uint16_t)((p >> 19) & 0x1F);
                uint16_t g = (uint16_t)((p >> 10) & 0x3F);
                uint16_t b = (uint16_t)((p >> 3) & 0x1F);
                dp[x] = (uint16_t)((r << 11) | (g << 5) | b);
            }
        } else {
            memcpy(d, s, (size_t)w * 2);
        }
    }
    return 0;
}

static int tile_changed_rows(const unsigned char *cur, int cur_row,
                             const unsigned char *prev, int prev_row,
                             int tx, int ty, int tw, int th, int psize) {
    size_t coff = (size_t)(ty * TILE) * (size_t)cur_row + (size_t)(tx * TILE) * (size_t)psize;
    size_t poff = (size_t)(ty * TILE) * (size_t)prev_row + (size_t)(tx * TILE) * (size_t)psize;
    size_t n = (size_t)tw * (size_t)psize;
    int y;
    for (y = 0; y < th; y++) {
        if (memcmp(cur + coff, prev + poff, n) != 0) return 1;
        coff += (size_t)cur_row;
        poff += (size_t)prev_row;
    }
    return 0;
}

static void copy_tile_rows(const unsigned char *cur, int cur_row,
                           unsigned char *out, int tx, int ty, int tw, int th, int psize) {
    size_t coff = (size_t)(ty * TILE) * (size_t)cur_row + (size_t)(tx * TILE) * (size_t)psize;
    size_t n = (size_t)tw * (size_t)psize;
    int y;
    for (y = 0; y < th; y++) {
        memcpy(out, cur + coff, n);
        out += n;
        coff += (size_t)cur_row;
    }
}

/* Converte BGRX (32 bpp) para RGB565 (16 bpp), opcional (-16). */
static void to_rgb565(const unsigned char *src, unsigned char *dst, size_t npix) {
    const uint32_t *s = (const uint32_t *)src;
    uint16_t *d = (uint16_t *)dst;
    size_t i;
    for (i = 0; i < npix; i++) {
        uint32_t p = s[i];
        uint16_t r = (uint16_t)((p >> 19) & 0x1F);
        uint16_t g = (uint16_t)((p >> 10) & 0x3F);
        uint16_t b = (uint16_t)((p >> 3) & 0x1F);
        d[i] = (uint16_t)((r << 11) | (g << 5) | b);
    }
}

/* Le a area visivel amostrando 1 pixel a cada `factor` (2 = metade em X/Y)
 * direto para o buffer compacto de saida (BGRX ou RGB565). Le apenas as
 * linhas necessarias do fb (memcpy de linha para RAM) para evitar leituras
 * nao-cacheadas pixel a pixel. */
static int read_downsample(int fd, unsigned char *dst, int out_w, int out_h,
                           int src_stride, int src_bpp, int out16, int factor,
                           unsigned char *linebuf) {
    struct fb_var_screeninfo vi;
    size_t base;
    int oy;
    if (!g_map || !g_maplen) return -1;
    if (ioctl(fd, FBIOGET_VSCREENINFO, &vi)) return -1;
    base = (size_t)vi.yoffset * (size_t)src_stride;
    if (base + (size_t)vi.yres * (size_t)src_stride > g_maplen) return -1;
    for (oy = 0; oy < out_h; oy++) {
        int sy = oy * factor;
        const unsigned char *row = g_map + base + (size_t)sy * (size_t)src_stride;
        unsigned char *d = dst + (size_t)oy * (size_t)out_w * (out16 ? 2 : 4);
        if (src_bpp == 32 && out16) {
            uint16_t *dp = (uint16_t *)d;
            int x;
            memcpy(linebuf, row, (size_t)src_stride);
            const uint32_t *sp = (const uint32_t *)linebuf;
            for (x = 0; x < out_w; x++) {
                uint32_t p = sp[x * factor];
                uint16_t r = (uint16_t)((p >> 19) & 0x1F);
                uint16_t g = (uint16_t)((p >> 10) & 0x3F);
                uint16_t b = (uint16_t)((p >> 3) & 0x1F);
                dp[x] = (uint16_t)((r << 11) | (g << 5) | b);
            }
        } else if (src_bpp == 32) {
            uint32_t *dp = (uint32_t *)d;
            int x;
            memcpy(linebuf, row, (size_t)src_stride);
            const uint32_t *sp = (const uint32_t *)linebuf;
            for (x = 0; x < out_w; x++) dp[x] = sp[x * factor];
        } else {
            int x;
            memcpy(linebuf, row, (size_t)src_stride);
            if (out16) {
                uint16_t *dp = (uint16_t *)d;
                const uint16_t *sp = (const uint16_t *)linebuf;
                for (x = 0; x < out_w; x++) dp[x] = sp[x * factor];
            } else {
                uint32_t *dp = (uint32_t *)d;
                const uint16_t *sp = (const uint16_t *)linebuf;
                for (x = 0; x < out_w; x++) {
                    uint16_t v = sp[x * factor];
                    uint8_t r5 = (v >> 11) & 0x1F, g6 = (v >> 5) & 0x3F, b5 = v & 0x1F;
                    dp[x] = ((uint32_t)(r5 << 3) << 16) | ((uint32_t)(g6 << 2) << 8) | (uint32_t)(b5 << 3);
                }
            }
        }
    }
    return 0;
}

static void put_u32(unsigned char *p, uint32_t v) { memcpy(p, &v, 4); }
static void put_u16(unsigned char *p, uint16_t v) { memcpy(p, &v, 2); }

static int tile_changed(const unsigned char *cur, const unsigned char *prev,
                        int w, int psize, int tx, int ty, int tw, int th) {
    size_t row = (size_t)w * (size_t)psize;
    size_t off = (size_t)(ty * TILE) * row + (size_t)(tx * TILE) * (size_t)psize;
    size_t n = (size_t)tw * (size_t)psize;
    int y;
    for (y = 0; y < th; y++) {
        if (memcmp(cur + off, prev + off, n) != 0) return 1;
        off += row;
    }
    return 0;
}

static void copy_tile(const unsigned char *cur, unsigned char *out,
                      int w, int psize, int tx, int ty, int tw, int th) {
    size_t row = (size_t)w * (size_t)psize;
    size_t off = (size_t)(ty * TILE) * row + (size_t)(tx * TILE) * (size_t)psize;
    size_t n = (size_t)tw * (size_t)psize;
    int y;
    for (y = 0; y < th; y++) {
        memcpy(out, cur + off, n);
        out += n;
        off += row;
    }
}

static int serve_client(int cfd, int ffd, int w, int h, int stride, int bpp,
                        int out16, int fps, int oneshot, int quiet,
                        int use_lz4, int lz4_accel, int ds_factor,
                        unsigned char *srcbuf, unsigned char *cur,
                        unsigned char *prev, unsigned char *enc, size_t raw,
                        unsigned char *zbuf, size_t zcap, unsigned char *linebuf) {
    unsigned char shead[32];
    uint32_t seq = 0;
    int first = 1;
    int obpp = out16 ? 16 : bpp;
    int psize = obpp / 8;
    int ow = w / (ds_factor > 1 ? ds_factor : 1);
    int oh = h / (ds_factor > 1 ? ds_factor : 1);
    size_t row = (size_t)ow * (size_t)psize;
    int tiles_x = (w + TILE - 1) / TILE;
    int tiles_y = (h + TILE - 1) / TILE;
    int got_any = 0;

    (void)row;
    memcpy(shead, MAGIC, 4);
    put_u32(shead + 4, (uint32_t)ow);
    put_u32(shead + 8, (uint32_t)oh);
    put_u32(shead + 12, (uint32_t)stride);
    put_u32(shead + 16, (uint32_t)obpp);
    put_u32(shead + 20, (uint32_t)fps);
    put_u32(shead + 24, (uint32_t)(obpp == 16 ? 2 : 1));
    put_u32(shead + 28, (uint32_t)TILE);
    if (write_all(cfd, shead, sizeof(shead))) {
        perror("send header");
        return -1;
    }

    while (!g_stop) {
        struct timespec t0, t1;
        unsigned char fhead[12];
        size_t o = 4;
        uint32_t nt = 0;
        int tx, ty;
        int changed_any = 0;

        const unsigned char *view = NULL;
        int view_row = 0;
        clock_gettime(CLOCK_MONOTONIC, &t0);

        /* Modo LZ4: envia o frame cru inteiro comprimido (flags=2, sem tiles).
         * Muito mais rapido para o viewer Python e para imagens de jogo. */
        if (use_lz4 && zbuf && zcap > 16) {
            struct timespec tr0, tr1, tc0, tc1;
            const unsigned char *src = NULL;
            long long read_us = 0, comp_us = 0;
            clock_gettime(CLOCK_MONOTONIC, &tr0);
            if (ds_factor > 1) {
                if (read_downsample(ffd, cur, ow, oh, stride, bpp, out16, ds_factor, linebuf)) {
                    perror("read_downsample");
                    return -1;
                }
                src = cur;
            } else if (!out16 && bpp == 32) {
                if (read_visible(ffd, cur, w, h, stride, bpp)) {
                    perror("read_visible");
                    return -1;
                }
                src = cur;
            } else if (out16 && bpp == 32) {
                if (read_visible(ffd, srcbuf, w, h, stride, bpp)) {
                    perror("read_visible");
                    return -1;
                }
                to_rgb565(srcbuf, cur, (size_t)w * (size_t)h);
                src = cur;
            } else {
                if (read_visible(ffd, srcbuf, w, h, stride, bpp)) {
                    perror("read_visible");
                    return -1;
                }
                if (out16 && bpp == 32) to_rgb565(srcbuf, cur, (size_t)w * (size_t)h);
                src = (out16 && bpp == 32) ? cur : srcbuf;
            }
            clock_gettime(CLOCK_MONOTONIC, &tr1);
            {
                int csize = LZ4_compress_fast((const char *)src, (char *)(zbuf + 4),
                                              (int)raw, (int)(zcap - 4), lz4_accel);
                if (csize > 0) {
                    uint32_t seq_sent = seq++;
                    clock_gettime(CLOCK_MONOTONIC, &tc1);
                    read_us = (long long)(tr1.tv_sec - tr0.tv_sec) * 1000000LL +
                              (tr1.tv_nsec - tr0.tv_nsec) / 1000LL;
                    comp_us = (long long)(tc1.tv_sec - tr1.tv_sec) * 1000000LL +
                              (tc1.tv_nsec - tr1.tv_nsec) / 1000LL;
                    put_u32(zbuf, (uint32_t)raw);
                    put_u32(fhead, (uint32_t)((size_t)csize + 4));
                    put_u32(fhead + 4, seq_sent);
                    put_u32(fhead + 8, 2); /* frame cru + LZ4 */
                    if (write_all(cfd, fhead, sizeof(fhead))) { perror("send fhead"); return -1; }
                    if (write_all(cfd, zbuf, (size_t)csize + 4)) { perror("send payload"); return -1; }
                    got_any = 1;
                    if (!quiet && (seq_sent < 3 || (seq_sent % 30) == 0))
                        fprintf(stderr, "frame %u: %zu->%d B (lz4 full) read=%lldms comp=%lldms\n",
                                seq_sent, raw, csize, read_us / 1000, comp_us / 1000);
                    if (oneshot > 0 && seq >= (uint32_t)oneshot) break;
                    goto pace;
                }
            }
        }

        if (!out16 && bpp == 32 && stride == w * psize &&
            visible_direct(ffd, w, h, stride, &view_row, &view) == 0) {
            /* caminho rapido: fb1 BGRX contiguo, sem copiar o frame inteiro */
        } else if (out16 && bpp == 32) {
            if (visible_to_rgb565(ffd, cur, w, h, stride, bpp)) {
                perror("read_visible(565)");
                return -1;
            }
            view = cur; view_row = w * psize;
        } else {
            if (read_visible(ffd, srcbuf, w, h, stride, bpp)) {
                perror("read_visible");
                return -1;
            }
            if (out16 && bpp == 32) to_rgb565(srcbuf, cur, (size_t)w * (size_t)h);
            view = cur; view_row = w * psize;
        }

        for (ty = 0; ty < tiles_y; ty++) {
            int th = h - ty * TILE;
            if (th > TILE) th = TILE;
            for (tx = 0; tx < tiles_x; tx++) {
                int tw = w - tx * TILE;
                if (tw > TILE) tw = TILE;
                if (!first && !tile_changed_rows(view, view_row, prev, w * psize,
                                                 tx, ty, tw, th, psize)) continue;
                put_u16(enc + o, (uint16_t)tx);
                put_u16(enc + o + 2, (uint16_t)ty);
                o += 4;
                copy_tile_rows(view, view_row, enc + o, tx, ty, tw, th, psize);
                o += (size_t)tw * (size_t)th * (size_t)psize;
                nt++;
                changed_any = 1;
            }
        }
        if (!changed_any) goto pace;

        put_u32(enc, nt);
        uint32_t seq_sent = seq++;
        size_t send_len = o;
        uint32_t flags = 1; /* tiles */
        const unsigned char *send_ptr = enc;
        int csize = -1;
        if (use_lz4 && zbuf && zcap > 8) {
            csize = LZ4_compress_fast((const char *)enc, (char *)(zbuf + 4),
                                      (int)o, (int)(zcap - 4), lz4_accel);
            if (csize > 0 && (size_t)csize + 4 < o) {
                put_u32(zbuf, (uint32_t)o);
                send_ptr = zbuf;
                send_len = (size_t)csize + 4;
                flags = 1 | 2;
            }
        }
        put_u32(fhead, (uint32_t)send_len);
        put_u32(fhead + 4, seq_sent);
        put_u32(fhead + 8, flags);
        if (write_all(cfd, fhead, sizeof(fhead))) {
            perror("send fhead");
            return -1;
        }
        if (write_all(cfd, send_ptr, send_len)) {
            perror("send payload");
            return -1;
        }

        if (view) memcpy(prev, view, raw);
        first = 0;
        got_any = 1;
        if (!quiet) {
            if (flags & 2)
                fprintf(stderr, "frame %u: %u tiles, %zu->%zu B (lz4)\n", seq_sent, nt, o, send_len);
            else
                fprintf(stderr, "frame %u: %u tiles, %zu B\n", seq_sent, nt, o);
        }
        if (oneshot > 0 && seq >= (uint32_t)oneshot) break;

    pace:
        /* Sem tiles mudando, nao ha write que detecte o cliente sumido.
         * Checa o peer para poder voltar ao accept() quando o viewer sai. */
        {
            char probe;
            ssize_t r = recv(cfd, &probe, 1, MSG_PEEK | MSG_DONTWAIT);
            if (r == 0) return -1;
            if (r < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR)
                return -1;
        }
        clock_gettime(CLOCK_MONOTONIC, &t1);
        if (fps > 0) {
            long long ns = (long long)(t1.tv_sec - t0.tv_sec) * 1000000000LL +
                           (t1.tv_nsec - t0.tv_nsec);
            long long frame_ns = 1000000000LL / fps;
            if (ns < frame_ns) {
                struct timespec sl;
                long long d = frame_ns - ns;
                sl.tv_sec = (time_t)(d / 1000000000LL);
                sl.tv_nsec = (long)(d % 1000000000LL);
                nanosleep(&sl, NULL);
            }
        }
    }
    return got_any ? 0 : -1;
}

static void usage(const char *prog) {
    fprintf(stderr,
            "uso: %s [-d /dev/fb1] [-p 2331] [-f 30] [-b 0.0.0.0] [-n 1] [-q] [-16] [-z]\n"
            "  -n N  sai depois de entregar N frames (1 = screenshot)\n"
            "  -16   envia RGB565 (metade da banda)\n"
            "  -z    comprime payload com LZ4 (flags bit1)\n"
            "  -a N  aceleracao LZ4 (default 8; maior = mais rapido/menos compressao)\n"
            "  -s N  downsample Nx no envio (2 = metade X/Y; requer -z)\n",
            prog);
}

int main(int argc, char **argv) {
    const char *dev = "/dev/fb1";
    const char *bindaddr = "0.0.0.0";
    int port = 2331;
    int fps = 10;
    int oneshot = 0;
    int quiet = 0;
    int out16 = 0;
    int use_lz4 = 0;
    int lz4_accel = 8;
    int ds_factor = 1;
    int ffd, w, h, stride, bpp, lfd, one = 1;
    size_t raw, enc_cap;
    int ntiles_max;
    unsigned char *cur, *prev, *enc, *srcbuf, *zbuf = NULL;
    size_t zcap = 0;
    struct sockaddr_in sa;

    int i;
    for (i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "-d") && i + 1 < argc) dev = argv[++i];
        else if (!strcmp(argv[i], "-p") && i + 1 < argc) port = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-f") && i + 1 < argc) fps = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-b") && i + 1 < argc) bindaddr = argv[++i];
        else if (!strcmp(argv[i], "-n") && i + 1 < argc) oneshot = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-q")) quiet = 1;
        else if (!strcmp(argv[i], "-16")) out16 = 1;
        else if (!strcmp(argv[i], "-z")) use_lz4 = 1;
        else if (!strcmp(argv[i], "-a") && i + 1 < argc) lz4_accel = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-s") && i + 1 < argc) ds_factor = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-h") || !strcmp(argv[i], "--help")) { usage(argv[0]); return 0; }
        else { usage(argv[0]); return 2; }
    }
    if (ds_factor < 1 || ds_factor > 4) ds_factor = 1;
    if (ds_factor > 1 && !use_lz4) { fprintf(stderr, "-s requer -z\n"); return 2; }
    if (port <= 0 || port > 65535 || fps < 0 || fps > 60) {
        fprintf(stderr, "porta/fps invalidos\n");
        return 2;
    }

    signal(SIGPIPE, SIG_IGN);
    {
        struct sigaction sa_sig;
        memset(&sa_sig, 0, sizeof(sa_sig));
        sa_sig.sa_handler = on_signal;
        sigemptyset(&sa_sig.sa_mask);
        sa_sig.sa_flags = 0; /* sem SA_RESTART: accept() volta com EINTR */
        sigaction(SIGINT, &sa_sig, NULL);
        sigaction(SIGTERM, &sa_sig, NULL);
    }

    ffd = fb_open_dev(dev, &w, &h, &stride, &bpp);
    if (ffd < 0) die("abrir fb");
    {
        struct fb_var_screeninfo vi0;
        if (ioctl(ffd, FBIOGET_VSCREENINFO, &vi0) == 0) {
            size_t ml = (size_t)stride * (size_t)vi0.yres_virtual;
            void *m = mmap(NULL, ml, PROT_READ, MAP_SHARED, ffd, 0);
            if (m != MAP_FAILED) {
                g_map = (unsigned char *)m;
                g_maplen = ml;
            }
        }
    }
    if (!g_map) {
        fprintf(stderr, "fbserve: mmap do fb falhou (%s)\n", strerror(errno));
        return 1;
    }

    raw = (size_t)(w / ds_factor) * (size_t)(h / ds_factor) * (size_t)((out16 ? 16 : bpp) / 8);
    ntiles_max = ((w + TILE - 1) / TILE) * ((h + TILE - 1) / TILE);
    enc_cap = raw + 4 + (size_t)ntiles_max * 4;
    cur = malloc(raw);
    prev = malloc(raw);
    enc = malloc(enc_cap);
    srcbuf = (out16 && bpp == 32) ? malloc((size_t)w * (size_t)h * (size_t)(bpp / 8)) : cur;
    unsigned char *linebuf = malloc((size_t)stride);
    if (use_lz4) {
        zcap = (size_t)LZ4_compressBound((int)enc_cap) + 16;
        zbuf = malloc(zcap);
        if (!zbuf) die("malloc zbuf");
    }
    if (!cur || !prev || !enc || !srcbuf || !linebuf) die("malloc");
    memset(prev, 0xAA, raw);

    lfd = socket(AF_INET, SOCK_STREAM, 0);
    if (lfd < 0) die("socket");
    setsockopt(lfd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    memset(&sa, 0, sizeof(sa));
    sa.sin_family = AF_INET;
    sa.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, bindaddr, &sa.sin_addr) != 1) {
        fprintf(stderr, "bind invalido: %s\n", bindaddr);
        return 2;
    }
    if (bind(lfd, (struct sockaddr *)&sa, sizeof(sa))) die("bind");
    if (listen(lfd, 2)) die("listen");

    if (!quiet) {
        fprintf(stderr, "fbserve: %s %dx%d stride=%d bpp=%d out=%d porta=%d fps=%d tile=%d%s\n",
                dev, w, h, stride, bpp, out16 ? 16 : bpp, port, fps, TILE,
                oneshot ? " (oneshot)" : "");
        if (use_lz4) fprintf(stderr, "fbserve: lz4=on (accel %d) downsample=%dx\n", lz4_accel, ds_factor);
    }

    while (!g_stop) {
        struct sockaddr_in ca;
        socklen_t cl = sizeof(ca);
        int cfd = accept(lfd, (struct sockaddr *)&ca, &cl);
        int rc;
        if (cfd < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (!quiet) {
            char ip[64];
            inet_ntop(AF_INET, &ca.sin_addr, ip, sizeof(ip));
            fprintf(stderr, "cliente %s:%d\n", ip, ntohs(ca.sin_port));
        }
        rc = serve_client(cfd, ffd, w, h, stride, bpp, out16, fps, oneshot, quiet,
                          use_lz4, lz4_accel, ds_factor, srcbuf, cur, prev, enc, raw, zbuf, zcap, linebuf);
        close(cfd);
        /* -n 1: so sai depois de entregar um frame de verdade. */
        if (oneshot > 0 && rc == 0) break;
    }

    close(lfd);
    munmap(g_map, g_maplen);
    close(ffd);
    if (srcbuf && srcbuf != cur) free(srcbuf);
    free(cur);
    free(prev);
    free(enc);
    if (zbuf) free(zbuf);
    free(linebuf);
    return 0;
}
