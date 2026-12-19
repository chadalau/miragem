/*
 * roku_display_helper.c - apresenta o conteudo do /dev/fb1 na camada do
 * compositor Roku via DirectFB 1.4 (system=roku, o mesmo caminho do Ginga e
 * do Doom NDK).
 *
 * Dois modos automaticos:
 *  - "logical" (padrao da SDL2 Roku): a SDL escreve o frame logico w*h BGRA
 *    contiguo no inicio da pagina visivel do fb1 e grava a geometria
 *    (w,h,dx,dy,dw,dh,filter) em /tmp/miragem/sdl_roku_geom.  O helper le o
 *    arquivo e escala (nearest) para a surface DirectFB 1280x720 com
 *    letterbox, limpando as bordas pretas uma vez por mudanca de geometria.
 *  - "full" (legado Doom): se o arquivo de geometria nao existir/for invalido,
 *    copia o fb1 1280x720 linha a linha como o doom_display_helper original.
 *
 * Logs em stderr (a SDL redireciona para /tmp/miragem/sdl_helper.log).
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <fcntl.h>
#include <errno.h>
#include <time.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <linux/fb.h>
#include <directfb.h>

#define GEOM_MAGIC 0x524B4631u /* "RKF1" */

typedef struct {
    uint32_t magic;
    uint32_t w, h;
    uint32_t dx, dy, dw, dh;
    uint32_t filter;
    uint32_t seq;
    uint32_t reserved;
} Geom;

static volatile sig_atomic_t stop_flag = 0;
static void on_sig(int s) { (void)s; stop_flag = 1; }

