/* fruitninja_launcher.c - NDK launcher for Fruit Ninja on Roku H536X.
 * Soft-float ABI (built with SDL2 Roku tools/roku-cc).
 * Sets up SDL2 Roku (offscreen/EGL GLES2 + DirectFB helper), ALSA, the
 * writable save dir and the external USB Data dir (/media/RW/ext1:/fruitninja/Data
 * bind-mounted into the NDK chroot by fruitninja_mount_watch.sh), logs to the
 * shared /tmp/miragem tmpfs, then execs /pkg_/bin/fruit-ninja.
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
    ensure_dir("/tmp/miragem", 0777);
    chmod("/tmp/miragem", 0777);

    /* Package root: /pkg_ inside NDK chroot, or parent of bin/ locally. */
    char bindir[512] = "/pkg_/bin";
    char appdir[512] = "/pkg_";
    if (access("/pkg_/bin/fruitninja_launcher", X_OK) != 0) {
        char exe[512], tmp[512];
        ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
        if (n > 0) {
            exe[n] = 0;
            snprintf(tmp, sizeof(tmp), "%s", exe);
            char *d = dirname(tmp);
            snprintf(bindir, sizeof(bindir), "%s", d);
            snprintf(tmp, sizeof(tmp), "%s", d);
            char *pd = dirname(tmp);
            snprintf(appdir, sizeof(appdir), "%s", pd);
        }
    }

    /* Shared log dir: /media/miragem is bind-mounted to the host /tmp/miragem
     * by fruitninja_mount_watch.sh inside the NDK chroot; /tmp/miragem fallback.
     * Wait up to ~3s in the NDK for the watcher mount to appear. */
    char logdir[512] = "/tmp/miragem";
    FILE *lf = NULL;
    int ndk_chroot = (access("/pkg_", F_OK) == 0);
    for (int tries = 0; tries < (ndk_chroot ? 30 : 1); tries++) {
        char p[768];
        snprintf(p, sizeof(p), "/media/miragem/fruitninja.log");
        lf = fopen(p, "a");
        if (lf) { snprintf(logdir, sizeof(logdir), "%s", "/media/miragem"); break; }
        if (tries == 0) ensure_dir("/media/miragem", 0777);
        usleep(100000);
    }
    if (!lf) {
        const char *cands[] = { "/tmp/miragem", "/tmp", NULL };
        for (int i = 0; cands[i]; i++) {
            char p[768];
            snprintf(p, sizeof(p), "%s/fruitninja.log", cands[i]);
            lf = fopen(p, "a");
            if (lf) { snprintf(logdir, sizeof(logdir), "%s", cands[i]); break; }
            ensure_dir(cands[i], 0777);
            lf = fopen(p, "a");
            if (lf) { snprintf(logdir, sizeof(logdir), "%s", cands[i]); break; }
        }
    }
    if (lf) {
        dup2(fileno(lf), STDOUT_FILENO);
        dup2(fileno(lf), STDERR_FILENO);
        if (fileno(lf) > 2) fclose(lf);
    }
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);

    char userdir[640];
    path_join(userdir, sizeof(userdir), logdir, "fruitninja-home");
    ensure_dir(userdir, 0777);

    char ldpath[1600], helper[640], libdfb[640], engine[640];
    snprintf(ldpath, sizeof(ldpath), "%s:%s/lib:%s/libDfb:/lib:/usr/lib",
             bindir, appdir, appdir);
    path_join(helper, sizeof(helper), bindir, "roku_display_helper");
    path_join(libdfb, sizeof(libdfb), appdir, "libDfb");
    path_join(engine, sizeof(engine), bindir, "fruit-ninja");

    setenv("LD_LIBRARY_PATH", ldpath, 1);
    setenv("ROKU_DISPLAY_HELPER", helper, 1);
    setenv("ROKU_LIBDFB_DIR", libdfb, 1);
    setenv("ROKU_SDL_LOG_DIR", logdir, 1);
    setenv("ROKU_SDL_PRESENT_MODE", "logical", 1);
    setenv("ROKU_SDL_SCALE", "fit", 1);
    setenv("ROKU_SDL_READ_BGRA", "0", 1);
    setenv("ROKU_SDL_HELPER", "1", 1);
    setenv("ROKU_REMOTE", "1", 1);
    setenv("ROKU_REMOTE_PORT", "8123", 1);
    setenv("ROKU_ALSA_DEVICE", "hw:0,1", 1);
    setenv("AUDIODEV", "hw:0,1", 1);
    setenv("HOME", userdir, 1);
    setenv("FN_SAVE_DIR_OVERRIDE", userdir, 1);

    /* External read-only game data on the USB drive (bind-mounted into the
     * NDK chroot by fruitninja_mount_watch.sh). Honor an override if present. */
    const char *datadir = getenv("FN_DATA_DIR_OVERRIDE");
    if (!datadir || !datadir[0]) {
        datadir = "/media/RW/ext1:/fruitninja/Data";
        setenv("FN_DATA_DIR_OVERRIDE", datadir, 1);
    }
    /* Wait up to ~3s in the NDK for the bind mount + Data dir to appear. */
    for (int tries = 0; tries < 30; tries++) {
        char p[900];
        snprintf(p, sizeof(p), "%s/xml/fruitlist.xml", datadir);
        FILE *df = fopen(p, "r");
        if (df) { fclose(df); break; }
        usleep(100000);
    }

    if (chdir(userdir) != 0) { /* non-fatal, absolute paths are used */ }

    printf("FRUITNINJA_LAUNCHER_START pid=%d uid=%d appdir=%s bindir=%s logdir=%s datadir=%s userdir=%s\n",
           (int)getpid(), (int)getuid(), appdir, bindir, logdir, datadir, userdir);
    printf("FRUITNINJA_LAUNCHER_ENV helper=%s libDfb=%s ld=%s\n",
           helper, libdfb, ldpath);
    fflush(stdout);

    if (access(engine, X_OK) != 0) {
        fprintf(stderr, "FRUITNINJA_LAUNCHER_ERR engine not executable: %s (%s)\n",
                engine, strerror(errno));
        return 127;
    }

    char *args[64];
    int n = 0;
    args[n++] = "fruit-ninja";
    for (int i = 1; i < argc && n < 61; i++)
        args[n++] = argv[i];
    args[n] = NULL;

    execv(engine, args);
    fprintf(stderr, "FRUITNINJA_LAUNCHER_ERR execv %s: %s\n", engine, strerror(errno));
    return 127;
}
