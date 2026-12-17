/*
 * doom_display_helper.c - mostra o conteudo do /dev/fb1 na camada do
 * compositor Roku via DirectFB 1.4 (system=roku, o mesmo caminho do Ginga).
 *
 * O Doom continua desenhando 1280x720 BGRA no /dev/fb1; este helper le a
 * pagina visivel (yoffset) e copia para uma surface DirectFB (IPC Compositor
 * layer), que aparece na TV enquanto o app esta ativo (fb1 puro fica coberto
 * pela camada de UI do Roku).
 *
 * Build: native/build_display_helper.sh
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <fcntl.h>
#include <errno.h>
#include <time.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <linux/fb.h>
#include <directfb.h>

/* O binario e' compilado com headers musl (off_t 64 bits) mas linkado a
 * libc glibc ARM (cujo mmap usa off_t 32 bits). Chamar o simbolo mmap64 da
 * glibc evita o descasamento de ABI que fazia o mmap do fb1 retornar EINVAL. */
#ifdef mmap64
#undef mmap64
#endif
extern void *mmap64(void *, size_t, int, int, int, long long);

static volatile sig_atomic_t stop_flag = 0;
static void on_sig(int s) { (void)s; stop_flag = 1; }

int main(int argc, char **argv)
{
    setvbuf(stderr, NULL, _IOLBF, 0);
    signal(SIGTERM, on_sig); signal(SIGINT, on_sig); signal(SIGHUP, on_sig); signal(SIGQUIT, on_sig);
    int ffd = open("/dev/fb1", O_RDONLY);
    if (ffd < 0) {
        fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR open fb1: %s\n", strerror(errno));
        return 1;
    }
    struct fb_var_screeninfo vi; struct fb_fix_screeninfo fi;
    if (ioctl(ffd, FBIOGET_VSCREENINFO, &vi) || ioctl(ffd, FBIOGET_FSCREENINFO, &fi)) {
        fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR fb ioctl: %s\n", strerror(errno));
        close(ffd); return 1;
    }
    int w = (int)vi.xres, h = (int)vi.yres, stride = (int)fi.line_length;
    size_t maplen = (size_t)fi.line_length * (size_t)vi.yres_virtual;
    uint8_t *fbm = (uint8_t *)mmap64(NULL, maplen, PROT_READ, MAP_SHARED, ffd, 0);
    if (fbm == MAP_FAILED) {
        fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR mmap fb1: %s\n", strerror(errno));
        close(ffd); return 1;
    }
    if (vi.bits_per_pixel != 32) {
        fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR bpp=%u\n", vi.bits_per_pixel);
        return 1;
    }
    if (!getenv("DFBARGS"))
        setenv("DFBARGS", "module-dir=/pkg_/libDfb/directfb-1.4-2,system=roku,mode=1280x720,bg-none", 1);
    fprintf(stderr, "DOOM_DISPLAY_HELPER_INIT fb=%dx%d virt=%u stride=%d DFBARGS=%s\n",
            w, h, vi.yres_virtual, stride, getenv("DFBARGS"));
    int r = DirectFBInit(&argc, &argv);
    if (r) { fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR DirectFBInit=%d\n", r); return 1; }
    IDirectFB *dfb = NULL;
    r = DirectFBCreate(&dfb);
    if (r || !dfb) {
        fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR DirectFBCreate=%d\n", r);
        return 1;
    }
    dfb->SetCooperativeLevel(dfb, DFSCL_FULLSCREEN);
    DFBSurfaceDescription dsc;
    memset(&dsc, 0, sizeof(dsc));
    dsc.flags = DSDESC_CAPS | DSDESC_WIDTH | DSDESC_HEIGHT | DSDESC_PIXELFORMAT;
    dsc.caps = DSCAPS_PRIMARY;
    dsc.width = (unsigned)w; dsc.height = (unsigned)h;
    dsc.pixelformat = DSPF_ARGB;
    IDirectFBSurface *surf = NULL;
    r = dfb->CreateSurface(dfb, &dsc, &surf);
    if (r || !surf) {
        fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR CreateSurface=%d\n", r);
        return 1;
    }
    fprintf(stderr, "DOOM_DISPLAY_HELPER_READY pid=%d uid=%d\n", (int)getpid(), (int)getuid());
    int frames = 0;
    while (!stop_flag) {
        struct fb_var_screeninfo v2;
        if (ioctl(ffd, FBIOGET_VSCREENINFO, &v2)) break;
        size_t base = (size_t)v2.yoffset * (size_t)stride;
        if (base + (size_t)h * (size_t)stride > maplen) base = 0;
        void *dst = NULL; int pitch = 0;
        r = surf->Lock(surf, DSLF_WRITE, &dst, &pitch);
        if (r == 0 && dst) {
            int copyw = w * 4;
            if (copyw > stride) copyw = stride;
            if (copyw > pitch) copyw = pitch;
            for (int y = 0; y < h; y++)
                memcpy((uint8_t *)dst + (size_t)y * (size_t)pitch,
                       fbm + base + (size_t)y * (size_t)stride, (size_t)copyw);
            surf->Unlock(surf);
            surf->Flip(surf, NULL, DSFLIP_NONE);
            frames++;
        } else {
            static int lerr = 0;
            if (!lerr) { lerr = 1; fprintf(stderr, "DOOM_DISPLAY_HELPER_ERR Lock=%d\n", r); }
        }
        usleep(25000); /* ~40 fps */
    }
    fprintf(stderr, "DOOM_DISPLAY_HELPER_EXIT frames=%d\n", frames);
    surf->Release(surf);
    dfb->Release(dfb);
    munmap(fbm, maplen);
    close(ffd);
    return 0;
}
