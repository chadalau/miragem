/* xash3d_launcher.c - NDK launcher/wrapper for Xash3D FWGS + Half-Life on Roku.
 * Soft-float ABI (built with SDL2 Roku tools/roku-cc).
 * Sets up SDL2 Roku / DirectFB helper / HL data paths and execs pkg:/bin/xash3d.
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <libgen.h>

static int ensure_dir(const char *p, mode_t m) {
    if (mkdir(p, m) == 0 || errno == EEXIST) return 0;
    return -1;
}

static void path_join(char *out, size_t sz, const char *a, const char *b) {
    if (a && a[0]) snprintf(out, sz, "%s/%s", a, b);
    else snprintf(out, sz, "%s", b);
}

int main(int argc, char **argv) {
    (void)argc; (void)argv;

    ensure_dir("/tmp/miragem", 0777);

    /* log compartilhado: no NDK, /media/miragem e bind do /tmp/miragem host
     * (o /tmp do chroot e tmpfs privado). No shell direto, cai para
     * /tmp/miragem. A pasta escolhida tambem recebe os logs do SDL Roku. */
    char logdir[256] = "/tmp/miragem";
    const char *cands[] = { "/media/miragem", "/tmp/miragem", "/tmp", NULL };
    FILE *lf = NULL;
    for (int i = 0; cands[i]; i++) {
        char p[512];
        snprintf(p, sizeof(p), "%s/xash3d.log", cands[i]);
        lf = fopen(p, "a");
        if (lf) { snprintf(logdir, sizeof(logdir), "%s", cands[i]); break; }
        ensure_dir(cands[i], 0777);
        lf = fopen(p, "a");
        if (lf) { snprintf(logdir, sizeof(logdir), "%s", cands[i]); break; }
    }
    if (lf) {
        dup2(fileno(lf), STDOUT_FILENO);
        dup2(fileno(lf), STDERR_FILENO);
        if (fileno(lf) > 2) fclose(lf);
    }
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);

    /* base de binarios: /pkg_ (NDK) ou diretorio do executavel (teste shell) */
    char bindir[512] = "/pkg_/bin";
    char appdir[512] = "/pkg_";
    char exe[512], exedir[512];
    if (access("/pkg_/bin/xash3d", X_OK) != 0) {
        ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
        if (n > 0) {
            exe[n] = 0;
            snprintf(exedir, sizeof(exedir), "%s", exe);
            char *d = dirname(exedir);
            snprintf(bindir, sizeof(bindir), "%s", d);
            char parent[512];
            snprintf(parent, sizeof(parent), "%s", d);
            char *pd = dirname(parent);
            snprintf(appdir, sizeof(appdir), "%s", pd);
        }
    }

    char ldpath[1600], helper[640], libdfb[640], extras[640], engine[640];
    snprintf(ldpath, sizeof(ldpath), "%s:%s/lib:%s/libDfb:/lib:/usr/lib", bindir, appdir, appdir);
    path_join(helper, sizeof(helper), bindir, "roku_display_helper");
    path_join(libdfb, sizeof(libdfb), appdir, "libDfb");
    path_join(engine, sizeof(engine), bindir, "xash3d");

    setenv("LD_LIBRARY_PATH", ldpath, 1);
    setenv("ROKU_DISPLAY_HELPER", helper, 1);
    setenv("ROKU_LIBDFB_DIR", libdfb, 1);
    setenv("ROKU_SDL_LOG_DIR", logdir, 1);
    setenv("ROKU_REMOTE", "1", 1);
    setenv("ROKU_REMOTE_PORT", "8123", 1);
    setenv("ROKU_SDL_PRESENT_MODE", "logical", 1);
    setenv("ROKU_SDL_READ_BGRA", "0", 1);

    /* dados do Half-Life no pendrive (somente leitura; -rodir) */
    const char *rodir = getenv("XASH_RODIR");
    if (!rodir || !rodir[0]) rodir = "/media/RW/ext1:/hl";
    char valve[768];
    path_join(valve, sizeof(valve), rodir, "valve");
    path_join(extras, sizeof(extras), valve, "extras.pk3");
    setenv("XASH3D_EXTRAS_PAK1", extras, 1);
    setenv("XASH_RODIR", rodir, 1);

    /* diretorio gravavel (config/saves de sessao) em tmpfs */
    const char *rw = getenv("XASH_HOME");
    char rwbuf[300];
    if (!rw || !rw[0]) {
        snprintf(rwbuf, sizeof(rwbuf), "%s/xash3d_home", logdir);
        if (ensure_dir(rwbuf, 0777) != 0) {
            snprintf(rwbuf, sizeof(rwbuf), "/tmp/xash3d_home");
            ensure_dir(rwbuf, 0777);
        }
        rw = rwbuf;
        setenv("XASH_HOME", rw, 1);
    } else {
        ensure_dir(rw, 0777);
    }
    setenv("XASH3D_BASEDIR", rw, 1);
    if (chdir(rw) != 0) { /* nao fatal: engine usa basedir absoluto */ }

    printf("XASH_LAUNCHER_START pid=%d uid=%d appdir=%s rodir=%s rw=%s logdir=%s\n",
           (int)getpid(), (int)getuid(), appdir, rodir, rw, logdir);
    printf("XASH_LAUNCHER_ENV LD_LIBRARY_PATH=%s helper=%s libDfb=%s extras=%s\n",
           ldpath, helper, libdfb, extras);
    fflush(stdout);

    if (access(engine, X_OK) != 0) {
        fprintf(stderr, "XASH_LAUNCHER_ERR engine not executable: %s (%s)\n", engine, strerror(errno));
        return 127;
    }

    /* Bibliotecas do jogo (HLSDK/server/client) ficam no pacote (/pkg_,
     * tmpfs executavel): o pendrive vfat da TV nega mmap PROT_EXEC via
     * dlopen ("failed to map segment from shared object"). Os dados (maps,
     * WADs, models, sound) continuam no pendrive via -rodir. */
    char libhl[640], libclient[640];
    path_join(libhl, sizeof(libhl), appdir, "valve/dlls/hl_armv7l.so");
    path_join(libclient, sizeof(libclient), appdir, "valve/cl_dlls/client_armv7l.so");
    const char *dllarg = getenv("XASH_HL_DLL"); if (!dllarg || !dllarg[0]) dllarg = libhl;
    const char *cliarg = getenv("XASH_CLIENT_DLL"); if (!cliarg || !cliarg[0]) cliarg = libclient;
    printf("XASH_LAUNCHER_GAMELIBS server=%s client=%s\n", dllarg, cliarg);
    fflush(stdout);

    char *args[] = {
        "xash3d",
        "-game", "valve",
        "-rodir", (char *)rodir,
        "-dll", (char *)dllarg,
        "-clientlib", (char *)cliarg,
        "-width", "640",
        "-height", "480",
        "-windowed",
        "-noavi",
        "-dev", "1",
        NULL
    };
    execv(engine, args);
    fprintf(stderr, "XASH_LAUNCHER_ERR execv %s: %s\n", engine, strerror(errno));
    return 127;
}
