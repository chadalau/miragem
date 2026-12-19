/* quake_launcher.c - NDK launcher for TyrQuake on Roku H536X.
 * Soft-float ABI (built with SDL2 Roku tools/roku-cc).
 * Sets up SDL2 Roku (offscreen/EGL GLES2 + DirectFB helper), ALSA and the
 * writable home directory, logs to the shared /tmp/miragem tmpfs, then
 * execs /pkg_/bin/quake with -basedir /pkg_/data.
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
    (void)argc;

    /* Resolve package root: /pkg_ inside NDK chroot, or parent of bin/ locally. */
    char bindir[512] = "/pkg_/bin";
    char appdir[512] = "/pkg_";
    if (access("/pkg_/bin/quake", X_OK) != 0) {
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
     * by quake_mount_watch.sh inside the NDK chroot; /tmp/miragem fallback.
     * In the NDK chroot wait up to ~3s for the watcher mount to appear so
     * logs/frames/config land in the host-visible /tmp/miragem. */
    char logdir[512] = "/tmp/miragem";
    FILE *lf = NULL;
    int ndk_chroot = (access("/pkg_", F_OK) == 0);
    for (int tries = 0; tries < (ndk_chroot ? 30 : 1); tries++) {
        char p[768];
        snprintf(p, sizeof(p), "/media/miragem/quake.log");
        lf = fopen(p, "a");
        if (lf) { snprintf(logdir, sizeof(logdir), "%s", "/media/miragem"); break; }
        if (tries == 0) ensure_dir("/media/miragem", 0777);
        usleep(100000);
    }
    if (!lf) {
        const char *cands[] = { "/tmp/miragem", "/tmp", NULL };
        for (int i = 0; cands[i]; i++) {
            char p[768];
            snprintf(p, sizeof(p), "%s/quake.log", cands[i]);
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
    path_join(userdir, sizeof(userdir), logdir, "quake-home");
    ensure_dir(userdir, 0777);
    char id1dir[700];
    path_join(id1dir, sizeof(id1dir), userdir, "id1");
    ensure_dir(id1dir, 0777);

    char basedir[640], ldpath[1600], helper[640], libdfb[640], engine[640];
    const char *env_basedir = getenv("TYRQUAKE_BASEDIR");
    if (env_basedir && env_basedir[0])
        snprintf(basedir, sizeof(basedir), "%s", env_basedir);
    else
        path_join(basedir, sizeof(basedir), appdir, "data");
    snprintf(ldpath, sizeof(ldpath), "%s:%s/lib:%s/libDfb:/lib:/usr/lib",
             bindir, appdir, appdir);
    path_join(helper, sizeof(helper), bindir, "roku_display_helper");
    path_join(libdfb, sizeof(libdfb), appdir, "libDfb");
    path_join(engine, sizeof(engine), bindir, "quake");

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
    setenv("TYRQUAKE_USERDIR", userdir, 1);
    setenv("TYRQUAKE_BASEDIR", basedir, 1);

    if (chdir(userdir) != 0) { /* non-fatal, absolute paths are used */ }

    printf("QUAKE_LAUNCHER_START pid=%d uid=%d appdir=%s basedir=%s userdir=%s logdir=%s\n",
           (int)getpid(), (int)getuid(), appdir, basedir, userdir, logdir);
    printf("QUAKE_LAUNCHER_ENV helper=%s libDfb=%s ld=%s\n",
           helper, libdfb, ldpath);
    fflush(stdout);

    if (access(engine, X_OK) != 0) {
        fprintf(stderr, "QUAKE_LAUNCHER_ERR engine not executable: %s (%s)\n",
                engine, strerror(errno));
        return 127;
    }

    char *args[64];
    int n = 0;
    args[n++] = "quake";
    args[n++] = "-basedir";
    args[n++] = basedir;
    args[n++] = "-condebug"; /* writes qconsole.log in the writable userdir */
    for (int i = 1; i < argc && n < 61; i++)
        args[n++] = argv[i];
    args[n] = NULL;

    execv(engine, args);
    fprintf(stderr, "QUAKE_LAUNCHER_ERR execv %s: %s\n", engine, strerror(errno));
    return 127;
}