static double mono_sec(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static int g_flip_flags = -1;

static void do_flip(IDirectFBSurface *surf, int flip_mode, int dx, int dy, int dw, int dh)
{
    if (g_flip_flags >= 0) {
        surf->Flip(surf, NULL, (DFBSurfaceFlipFlags)g_flip_flags);
        return;
    }
    if (flip_mode == 0) {
        surf->Flip(surf, NULL, DSFLIP_NONE);
    } else if (flip_mode == 1) {
        DFBRegion reg;
        reg.x1 = dx; reg.y1 = dy; reg.x2 = dx + dw - 1; reg.y2 = dy + dh - 1;
        surf->Flip(surf, &reg, DSFLIP_NONE);
    } else if (flip_mode == 2) {
        surf->Flip(surf, NULL, DSFLIP_BLIT);
    } else if (flip_mode == 3) {
        DFBRegion reg;
        reg.x1 = dx; reg.y1 = dy; reg.x2 = dx + dw - 1; reg.y2 = dy + dh - 1;
        surf->Flip(surf, &reg, DSFLIP_BLIT);
    }
}

static int read_geom(const char *path, Geom *g)
{
    int fd = open(path, O_RDONLY);
    ssize_t n;
    if (fd < 0) return 0;
    n = read(fd, g, sizeof(*g));
    close(fd);
    if (n != (ssize_t)sizeof(*g)) return 0;
    if (g->magic != GEOM_MAGIC) return 0;
    if (g->w == 0 || g->h == 0 || g->w > 1280 || g->h > 720) return 0;
    if (g->dw == 0 || g->dh == 0 || g->dx + g->dw > 1280 || g->dy + g->dh > 720) return 0;
    return 1;
}

int main(int argc, char **argv)
{
    int ffd;
    struct fb_var_screeninfo vi;
    struct fb_fix_screeninfo fi;
    int fb_w, fb_h, stride, pages;
    size_t page_bytes, maplen;
    uint8_t *fbm;
    int r;
    IDirectFB *dfb = NULL;
    IDirectFBSurface *surf = NULL;
    char geom_path[512];
    char frame_path[512];
    uint8_t *frame_map = NULL;
    size_t frame_maplen = 0;
    int flip_mode = 0;
    char dfbargs[700];
    const char *e;
    int target_fps = 60;
    double interval;
    int xmap_w = -1, xmap_dw = -1, xmap_wh = -1;
    int *xmap = NULL;
    uint32_t *hline = NULL;
    int hline_cap = 0;
    int last_sy = -1;
    int geom_valid_last = 0;
    uint32_t last_seq = 0;
    unsigned w_last = 0, h_last = 0, dx_last = 0, dy_last = 0, dw_last = 0, dh_last = 0;
    unsigned long long frames = 0, frames_interval = 0;
    double sum_copy = 0.0, sum_flip = 0.0, sum_lock = 0.0, last_log;
    int frames_since_log = 0;

    (void)argc; (void)argv;
    setvbuf(stderr, NULL, _IOLBF, 0);
    setvbuf(stdout, NULL, _IOLBF, 0);
    signal(SIGTERM, on_sig);
    signal(SIGINT, on_sig);
    signal(SIGHUP, on_sig);
    signal(SIGQUIT, on_sig);
    signal(SIGPIPE, SIG_IGN);

    ffd = open("/dev/fb1", O_RDONLY);
    if (ffd < 0) {
        fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR open fb1: %s\n", strerror(errno));
        return 1;
    }
    memset(&vi, 0, sizeof(vi));
    memset(&fi, 0, sizeof(fi));
    if (ioctl(ffd, FBIOGET_VSCREENINFO, &vi) || ioctl(ffd, FBIOGET_FSCREENINFO, &fi)) {
        fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR fb ioctl: %s\n", strerror(errno));
        close(ffd);
        return 1;
    }
    fb_w = (int)vi.xres; fb_h = (int)vi.yres; stride = (int)fi.line_length;
    page_bytes = (size_t)stride * (size_t)fb_h;
    maplen = (size_t)stride * (size_t)vi.yres_virtual;
    pages = maplen >= page_bytes * 2 ? 2 : 1;
    fbm = (uint8_t *)mmap(NULL, maplen, PROT_READ, MAP_SHARED, ffd, 0);
    if (fbm == MAP_FAILED) {
        fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR mmap fb1: %s\n", strerror(errno));
        close(ffd);
        return 1;
    }
    if (vi.bits_per_pixel != 32) {
        fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR bpp=%u\n", vi.bits_per_pixel);
        return 1;
    }

    e = getenv("ROKU_SDL_GEOM_FILE");
    if (e && e[0]) {
        snprintf(geom_path, sizeof(geom_path), "%s", e);
    } else {
        const char *dir = getenv("ROKU_SDL_LOG_DIR");
        if (!dir || !dir[0]) dir = "/tmp/miragem";
        snprintf(geom_path, sizeof(geom_path), "%s/sdl_roku_geom", dir);
    }
    e = getenv("ROKU_SDL_FRAME_FILE");
    if (e && e[0]) {
        snprintf(frame_path, sizeof(frame_path), "%s", e);
    } else {
        const char *dir = getenv("ROKU_SDL_LOG_DIR");
        if (!dir || !dir[0]) dir = "/tmp/miragem";
        snprintf(frame_path, sizeof(frame_path), "%s/sdl_roku_frame", dir);
    }
    e = getenv("HELPER_FLIP_MODE");
    if (e) flip_mode = atoi(e);
    e = getenv("HELPER_FLIP_FLAGS");
    if (e) g_flip_flags = atoi(e);
    {
        int ffd = open(frame_path, O_RDWR | O_CREAT, 0666);
        size_t need = (size_t)fb_w * (size_t)fb_h * 4u;
        if (need < 1280u * 720u * 4u) need = 1280u * 720u * 4u;
        if (ffd >= 0) {
            if (ftruncate(ffd, (off_t)need) == 0) {
                frame_map = (uint8_t *)mmap(NULL, need, PROT_READ | PROT_WRITE, MAP_SHARED, ffd, 0);
                if (frame_map == MAP_FAILED) frame_map = NULL;
                else frame_maplen = need;
            }
            close(ffd);
        }
    }
    e = getenv("HELPER_FPS");
    if (e && atoi(e) > 0) target_fps = atoi(e);
    if (target_fps < 1) target_fps = 1;
    if (target_fps > 120) target_fps = 120;
    interval = 1.0 / (double)target_fps;

    if (!getenv("DFBARGS")) {
        char exe[512], dir[512];
        ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
        int found = 0;
        if (n > 0) {
            char *slash;
            exe[n] = 0;
            slash = strrchr(exe, '/');
            if (slash) {
                *slash = 0;
                snprintf(dir, sizeof(dir), "%s/../libDfb/directfb-1.4-2", exe);
                if (access(dir, F_OK) == 0) {
                    snprintf(dfbargs, sizeof(dfbargs), "module-dir=%s,system=roku,mode=1280x720,bg-none", dir);
                    found = 1;
                }
            }
        }
        if (!found) {
            snprintf(dfbargs, sizeof(dfbargs), "module-dir=/pkg_/libDfb/directfb-1.4-2,system=roku,mode=1280x720,bg-none");
        }
        setenv("DFBARGS", dfbargs, 1);
    }
    fprintf(stderr, "ROKU_DISPLAY_HELPER_INIT fb=%dx%d virt=%u stride=%d pages=%d yoff=%u fps=%d geom=%s frame=%s frame_map=%d flip_mode=%d DFBARGS=%s\n",
            fb_w, fb_h, vi.yres_virtual, stride, pages, vi.yoffset, target_fps, geom_path,
            frame_path, frame_map != NULL, flip_mode, getenv("DFBARGS"));

    r = DirectFBInit(&argc, &argv);
    if (r) { fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR DirectFBInit=%d\n", r); return 1; }
    r = DirectFBCreate(&dfb);
    if (r || !dfb) {
        fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR DirectFBCreate=%d\n", r);
        return 1;
    }
    dfb->SetCooperativeLevel(dfb, DFSCL_FULLSCREEN);
    {
        DFBSurfaceDescription dsc;
        memset(&dsc, 0, sizeof(dsc));
        dsc.flags = DSDESC_CAPS | DSDESC_WIDTH | DSDESC_HEIGHT | DSDESC_PIXELFORMAT;
        dsc.caps = DSCAPS_PRIMARY;
        e = getenv("HELPER_CAPS");
        if (e && strcmp(e, "double") == 0) dsc.caps |= DSCAPS_DOUBLE;
        else if (e && strcmp(e, "triple") == 0) dsc.caps |= DSCAPS_TRIPLE;
        dsc.width = (unsigned)fb_w;
        dsc.height = (unsigned)fb_h;
        dsc.pixelformat = DSPF_ARGB;
        r = dfb->CreateSurface(dfb, &dsc, &surf);
        if (r || !surf) {
            fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR CreateSurface=%d\n", r);
            return 1;
        }
    }
    fprintf(stderr, "ROKU_DISPLAY_HELPER_READY pid=%d uid=%d\n", (int)getpid(), (int)getuid());
    last_log = mono_sec();

    while (!stop_flag) {
        double loop_start = mono_sec();
        struct fb_var_screeninfo v2;
        size_t base = 0;
        Geom g;
        int geom_ok = 0;

        if (ioctl(ffd, FBIOGET_VSCREENINFO, &v2) == 0) {
            base = (size_t)v2.yoffset * (size_t)stride;
            if (base + page_bytes > maplen) base = 0;
        }
        geom_ok = read_geom(geom_path, &g);

        if (geom_ok) {
            size_t src_bytes = (size_t)g.w * (size_t)g.h * 4u;
            if (frame_map) {
                if (src_bytes > frame_maplen) geom_ok = 0;
            } else if (base + src_bytes > maplen) {
                geom_ok = 0; /* geometry does not fit this page; fall back */
            }
        }

        if (geom_ok && geom_valid_last && g.seq == last_seq) {
            /* no new frame published by SDL since last flip: stay idle */
            usleep(4000);
            continue;
        }

        if (geom_ok) {
            double t0, t1, t2, t3;
            void *dst = NULL;
            int pitch = 0;
            if (!geom_valid_last || g.w != w_last || g.h != h_last || g.dx != dx_last ||
                g.dy != dy_last || g.dw != dw_last || g.dh != dh_last) {
                /* geometry changed: clear whole surface once (letterbox black) */
                if (surf->Lock(surf, DSLF_WRITE, &dst, &pitch) == 0 && dst) {
                    int yy;
                    for (yy = 0; yy < fb_h; yy++)
                        memset((uint8_t *)dst + (size_t)yy * (size_t)pitch, 0, (size_t)fb_w * 4u);
                    surf->Unlock(surf);
                }
                w_last = g.w; h_last = g.h; dx_last = g.dx; dy_last = g.dy; dw_last = g.dw; dh_last = g.dh;
                geom_valid_last = 1;
                last_sy = -1;
                if ((int)g.dw > hline_cap) {
                    uint32_t *nh = (uint32_t *)realloc(hline, (size_t)g.dw * 4u);
                    if (nh) { hline = nh; hline_cap = (int)g.dw; }
                }
                fprintf(stderr, "ROKU_DISPLAY_HELPER_GEOM mode=logical src=%ux%u dst=(%u,%u %ux%u) filter=%u\n",
                        g.w, g.h, g.dx, g.dy, g.dw, g.dh, g.filter);
            }
            if (xmap_w != (int)g.w || xmap_dw != (int)g.dw || xmap_wh != (int)g.dh) {
                int *nm = (int *)realloc(xmap, (size_t)g.dw * sizeof(int));
                uint32_t x;
                if (nm) {
                    xmap = nm;
                    for (x = 0; x < g.dw; x++) {
                        uint32_t sx = (uint32_t)(((uint64_t)x * g.w) / g.dw);
                        if (sx >= g.w) sx = g.w - 1;
                        xmap[x] = (int)sx;
                    }
                    xmap_w = (int)g.w; xmap_dw = (int)g.dw; xmap_wh = (int)g.dh;
                }
            }
            t0 = mono_sec();
            r = surf->Lock(surf, DSLF_WRITE, &dst, &pitch);
            t1 = mono_sec();
            if (r == 0 && dst && xmap) {
                const uint8_t *src = frame_map ? frame_map : (fbm + base);
                uint32_t y;
                if (g.dw == g.w) {
                    for (y = 0; y < g.dh; y++) {
                        uint32_t sy = (uint32_t)(((uint64_t)y * g.h) / g.dh);
                        uint8_t *drow = (uint8_t *)dst + (size_t)(g.dy + y) * (size_t)pitch + (size_t)g.dx * 4u;
                        memcpy(drow, src + (size_t)sy * (size_t)g.w * 4u, (size_t)g.w * 4u);
                    }
                } else if (hline) {
                    int dw = (int)g.dw;
                    for (y = 0; y < g.dh; y++) {
                        uint32_t sy = (uint32_t)(((uint64_t)y * g.h) / g.dh);
                        const uint32_t *srow = (const uint32_t *)(src + (size_t)sy * (size_t)g.w * 4u);
                        uint32_t *drow = (uint32_t *)((uint8_t *)dst + (size_t)(g.dy + y) * (size_t)pitch + (size_t)g.dx * 4u);
                        int x;
                        if ((int)sy != last_sy) {
                            for (x = 0; x < dw; x++) hline[x] = srow[xmap[x]];
                            last_sy = (int)sy;
                        }
                        memcpy(drow, hline, (size_t)dw * 4u);
                    }
                } else {
                    int dw = (int)g.dw;
                    for (y = 0; y < g.dh; y++) {
                        uint32_t sy = (uint32_t)(((uint64_t)y * g.h) / g.dh);
                        const uint32_t *srow = (const uint32_t *)(src + (size_t)sy * (size_t)g.w * 4u);
                        uint32_t *drow = (uint32_t *)((uint8_t *)dst + (size_t)(g.dy + y) * (size_t)pitch + (size_t)g.dx * 4u);
                        int x;
                        for (x = 0; x < dw; x++) drow[x] = srow[xmap[x]];
                    }
                }
                t2 = mono_sec();
                surf->Unlock(surf);
                do_flip(surf, flip_mode, (int)g.dx, (int)g.dy, (int)g.dw, (int)g.dh);
                t3 = mono_sec();
                frames++;
                frames_interval++;
                frames_since_log++;
                sum_lock += t1 - t0;
                sum_copy += t2 - t1;
                sum_flip += t3 - t2;
                last_seq = g.seq;
            } else {
                static int lerr = 0;
                if (!lerr) { lerr = 1; fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR Lock=%d\n", r); }
            }
        } else {
            /* legacy full-frame copy (Doom style) */
            double t0, t1, t2, t3;
            void *dst = NULL;
            int pitch = 0;
            if (geom_valid_last) {
                geom_valid_last = 0;
                fprintf(stderr, "ROKU_DISPLAY_HELPER_GEOM mode=full src=fb1 %dx%d\n", fb_w, fb_h);
            }
            t0 = mono_sec();
            r = surf->Lock(surf, DSLF_WRITE, &dst, &pitch);
            t1 = mono_sec();
            if (r == 0 && dst) {
                int copyw = fb_w * 4;
                int y;
                if (copyw > stride) copyw = stride;
                if (copyw > pitch) copyw = pitch;
                for (y = 0; y < fb_h; y++)
                    memcpy((uint8_t *)dst + (size_t)y * (size_t)pitch,
                           fbm + base + (size_t)y * (size_t)stride, (size_t)copyw);
                t2 = mono_sec();
                surf->Unlock(surf);
                do_flip(surf, flip_mode, 0, 0, fb_w, fb_h);
                t3 = mono_sec();
                frames++;
                frames_interval++;
                frames_since_log++;
                sum_lock += t1 - t0;
                sum_copy += t2 - t1;
                sum_flip += t3 - t2;
            } else {
                static int lerr2 = 0;
                if (!lerr2) { lerr2 = 1; fprintf(stderr, "ROKU_DISPLAY_HELPER_ERR Lock=%d\n", r); }
            }
        }

        {
            double tnow = mono_sec();
            if (tnow - last_log >= 5.0) {
                double dt = tnow - last_log;
                double n = (double)frames_since_log;
                fprintf(stderr, "ROKU_DISPLAY_HELPER_STATS frames=%llu fps=%.1f lock_ms=%.2f copy_ms=%.2f flip_ms=%.2f mode=%s src=%ux%u dst=(%u,%u %ux%u)\n",
                        frames, dt > 0 ? (double)frames_interval / dt : 0.0,
                        n > 0 ? sum_lock * 1000.0 / n : 0.0,
                        n > 0 ? sum_copy * 1000.0 / n : 0.0,
                        n > 0 ? sum_flip * 1000.0 / n : 0.0,
                        geom_valid_last ? "logical" : "full",
                        geom_valid_last ? w_last : (unsigned)fb_w, geom_valid_last ? h_last : (unsigned)fb_h,
                        geom_valid_last ? dx_last : 0u, geom_valid_last ? dy_last : 0u,
                        geom_valid_last ? dw_last : (unsigned)fb_w, geom_valid_last ? dh_last : (unsigned)fb_h);
                frames_interval = 0;
                frames_since_log = 0;
                sum_lock = sum_copy = sum_flip = 0.0;
                last_log = tnow;
            }
            {
                double work = tnow - loop_start;
                if (work < interval) {
                    double slp = interval - work;
                    if (slp > 1e-4) usleep((useconds_t)(slp * 1e6));
                }
            }
        }
    }

    fprintf(stderr, "ROKU_DISPLAY_HELPER_EXIT frames=%llu\n", frames);
    if (surf) surf->Release(surf);
    if (dfb) dfb->Release(dfb);
    free(xmap);
    free(hline);
    if (frame_map) munmap(frame_map, frame_maplen);
    munmap(fbm, maplen);
    close(ffd);
    return 0;
}
