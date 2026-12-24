/* privacy_core.c - Miragem Privacy native ELF core (C99/POSIX).
 *
 * Functional parity with miragem-privacy/privacy.sh, plus strict boot config,
 * root-owned binary validation and ELF status fields. No shell is used to run
 * external commands: all argv arrays are fixed or built from whitelisted data.
 * Never writes flash/MTD/U-Boot; never unmounts the global LinkDB overlay.
 */
#define _GNU_SOURCE
#include "privacy.h"

#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static char g_root[512];
static char g_real_db[PATH_MAX + 64];
static int g_real_ready;

static const char *DOMAINS[] = {
    "logs.roku.com",
    "liberty.logs.roku.com",
    "scribe.logs.roku.com",
    "sw-update.cs.roku.com",
    "update.roku.com",
    "component-cdn.cs.roku.com",
    "lat-services.api.data.roku.com",
    "i.ads.roku.com",
    "identity.ads.roku.com",
    "liberty.cores.roku.com",
    "giga.cores.roku.com",
    "voice.roku.com",
    "voice-service.voice.roku.com",
    "hints.voice.roku.com",
    "wakeword4.cti.roku.com",
    "samples.voice.cti.roku.com"
};
#define N_DOMAINS ((int)(sizeof(DOMAINS) / sizeof(DOMAINS[0])))

static const char *PATTERNS[] = {
    "logs.roku.com",
    "sw-update.cs.roku.com",
    "update.roku.com",
    "component-cdn.cs.roku.com",
    "lat-services.api.data.roku.com",
    "ads.roku.com",
    "cores.roku.com",
    "voice.roku.com",
    "wakeword4.cti.roku.com",
    "samples.voice.cti.roku.com"
};
#define N_PATTERNS ((int)(sizeof(PATTERNS) / sizeof(PATTERNS[0])))

static const char *LINKDB_VARS[][2] = {
    { "ACR/Enabled", "false" },
    { "ACR/Authorize", "false" },
    { "ACR/AutoSuggestEnabled", "false" },
    { "ACR/Backoff", "false" },
    { "ACR/DAI/Enabled", "false" },
    { "ACR/DAI/Authorize", "false" },
    { "AdIdTrackingDisabled", "true" },
    { "IsOptOutVoice", "true" },
    { "HbbTVDoNotTrack", "true" },
    { "Bluetooth/AutoUpdate", "false" },
    { "Bluetooth/AuxDataAutoUpdate", "false" }
};
#define N_LINKDB_VARS ((int)(sizeof(LINKDB_VARS) / sizeof(LINKDB_VARS[0])))

static const char *RETURN_NETS4[] = {
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
    "169.254.0.0/16", "224.0.0.0/4", "255.255.255.255/32"
};
#define N_RETURN_NETS4 ((int)(sizeof(RETURN_NETS4) / sizeof(RETURN_NETS4[0])))
static const char *RETURN_NETS6[] = { "::1/128", "fe80::/10", "fc00::/7", "ff00::/8" };
#define N_RETURN_NETS6 ((int)(sizeof(RETURN_NETS6) / sizeof(RETURN_NETS6[0])))

void privacy_init_root(void)
{
    g_root[0] = 0;
#ifdef PRIVACY_TEST_BUILD
    const char *r = getenv("MIRAGEM_PRIVACY_TEST_ROOT");
    if (r && r[0] == '/') {
        snprintf(g_root, sizeof g_root, "%s", r);
        size_t n = strlen(g_root);
        while (n > 1 && g_root[n - 1] == '/') g_root[--n] = 0;
    }
#else
    setenv("PATH", "/usr/sbin:/usr/bin:/sbin:/bin", 1);
#endif
}

const char *privacy_path(const char *abs, char *buf, size_t n)
{
    if (!buf || n == 0) return "";
    if (abs && abs[0] == '/') snprintf(buf, n, "%s%s", g_root, abs);
    else snprintf(buf, n, "%s", abs ? abs : "");
    return buf;
}

static uid_t expected_uid(void)
{
#ifdef PRIVACY_TEST_BUILD
    return getuid();
#else
    return 0;
#endif
}

static gid_t expected_gid(void)
{
#ifdef PRIVACY_TEST_BUILD
    return getgid();
#else
    return 0;
#endif
}

/* ---------------------------------------------------------------- util */

static int mkdir_p(const char *path, mode_t mode)
{
    char tmp[PATH_MAX];
    if (!path || !path[0]) return -1;
    snprintf(tmp, sizeof tmp, "%s", path);
    size_t n = strlen(tmp);
    while (n > 1 && tmp[n - 1] == '/') tmp[--n] = 0;
    for (char *p = tmp + 1; *p; p++) {
        if (*p == '/') {
            *p = 0;
            if (mkdir(tmp, mode) != 0 && errno != EEXIST) return -1;
            *p = '/';
        }
    }
    if (mkdir(tmp, mode) != 0 && errno != EEXIST) return -1;
    return 0;
}

static int mkdir_rp(const char *abs, mode_t mode)
{
    char p[PATH_MAX];
    return mkdir_p(privacy_path(abs, p, sizeof p), mode);
}

static char *read_file_max(const char *path, size_t max, size_t *out_len)
{
    int fd = open(path, O_RDONLY);
    if (fd < 0) return NULL;
    struct stat st;
    if (fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_size > (off_t)max) {
        close(fd);
        return NULL;
    }
    size_t cap = 4096, len = 0;
    char *buf = malloc(cap + 1);
    if (!buf) { close(fd); return NULL; }
    for (;;) {
        if (len >= max) { free(buf); close(fd); return NULL; }
        if (len + 2048 > cap) {
            size_t nc = cap * 2;
            if (nc > max + 1) nc = max + 1;
            char *nb = realloc(buf, nc + 1);
            if (!nb) { free(buf); close(fd); return NULL; }
            buf = nb; cap = nc;
        }
        ssize_t r = read(fd, buf + len, (cap - len) > 2048 ? 2048 : cap - len);
        if (r < 0) {
            if (errno == EINTR) continue;
            free(buf); close(fd); return NULL;
        }
        if (r == 0) break;
        len += (size_t)r;
        if (len > max) { free(buf); close(fd); return NULL; }
    }
    close(fd);
    buf[len] = 0;
    if (out_len) *out_len = len;
    return buf;
}

static char *read_file_abs(const char *abs, size_t max, size_t *len)
{
    char p[PATH_MAX];
    return read_file_max(privacy_path(abs, p, sizeof p), max, len);
}

static void trim_ws(char *s)
{
    if (!s) return;
    size_t n = strlen(s);
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r' || s[n - 1] == ' ' || s[n - 1] == '\t')) s[--n] = 0;
    size_t i = 0;
    while (s[i] == ' ' || s[i] == '\t' || s[i] == '\r') i++;
    if (i) memmove(s, s + i, strlen(s + i) + 1);
}

static int mkdir_run(void)
{
    return mkdir_rp(PATH_RUN_DIR, 0755);
}

static void log_msg(const char *fmt, ...)
{
    char p[PATH_MAX];
    mkdir_run();
    privacy_path(PATH_RUN_DIR "/privacy.log", p, sizeof p);
    int fd = open(p, O_WRONLY | O_CREAT | O_APPEND, 0644);
    if (fd < 0) return;
    time_t t = time(NULL);
    struct tm tm;
    localtime_r(&t, &tm);
    char ts[32];
    strftime(ts, sizeof ts, "%Y-%m-%d %H:%M:%S", &tm);
    char line[1024];
    int n = snprintf(line, sizeof line, "[%s] ", ts);
    va_list ap;
    va_start(ap, fmt);
    if (n > 0 && (size_t)n < sizeof line) vsnprintf(line + n, sizeof line - (size_t)n, fmt, ap);
    va_end(ap);
    size_t l = strlen(line);
    if (l + 2 < sizeof line) { line[l++] = '\n'; line[l] = 0; }
    (void)write(fd, line, l);
    close(fd);
}

/* -------------------------------------------------------------- buffer */

typedef struct { char *s; size_t len, cap; } sbuf;

static void sb_init(sbuf *b) { b->cap = 512; b->len = 0; b->s = malloc(b->cap); if (b->s) b->s[0] = 0; }
static void sb_free(sbuf *b) { free(b->s); b->s = NULL; b->len = b->cap = 0; }
static void sb_reserve(sbuf *b, size_t extra)
{
    if (!b->s) return;
    if (b->len + extra + 1 <= b->cap) return;
    size_t nc = b->cap ? b->cap : 256;
    while (nc < b->len + extra + 1) nc *= 2;
    char *ns = realloc(b->s, nc);
    if (!ns) return;
    b->s = ns; b->cap = nc;
}
static void sb_addf(sbuf *b, const char *fmt, ...)
{
    if (!b || !b->s) return;
    va_list ap, ap2;
    va_start(ap, fmt);
    va_copy(ap2, ap);
    int n = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (n <= 0) { va_end(ap2); return; }
    sb_reserve(b, (size_t)n);
    vsnprintf(b->s + b->len, b->cap - b->len, fmt, ap2);
    va_end(ap2);
    b->len += (size_t)n;
}

int privacy_json_escape(const char *in, char *out, size_t outn)
{
    if (!out || outn == 0) return -1;
    size_t o = 0;
    if (!in) in = "";
    for (const unsigned char *p = (const unsigned char *)in; *p; p++) {
        unsigned char c = *p;
        if (c == '\\' || c == '"') {
            if (o + 2 >= outn) { out[o] = 0; return -1; }
            out[o++] = '\\'; out[o++] = (char)c;
        } else if (c == '\n' || c == '\r' || c == '\t') {
            if (o + 2 >= outn) { out[o] = 0; return -1; }
            out[o++] = ' ';
        } else if (c < 0x20 || c == 0x7f) {
            if (o + 2 >= outn) { out[o] = 0; return -1; }
            out[o++] = ' ';
        } else {
            if (o + 2 >= outn) { out[o] = 0; return -1; }
            out[o++] = (char)c;
        }
    }
    out[o] = 0;
    return 0;
}

/* ------------------------------------------------------------ commands */

/* Runs argv[0] (via execvp) with stdin/stderr=/dev/null. If out != NULL,
 * captures stdout up to outn-1 bytes. Returns exit code, 127 if exec failed,
 * -1 on fork/pipe error, 124 on timeout. */
static int run_cmd_timeout(char *const argv[], char *out, size_t outn, int timeout_ms)
{
    int pfd[2] = { -1, -1 };
    int want = out && outn > 0;
    if (want && pipe(pfd) != 0) return -1;
    pid_t pid = fork();
    if (pid < 0) {
        if (want) { close(pfd[0]); close(pfd[1]); }
        return -1;
    }
    if (pid == 0) {
        int dn = open("/dev/null", O_RDWR);
        if (dn >= 0) {
            dup2(dn, 0);
            dup2(dn, 2);
            if (!want) dup2(dn, 1);
            if (dn > 2) close(dn);
        }
        if (want) {
            close(pfd[0]);
            dup2(pfd[1], 1);
            close(pfd[1]);
        }
        execvp(argv[0], argv);
        _exit(127);
    }
    if (want) close(pfd[1]);
    size_t o = 0;
    if (out && outn) out[0] = 0;
    int timed_out = 0;
    struct timespec t0, now;
    clock_gettime(CLOCK_MONOTONIC, &t0);
    if (want) {
        char buf[2048];
        for (;;) {
            int elapsed = 0;
            clock_gettime(CLOCK_MONOTONIC, &now);
            elapsed = (int)((now.tv_sec - t0.tv_sec) * 1000 + (now.tv_nsec - t0.tv_nsec) / 1000000);
            int left = timeout_ms > 0 ? timeout_ms - elapsed : 1000;
            if (left <= 0) { timed_out = 1; break; }
            struct pollfd pf = { .fd = pfd[0], .events = POLLIN | POLLHUP };
            int pr = poll(&pf, 1, left > 1000 ? 1000 : left);
            if (pr < 0) { if (errno == EINTR) continue; break; }
            if (pr == 0) continue;
            ssize_t r = read(pfd[0], buf, sizeof buf);
            if (r < 0) { if (errno == EINTR) continue; break; }
            if (r == 0) break;
            if (o + 1 < outn) {
                size_t take = (size_t)r;
                if (o + take > outn - 1) take = outn - 1 - o;
                memcpy(out + o, buf, take);
                o += take;
            }
        }
        out[o] = 0;
        close(pfd[0]);
    }
    int status = 0;
    int rc = 0;
    for (;;) {
        pid_t w = waitpid(pid, &status, WNOHANG);
        if (w == pid) {
            if (WIFEXITED(status)) rc = WEXITSTATUS(status);
            else if (WIFSIGNALED(status)) rc = 128 + WTERMSIG(status);
            else rc = 1;
            break;
        }
        if (w < 0) { rc = -1; break; }
        clock_gettime(CLOCK_MONOTONIC, &now);
        int elapsed = (int)((now.tv_sec - t0.tv_sec) * 1000 + (now.tv_nsec - t0.tv_nsec) / 1000000);
        if (timeout_ms > 0 && elapsed >= timeout_ms) { timed_out = 1; break; }
        usleep(10000);
    }
    if (timed_out) {
        kill(pid, SIGKILL);
        waitpid(pid, &status, 0);
        return 124;
    }
    return rc;
}

static int run_quiet(char *const argv[])
{
    return run_cmd_timeout(argv, NULL, 0, 15000);
}

static int run_capture(char *const argv[], char *out, size_t outn, int timeout_ms)
{
    return run_cmd_timeout(argv, out, outn, timeout_ms);
}

/* ------------------------------------------------------------- mountinfo */

/* Returns last mountinfo entry for mountpoint mp. */
static int mount_entry(const char *mp, char *line_out, size_t line_n,
                       char *fstype, size_t fstype_n, char *source, size_t source_n)
{
    char p[PATH_MAX];
    char *txt = read_file_abs("/proc/self/mountinfo", 512 * 1024, NULL);
    if (!txt) return 0;
    int found = 0;
    char *save = NULL;
    for (char *line = strtok_r(txt, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
        char copy[4096];
        snprintf(copy, sizeof copy, "%s", line);
        char *tok_save = NULL;
        int idx = 0, after_dash = 0;
        char *mp_tok = NULL, *ft = NULL, *src = NULL;
        for (char *tok = strtok_r(copy, " \t", &tok_save); tok; tok = strtok_r(NULL, " \t", &tok_save), idx++) {
            if (!after_dash) {
                if (idx == 4) mp_tok = tok;
                if (idx >= 4 && strcmp(tok, "-") == 0) after_dash = 1;
            } else {
                if (!ft) ft = tok;
                else if (!src) src = tok;
            }
        }
        if (mp_tok && strcmp(mp_tok, mp) == 0) {
            found = 1;
            if (line_out && line_n) snprintf(line_out, line_n, "%s", line);
            if (fstype && fstype_n) snprintf(fstype, fstype_n, "%s", ft ? ft : "");
            if (source && source_n) snprintf(source, source_n, "%s", src ? src : "");
        }
    }
    free(txt);
    (void)p;
    return found;
}

static int is_mounted_at(const char *mp)
{
    return mount_entry(mp, NULL, 0, NULL, 0, NULL, 0);
}

static int is_ours_mount(const char *mp)
{
    char line[4096], ft[64], src[512];
    if (!mount_entry(mp, line, sizeof line, ft, sizeof ft, src, sizeof src)) return 0;
    return strcmp(ft, "tmpfs") == 0 && strstr(line, "/privacy/hosts") != NULL;
}

static int is_yaffs_alias(const char *mp)
{
    char line[4096], ft[64], src[512];
    if (!mount_entry(mp, line, sizeof line, ft, sizeof ft, src, sizeof src)) return 0;
    return strncmp(ft, "yaffs", 5) == 0 && strstr(src, "/dev/mtdblock3") != NULL;
}

static int same_file(const char *a, const char *b)
{
    struct stat sa, sb;
    if (stat(a, &sa) != 0 || stat(b, &sb) != 0) return 0;
    return sa.st_dev == sb.st_dev && sa.st_ino == sb.st_ino;
}

/* -------------------------------------------------------------- helpers */

static int is_root_now(void)
{
#ifdef PRIVACY_TEST_BUILD
    if (g_root[0]) return 1;
#endif
    return getuid() == 0;
}

static int read_int_file_abs(const char *abs, int *val)
{
    size_t len = 0;
    char *s = read_file_abs(abs, 4096, &len);
    if (!s) return -1;
    trim_ws(s);
    char *end = NULL;
    long v = strtol(s, &end, 10);
    if (end == s) { free(s); return -1; }
    free(s);
    *val = (int)v;
    return 0;
}

int privacy_is_root(void) { return is_root_now(); }

int privacy_superroot_ok(void)
{
    int ft = -1, lk = -1;
    if (read_int_file_abs("/proc/sys/kernel/grsecurity/chroot_findtask", &ft) != 0) return 0;
    if (read_int_file_abs("/proc/sys/kernel/grsecurity/grsec_lock", &lk) != 0) return 0;
    return ft == 0 && lk == 0;
}

int privacy_read_enabled_file(void)
{
    size_t len = 0;
    char *s = read_file_abs(PATH_ENABLED_FILE, 1024, &len);
    if (!s) return -1;
    trim_ws(s);
    int r = -1;
    if (strcmp(s, "1") == 0) r = 1;
    else if (strcmp(s, "0") == 0) r = 0;
    free(s);
    return r;
}

static void write_enabled_if_no_config(int v)
{
    char cp[PATH_MAX];
    privacy_path(PATH_CONFIG, cp, sizeof cp);
    struct stat st;
    if (lstat(cp, &st) == 0) return;
    char p[PATH_MAX];
    privacy_path(PATH_ENABLED_FILE, p, sizeof p);
    mkdir_rp(PATH_STATE_DIR, 0755);
    int fd = open(p, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return;
    const char *s = v ? "1\n" : "0\n";
    (void)write(fd, s, strlen(s));
    close(fd);
    chmod(p, 0644);
}

/* ------------------------------------------------------- config/allowlist */

int privacy_parse_config_text(const char *text, int *enabled, char *err, size_t errn)
{
    if (err && errn) err[0] = 0;
    if (enabled) *enabled = 0;
    if (!text) return 1;
    int active = 0;
    char *copy = strdup(text);
    if (!copy) return 0;
    char *save = NULL;
    int ok = 1;
    for (char *line = strtok_r(copy, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
        char ln[600];
        snprintf(ln, sizeof ln, "%s", line);
        size_t l = strlen(ln);
        while (l > 0 && (ln[l - 1] == '\r' || ln[l - 1] == ' ' || ln[l - 1] == '\t')) ln[--l] = 0;
        char *p = ln;
        while (*p == ' ' || *p == '\t') p++;
        if (!*p || *p == '#') continue;
        if (strcmp(p, PRIVACY_BOOT_LINE) != 0) {
            ok = 0;
            if (err && errn) snprintf(err, errn, "linha invalida ou fora da allowlist");
            break;
        }
        active++;
        if (active > 1) {
            ok = 0;
            if (err && errn) snprintf(err, errn, "linha miragemprivacy duplicada");
            break;
        }
    }
    free(copy);
    if (ok && enabled) *enabled = active;
    return ok;
}

int privacy_validate_elf_binary(const char *path, char *err, size_t errn)
{
    if (err && errn) err[0] = 0;
    struct stat st;
    if (lstat(path, &st) != 0) {
        if (err && errn) snprintf(err, errn, "binario ausente");
        return 0;
    }
    if (!S_ISREG(st.st_mode) || S_ISLNK(st.st_mode)) {
        if (err && errn) snprintf(err, errn, "binario nao e arquivo regular");
        return 0;
    }
    if (st.st_uid != expected_uid() || st.st_gid != expected_gid()) {
        if (err && errn) snprintf(err, errn, "binario owner invalido (exige root:root)");
        return 0;
    }
    if ((st.st_mode & 07777) != 0755) {
        if (err && errn) snprintf(err, errn, "binario modo invalido (exige 0755)");
        return 0;
    }
    if (st.st_size < 52 || st.st_size > 16 * 1024 * 1024) {
        if (err && errn) snprintf(err, errn, "binario tamanho invalido");
        return 0;
    }
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        if (err && errn) snprintf(err, errn, "binario ilegivel");
        return 0;
    }
    unsigned char hdr[52];
    ssize_t r = read(fd, hdr, sizeof hdr);
    if (r != (ssize_t)sizeof hdr || memcmp(hdr, "\x7f""ELF", 4) != 0 || hdr[4] != 1 || hdr[5] != 1) {
        close(fd);
        if (err && errn) snprintf(err, errn, "binario nao e ELF32 little-endian");
        return 0;
    }
    uint16_t e_type = (uint16_t)(hdr[16] | (hdr[17] << 8));
    uint16_t e_machine = (uint16_t)(hdr[18] | (hdr[19] << 8));
    uint32_t e_phoff = (uint32_t)hdr[28] | ((uint32_t)hdr[29] << 8) | ((uint32_t)hdr[30] << 16) | ((uint32_t)hdr[31] << 24);
    uint16_t e_phentsize = (uint16_t)(hdr[42] | (hdr[43] << 8));
    uint16_t e_phnum = (uint16_t)(hdr[44] | (hdr[45] << 8));
    if (e_type != 2 || e_machine != 40 || e_phentsize != 32 || e_phnum == 0 || e_phnum > 64) {
        close(fd);
        if (err && errn) snprintf(err, errn, "binario nao e ELF ARM estatico ET_EXEC");
        return 0;
    }
    for (int i = 0; i < e_phnum; i++) {
        unsigned char ph[32];
        off_t off = (off_t)e_phoff + (off_t)i * e_phentsize;
        if (pread(fd, ph, sizeof ph, off) != (ssize_t)sizeof ph) {
            close(fd);
            if (err && errn) snprintf(err, errn, "program headers invalidos");
            return 0;
        }
        uint32_t p_type = (uint32_t)ph[0] | ((uint32_t)ph[1] << 8) | ((uint32_t)ph[2] << 16) | ((uint32_t)ph[3] << 24);
        if (p_type == 3) { /* PT_INTERP => dinamico */
            close(fd);
            if (err && errn) snprintf(err, errn, "binario ELF dinamico (PT_INTERP)");
            return 0;
        }
    }
    close(fd);
    return 1;
}

static int legacy_enabled_state(void)
{
    char p[PATH_MAX];
    struct stat st;
    privacy_path(PATH_LEGACY_META, p, sizeof p);
    if (stat(p, &st) != 0) return 0;
    size_t len = 0;
    char *meta = read_file_abs(PATH_LEGACY_META, 64 * 1024, &len);
    if (!meta) return 0;
    int meta_on = 1; /* ausencia de enabled= no meta equivale a habilitado */
    char *save = NULL;
    for (char *line = strtok_r(meta, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
        char ln[256];
        snprintf(ln, sizeof ln, "%s", line);
        trim_ws(ln);
        if (strncmp(ln, "enabled=", 8) == 0) {
            meta_on = strcmp(ln + 8, "0") != 0;
            break;
        }
    }
    free(meta);
    if (!meta_on) return 0;
    int ef = privacy_read_enabled_file();
    if (ef == 0) return 0;
    return 1;
}

void privacy_inspect_config(privacy_config_info *ci)
{
    memset(ci, 0, sizeof *ci);
    char cp[PATH_MAX];
    privacy_path(PATH_CONFIG, cp, sizeof cp);
    struct stat st;
    if (lstat(cp, &st) != 0) {
        if (errno == ENOENT) {
            ci->exists = 0;
            ci->valid = 1;
            ci->enabled = 0;
            ci->legacy = legacy_enabled_state();
        } else {
            ci->exists = 0;
            ci->valid = 0;
            snprintf(ci->error, sizeof ci->error, "falha ao inspecionar config: %s", strerror(errno));
        }
    } else {
        ci->exists = 1;
        if (!S_ISREG(st.st_mode) || S_ISLNK(st.st_mode)) {
            ci->valid = 0;
            snprintf(ci->error, sizeof ci->error, "autostart.conf nao e arquivo regular");
        } else if (st.st_uid != expected_uid() || st.st_gid != expected_gid()) {
            ci->valid = 0;
            snprintf(ci->error, sizeof ci->error, "autostart.conf owner invalido (exige root:root)");
        } else if ((st.st_mode & 07777) != 0644) {
            ci->valid = 0;
            snprintf(ci->error, sizeof ci->error, "autostart.conf modo invalido (exige 0644)");
        } else if (st.st_size > 512) {
            ci->valid = 0;
            snprintf(ci->error, sizeof ci->error, "autostart.conf excede 512 bytes");
        } else {
            char *txt = read_file_abs(PATH_CONFIG, 1024, NULL);
            if (!txt) {
                ci->valid = 0;
                snprintf(ci->error, sizeof ci->error, "autostart.conf ilegivel");
            } else {
                int en = 0;
                char perr[220] = "";
                ci->valid = privacy_parse_config_text(txt, &en, perr, sizeof perr);
                ci->enabled = ci->valid ? en : 0;
                if (!ci->valid) snprintf(ci->error, sizeof ci->error, "%s", perr);
                free(txt);
            }
        }
        ci->legacy = 0; /* config existente sempre manda */
    }
    char bp[PATH_MAX];
    privacy_path(PATH_BIN, bp, sizeof bp);
    char berr[220] = "";
    ci->binary_ok = privacy_validate_elf_binary(bp, berr, sizeof berr);
    if (ci->exists && ci->valid && ci->enabled && !ci->binary_ok) {
        size_t l = strlen(ci->error);
        snprintf(ci->error + l, sizeof(ci->error) - l, "%s%s", l ? "; " : "", berr);
    }
}

int privacy_write_autostart(int enabled, char *err, size_t errn)
{
    if (err && errn) err[0] = 0;
    if (!is_root_now()) {
        if (err && errn) snprintf(err, errn, "requer root");
        return -1;
    }
    char dir[PATH_MAX], cp[PATH_MAX];
    mkdir_rp("/nvram/miragem", 0755);
    privacy_path("/nvram/miragem", dir, sizeof dir);
    privacy_path(PATH_CONFIG, cp, sizeof cp);
    char tmp[PATH_MAX + 64];
    snprintf(tmp, sizeof tmp, "%s.tmp.%ld", cp, (long)getpid());
    unlink(tmp);
    int fd = open(tmp, O_WRONLY | O_CREAT | O_EXCL | O_TRUNC, 0600);
    if (fd < 0) {
        if (err && errn) snprintf(err, errn, "falha ao criar tmp config: %s", strerror(errno));
        return -1;
    }
    const char *hdr = "# Miragem autostart v1 - root:root 0644\n";
    if (write(fd, hdr, strlen(hdr)) < 0 ||
        (enabled && write(fd, PRIVACY_BOOT_LINE "\n", strlen(PRIVACY_BOOT_LINE) + 1) < 0)) {
        close(fd); unlink(tmp);
        if (err && errn) snprintf(err, errn, "falha ao escrever config");
        return -1;
    }
    if (fchown(fd, expected_uid(), expected_gid()) != 0 || fchmod(fd, 0644) != 0 || fsync(fd) != 0) {
        close(fd); unlink(tmp);
        if (err && errn) snprintf(err, errn, "falha ao sincronizar config");
        return -1;
    }
    close(fd);
    if (rename(tmp, cp) != 0) {
        unlink(tmp);
        if (err && errn) snprintf(err, errn, "falha ao renomear config");
        return -1;
    }
    int dfd = open(dir, O_RDONLY | O_DIRECTORY);
    if (dfd >= 0) { (void)fsync(dfd); close(dfd); }
    sync();
    return 0;
}

/* -------------------------------------------------------------- LinkDB */

static const char *linkdbedit_path(void)
{
    static char p[PATH_MAX];
    return privacy_path(PATH_LINKDBEDIT, p, sizeof p);
}

static int linkdb_get_from(const char *db, const char *key, char *out, size_t outn)
{
    char *argv[] = { (char *)linkdbedit_path(), (char *)db, "-g", (char *)key, NULL };
    char buf[4096];
    int rc = run_capture(argv, buf, sizeof buf, 10000);
    if (out && outn) {
        snprintf(out, outn, "%s", rc == 0 ? buf : "");
        trim_ws(out);
    }
    return rc;
}

static int linkdb_set_in(const char *db, const char *key, const char *val)
{
    char cur[4096];
    linkdb_get_from(db, key, cur, sizeof cur);
    if (strcmp(cur, val) == 0) return 0;
    char *argv[] = { (char *)linkdbedit_path(), (char *)db, "-s", (char *)key, (char *)val, NULL };
    if (run_quiet(argv) != 0) return -1;
    for (int t = 0; t < 5; t++) {
        linkdb_get_from(db, key, cur, sizeof cur);
        if (strcmp(cur, val) == 0) return 0;
        usleep(100000);
    }
    return -1;
}

static int linkdb_unset_in(const char *db, const char *key, const char *oldval)
{
    if (oldval && oldval[0]) return linkdb_set_in(db, key, oldval);
    char cur[4096];
    linkdb_get_from(db, key, cur, sizeof cur);
    if (!cur[0]) return 0;
    char *argv[] = { (char *)linkdbedit_path(), (char *)db, "-u", (char *)key, NULL };
    (void)run_quiet(argv);
    for (int t = 0; t < 5; t++) {
        linkdb_get_from(db, key, cur, sizeof cur);
        if (!cur[0]) return 0;
        usleep(100000);
    }
    return -1;
}

static void real_db_reset(void)
{
    char p[PATH_MAX];
    privacy_path(PATH_LINKDB, p, sizeof p);
    snprintf(g_real_db, sizeof g_real_db, "%s", p);
    g_real_ready = 0;
}

static int umount_alias_best(const char *mnt)
{
    char bb[PATH_MAX];
    privacy_path("/bin/busybox", bb, sizeof bb);
    char *a1[] = { (char *)bb, "umount", (char *)mnt, NULL };
    if (access(bb, X_OK) == 0) {
        if (run_quiet(a1) != 0) {
            char *a2[] = { (char *)bb, "umount", "-l", (char *)mnt, NULL };
            (void)run_quiet(a2);
        }
    } else {
        char *b1[] = { "umount", (char *)mnt, NULL };
        if (run_quiet(b1) != 0) {
            char *b2[] = { "umount", "-l", (char *)mnt, NULL };
            (void)run_quiet(b2);
        }
    }
    return is_mounted_at(mnt) ? -1 : 0;
}

static int real_db_begin(void)
{
    real_db_reset();
    char linkdb[PATH_MAX], realmnt[PATH_MAX];
    privacy_path(PATH_LINKDB, linkdb, sizeof linkdb);
    privacy_path(PATH_REAL_MNT, realmnt, sizeof realmnt - 32);
    if (!is_mounted_at(linkdb)) {
        if (access(linkdb, F_OK) == 0) {
            snprintf(g_real_db, sizeof g_real_db, "%s", linkdb);
            g_real_ready = 1;
            return 0;
        }
        log_msg("LinkDB real ausente em %s", linkdb);
        return -1;
    }
    if (is_mounted_at(realmnt)) {
        if (is_yaffs_alias(realmnt)) {
            snprintf(g_real_db, sizeof g_real_db, "%s/system.conf.db", realmnt);
            g_real_ready = 1;
            return 0;
        }
        log_msg("alias %s ocupado por mount inesperado; nao usando", realmnt);
        return -1;
    }
    if (mkdir_p(realmnt, 0755) != 0) {
        log_msg("nao criei %s", realmnt);
        return -1;
    }
    char bb[PATH_MAX], nvram[PATH_MAX];
    privacy_path("/bin/busybox", bb, sizeof bb);
    privacy_path("/nvram", nvram, sizeof nvram);
    int mrc;
    if (access(bb, X_OK) == 0) {
        char *argv[] = { (char *)bb, "mount", "--bind", (char *)nvram, (char *)realmnt, NULL };
        mrc = run_quiet(argv);
    } else {
        char *argv[] = { "mount", "--bind", (char *)nvram, (char *)realmnt, NULL };
        mrc = run_quiet(argv);
    }
    if (mrc != 0) {
        log_msg("mount --bind /nvram %s falhou (superroot ativo?)", realmnt);
        return -1;
    }
    if (!is_yaffs_alias(realmnt)) {
        log_msg("alias %s nao confirmou yaffs /dev/mtdblock3; desmontando", realmnt);
        umount_alias_best(realmnt);
        return -1;
    }
    snprintf(g_real_db, sizeof g_real_db, "%s/system.conf.db", realmnt);
    if (access(g_real_db, F_OK) != 0) {
        log_msg("LinkDB real ausente em %s", g_real_db);
        umount_alias_best(realmnt);
        real_db_reset();
        return -1;
    }
    g_real_ready = 1;
    return 0;
}

static void real_db_end(void)
{
    char realmnt[PATH_MAX];
    privacy_path(PATH_REAL_MNT, realmnt, sizeof realmnt);
    if (is_mounted_at(realmnt) && is_yaffs_alias(realmnt)) {
        if (umount_alias_best(realmnt) != 0) log_msg("nao consegui desmontar alias %s", realmnt);
    }
    real_db_reset();
}

static void real_db_atexit(void) { real_db_end(); }

int privacy_backup_parse_line(const char *line, char *key, size_t keyn, char *val, size_t valn)
{
    if (!line) return 0;
    const char *bar = strchr(line, '|');
    if (!bar || bar == line) return 0;
    size_t kl = (size_t)(bar - line);
    if (kl >= keyn) return 0;
    memcpy(key, line, kl);
    key[kl] = 0;
    snprintf(val, valn, "%s", bar + 1);
    size_t vl = strlen(val);
    while (vl > 0 && (val[vl - 1] == '\n' || val[vl - 1] == '\r')) val[--vl] = 0;
    return 1;
}

static int linkdb_key_index(const char *k)
{
    for (int i = 0; i < N_LINKDB_VARS; i++) if (strcmp(LINKDB_VARS[i][0], k) == 0) return i;
    return -1;
}

int privacy_backup_valid_file(const char *path)
{
    struct stat st;
    if (stat(path, &st) != 0 || st.st_size <= 0 || st.st_size > 256 * 1024) return 0;
    char *txt = read_file_max(path, 256 * 1024, NULL);
    if (!txt) return 0;
    int counts[N_LINKDB_VARS];
    memset(counts, 0, sizeof counts);
    char *save = NULL;
    int ok = 1;
    for (char *line = strtok_r(txt, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
        char ln[1024];
        snprintf(ln, sizeof ln, "%s", line);
        if (!ln[0]) continue;
        char k[256], v[512];
        if (!privacy_backup_parse_line(ln, k, sizeof k, v, sizeof v)) { ok = 0; break; }
        int idx = linkdb_key_index(k);
        if (idx >= 0) counts[idx]++;
    }
    free(txt);
    if (!ok) return 0;
    for (int i = 0; i < N_LINKDB_VARS; i++) if (counts[i] != 1) return 0;
    return 1;
}

static int backup_linkdb(void)
{
    char bp[PATH_MAX], bd[PATH_MAX];
    privacy_path(PATH_LINKDB_BACKUP, bp, sizeof bp);
    privacy_path(PATH_BACKUP_DIR, bd, sizeof bd);
    struct stat st;
    if (stat(bp, &st) == 0) {
        if (privacy_backup_valid_file(bp)) return 0;
        log_msg("backup LinkDB existente invalido/incompleto; preservado sem sobrescrever");
        return -1;
    }
    if (!g_real_ready || access(g_real_db, F_OK) != 0) {
        log_msg("backup LinkDB sem acesso ao DB real");
        return -1;
    }
    if (mkdir_p(bd, 0755) != 0) return -1;
    char tmp[PATH_MAX + 64];
    snprintf(tmp, sizeof tmp, "%s.tmp.%ld", bp, (long)getpid());
    int fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return -1;
    int ok = 1;
    for (int i = 0; i < N_LINKDB_VARS; i++) {
        char val[1024];
        linkdb_get_from(g_real_db, LINKDB_VARS[i][0], val, sizeof val);
        char line[1280];
        int n = snprintf(line, sizeof line, "%s|%s\n", LINKDB_VARS[i][0], val);
        if (n <= 0 || write(fd, line, (size_t)n) != n) { ok = 0; break; }
    }
    if (ok && fsync(fd) != 0) ok = 0;
    close(fd);
    if (!ok) { unlink(tmp); return -1; }
    chmod(tmp, 0644);
    if (rename(tmp, bp) != 0) { unlink(tmp); return -1; }
    return 0;
}

static int linkdb_apply_op(void)
{
    if (access(linkdbedit_path(), X_OK) != 0) {
        log_msg("linkdbedit ausente");
        return -1;
    }
    if (real_db_begin() != 0) {
        log_msg("LinkDB real indisponivel no apply");
        return -1;
    }
    if (backup_linkdb() != 0) {
        log_msg("backup LinkDB falhou; apply abortado sem alterar chaves");
        real_db_end();
        return -1;
    }
    char linkdb[PATH_MAX];
    privacy_path(PATH_LINKDB, linkdb, sizeof linkdb);
    int rc = 0;
    int overlay_same = same_file(g_real_db, linkdb);
    int overlay_exists = access(linkdb, F_OK) == 0;
    for (int i = 0; i < N_LINKDB_VARS; i++) {
        const char *k = LINKDB_VARS[i][0], *v = LINKDB_VARS[i][1];
        if (linkdb_set_in(g_real_db, k, v) != 0) {
            log_msg("LinkDB real falhou %s=%s", k, v);
            rc = -1;
        }
        if (!overlay_same && overlay_exists) {
            if (linkdb_set_in(linkdb, k, v) != 0) {
                log_msg("LinkDB overlay falhou %s=%s", k, v);
                rc = -1;
            }
        }
    }
    real_db_end();
    return rc;
}

static int linkdb_restore_op(void)
{
    if (access(linkdbedit_path(), X_OK) != 0) return -1;
    char bp[PATH_MAX];
    privacy_path(PATH_LINKDB_BACKUP, bp, sizeof bp);
    if (access(bp, F_OK) != 0) return 0;
    if (!privacy_backup_valid_file(bp)) {
        log_msg("backup LinkDB invalido; restore abortado (backup preservado)");
        return -1;
    }
    if (real_db_begin() != 0) {
        log_msg("LinkDB real indisponivel no restore");
        return -1;
    }
    char *txt = read_file_max(bp, 256 * 1024, NULL);
    if (!txt) { real_db_end(); return -1; }
    char linkdb[PATH_MAX];
    privacy_path(PATH_LINKDB, linkdb, sizeof linkdb);
    int rc = 0;
    int overlay_same = same_file(g_real_db, linkdb);
    int overlay_exists = access(linkdb, F_OK) == 0;
    char *save = NULL;
    for (char *line = strtok_r(txt, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
        char ln[1024], k[256], v[512];
        snprintf(ln, sizeof ln, "%s", line);
        if (!ln[0]) continue;
        if (!privacy_backup_parse_line(ln, k, sizeof k, v, sizeof v)) { rc = -1; continue; }
        if (linkdb_unset_in(g_real_db, k, v) != 0) {
            log_msg("LinkDB real restore falhou %s=%s", k, v);
            rc = -1;
        }
        if (!overlay_same && overlay_exists) {
            if (linkdb_unset_in(linkdb, k, v) != 0) {
                log_msg("LinkDB overlay restore falhou %s=%s", k, v);
                rc = -1;
            }
        }
    }
    free(txt);
    real_db_end();
    if (rc == 0) unlink(bp);
    return rc;
}

static void linkdb_matches(privacy_linkdb_result *r)
{
    memset(r, 0, sizeof *r);
    r->total = N_LINKDB_VARS;
    if (access(linkdbedit_path(), X_OK) != 0) return;
    char linkdb[PATH_MAX];
    privacy_path(PATH_LINKDB, linkdb, sizeof linkdb);
    r->real_access = (g_real_ready && access(g_real_db, F_OK) == 0) ? 1 : 0;
    int same = 0;
    if (r->real_access) same = same_file(g_real_db, linkdb);
    for (int i = 0; i < N_LINKDB_VARS; i++) {
        const char *k = LINKDB_VARS[i][0], *v = LINKDB_VARS[i][1];
        char cur[1024];
        int mo = 0, mr = 0;
        linkdb_get_from(linkdb, k, cur, sizeof cur);
        if (strcmp(cur, v) == 0) { mo = 1; r->overlay_matched++; }
        if (r->real_access) {
            if (same) mr = mo;
            else {
                linkdb_get_from(g_real_db, k, cur, sizeof cur);
                mr = strcmp(cur, v) == 0;
            }
            if (mr) r->real_matched++;
        }
        if (mo && mr) r->both++;
    }
    r->overlay_ok = (r->overlay_matched == r->total && r->total > 0);
    r->real_ok = (r->real_access && r->real_matched == r->total && r->total > 0);
}

/* ------------------------------------------------------------ firewall */

static int ipt_quiet(const char *bin, ...)
{
    const char *args[32];
    int n = 0;
    args[n++] = bin;
    va_list ap;
    va_start(ap, bin);
    while (n < 31) {
        const char *a = va_arg(ap, const char *);
        if (!a) break;
        args[n++] = a;
    }
    va_end(ap);
    args[n] = NULL;
    return run_quiet((char *const *)args);
}

static int ipt_capture(const char *bin, char *out, size_t outn, ...)
{
    const char *args[32];
    int n = 0;
    args[n++] = bin;
    va_list ap;
    va_start(ap, outn);
    while (n < 31) {
        const char *a = va_arg(ap, const char *);
        if (!a) break;
        args[n++] = a;
    }
    va_end(ap);
    args[n] = NULL;
    return run_capture((char *const *)args, out, outn, 15000);
}

static const char *sbin_ok(const char *bin)
{
    /* Linhas do script usam nomes fixos; aqui tambem sao fixos. */
    return bin;
}

static int ipt_family_supported(const char *bin)
{
    return ipt_quiet(sbin_ok(bin), "-t", "filter", "-L", "-n", NULL, NULL, NULL, NULL, NULL) == 0;
}

static int ipt_chain_exists(const char *bin, const char *chain)
{
    return ipt_quiet(bin, "-S", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL) == 0;
}

static int ipt_jump_exists(const char *bin, const char *chain)
{
    return ipt_quiet(bin, "-C", "OUTPUT", "-j", chain, NULL, NULL, NULL, NULL, NULL) == 0;
}

static int ipt_rules_count(const char *bin, const char *chain)
{
    char out[32768];
    memset(out, 0, sizeof out);
    if (ipt_capture(bin, out, sizeof out, "-S", chain, NULL, NULL, NULL, NULL) != 0) return 0;
    int c = 0;
    char *save = NULL;
    for (char *line = strtok_r(out, "\n", &save); line; line = strtok_r(NULL, "\n", &save))
        if (strncmp(line, "-A ", 3) == 0) c++;
    return c;
}

static int ipt_has_string_rules(const char *bin, const char *chain)
{
    char out[32768];
    memset(out, 0, sizeof out);
    if (ipt_capture(bin, out, sizeof out, "-S", chain, NULL, NULL, NULL, NULL) != 0) return 0;
    return strstr(out, "-m string") != NULL;
}

static int ipt_chain_target(const char *bin, const char *chain, const char *needle)
{
    char out[32768];
    memset(out, 0, sizeof out);
    if (ipt_capture(bin, out, sizeof out, "-S", chain, NULL, NULL, NULL, NULL) != 0) return 0;
    return strstr(out, needle) != NULL;
}

static unsigned long long ipt_hits(const char *bin, const char *chain)
{
    char out[65536];
    memset(out, 0, sizeof out);
    if (ipt_capture(bin, out, sizeof out, "-L", chain, "-n", "-v", "-x", NULL) != 0) return 0;
    unsigned long long sum = 0;
    char *save = NULL;
    int ln = 0;
    for (char *line = strtok_r(out, "\n", &save); line; line = strtok_r(NULL, "\n", &save), ln++) {
        if (ln <= 1) continue;
        if (strstr(line, "127.0.0.2")) continue;
        char copy[1024];
        snprintf(copy, sizeof copy, "%s", line);
        char *ts = NULL;
        char *pkts = strtok_r(copy, " \t", &ts);
        char *bytes = strtok_r(NULL, " \t", &ts);
        char *target = strtok_r(NULL, " \t", &ts);
        (void)bytes;
        if (!pkts || !target) continue;
        int digits = 1;
        for (char *p = pkts; *p; p++) if (!isdigit((unsigned char)*p)) { digits = 0; break; }
        if (!digits) continue;
        if (strcmp(target, "REJECT") == 0 || strcmp(target, "DROP") == 0)
            sum += strtoull(pkts, NULL, 10);
    }
    return sum;
}

static void ipt_remove_one(const char *bin, const char *chain)
{
    if (!ipt_family_supported(bin)) return;
    for (int i = 0; i < 8; i++) {
        if (ipt_quiet(bin, "-D", "OUTPUT", "-j", chain, NULL, NULL, NULL, NULL, NULL) != 0) break;
    }
    (void)ipt_quiet(bin, "-F", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
    (void)ipt_quiet(bin, "-X", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
}

static int ipt_apply_one(const char *bin, const char *chain, int is_v6)
{
    if (!ipt_family_supported(bin)) return -1;
    (void)ipt_quiet(bin, "-N", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
    if (ipt_quiet(bin, "-F", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL) != 0) {
        log_msg("%s: falha ao limpar %s", bin, chain);
        return -1;
    }
    int has_string = 0;
    {
        const char *args[] = { bin, "-A", chain, "-p", "tcp", "--dport", "80", "-m", "string",
                               "--algo", "bm", "--string", "miragem-privacy-probe", "-j", "DROP", NULL };
        if (run_quiet((char *const *)args) == 0) has_string = 1;
    }
    if (ipt_quiet(bin, "-F", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL) != 0) {
        log_msg("%s: falha ao limpar probe string %s", bin, chain);
        return -1;
    }
    int use_reject = 0;
    if (ipt_quiet(bin, "-A", chain, "-j", "REJECT", NULL, NULL, NULL, NULL, NULL) == 0) use_reject = 1;
    if (ipt_quiet(bin, "-F", chain, NULL, NULL, NULL, NULL, NULL, NULL, NULL) != 0) {
        log_msg("%s: falha ao limpar probe reject %s", bin, chain);
        return -1;
    }
    const char *reject_tcp = "tcp-reset";
    const char *reject_udp = is_v6 ? "icmp6-port-unreachable" : "icmp-port-unreachable";
    if (!use_reject) log_msg("%s: target REJECT indisponivel; usando DROP", bin);

    if (is_v6 && !has_string) {
        ipt_remove_one(bin, chain);
        log_msg("%s: match string indisponivel; IPv6 pulado (sem bloqueio de payload seguro)", bin);
        return 0;
    }
    if (!has_string) log_msg("%s: match string indisponivel; IPv4 em modo sinkhole_only (hosts/DNS/LinkDB seguem ativos)", bin);

    if (!is_v6) {
        const char *sa[12];
        int sn = 0;
        sa[sn++] = bin; sa[sn++] = "-A"; sa[sn++] = chain;
        sa[sn++] = "-d"; sa[sn++] = "127.0.0.2/32";
        if (use_reject) {
            sa[sn++] = "-j"; sa[sn++] = "REJECT"; sa[sn++] = "--reject-with"; sa[sn++] = reject_udp;
        } else {
            sa[sn++] = "-j"; sa[sn++] = "DROP";
        }
        sa[sn] = NULL;
        if (run_quiet((char *const *)sa) != 0) {
            log_msg("%s: falha regra sinkhole", bin);
            ipt_remove_one(bin, chain);
            return -1;
        }
        for (int i = 0; i < N_RETURN_NETS4; i++) {
            if (ipt_quiet(bin, "-A", chain, "-d", RETURN_NETS4[i], "-j", "RETURN", NULL, NULL, NULL) != 0) {
                log_msg("%s: falha RETURN %s", bin, RETURN_NETS4[i]);
                ipt_remove_one(bin, chain);
                return -1;
            }
        }
    } else {
        for (int i = 0; i < N_RETURN_NETS6; i++) {
            if (ipt_quiet(bin, "-A", chain, "-d", RETURN_NETS6[i], "-j", "RETURN", NULL, NULL, NULL) != 0) {
                log_msg("%s: falha RETURN %s", bin, RETURN_NETS6[i]);
                ipt_remove_one(bin, chain);
                return -1;
            }
        }
    }
    if (has_string) {
        for (int i = 0; i < N_PATTERNS; i++) {
            const char *pat = PATTERNS[i];
            const char *specs[][7] = {
                { "-p", "tcp", "--dport", "80", "-m", "string", pat },
                { "-p", "tcp", "--dport", "443", "-m", "string", pat },
                { "-p", "udp", "--dport", "443", "-m", "string", pat }
            };
            for (int j = 0; j < 3; j++) {
                const char *rw = j == 2 ? reject_udp : reject_tcp;
                const char *args[22];
                int n = 0;
                args[n++] = bin; args[n++] = "-A"; args[n++] = chain;
                args[n++] = specs[j][0]; args[n++] = specs[j][1]; args[n++] = specs[j][2];
                args[n++] = specs[j][3]; args[n++] = specs[j][4]; args[n++] = specs[j][5];
                args[n++] = "string"; /* placeholder replaced below */
                /* Monta explicitamente para manter --algo bm --string <pat> */
                n = 0;
                args[n++] = bin; args[n++] = "-A"; args[n++] = chain;
                args[n++] = specs[j][0]; args[n++] = specs[j][1];
                args[n++] = specs[j][2]; args[n++] = specs[j][3];
                args[n++] = "-m"; args[n++] = "string"; args[n++] = "--algo";
                args[n++] = "bm"; args[n++] = "--string"; args[n++] = pat;
                if (use_reject) {
                    args[n++] = "-j"; args[n++] = "REJECT"; args[n++] = "--reject-with"; args[n++] = rw;
                } else {
                    args[n++] = "-j"; args[n++] = "DROP";
                }
                args[n] = NULL;
                if (run_quiet((char *const *)args) != 0) {
                    log_msg("%s: falha regra %s %s", bin, specs[j][1], pat);
                    ipt_remove_one(bin, chain);
                    return -1;
                }
            }
        }
    }
    if (!ipt_jump_exists(bin, chain)) {
        if (ipt_quiet(bin, "-I", "OUTPUT", "1", "-j", chain, NULL, NULL, NULL, NULL, NULL) != 0) {
            log_msg("%s: falha jump OUTPUT", bin);
            ipt_remove_one(bin, chain);
            return -1;
        }
    }
    return ipt_jump_exists(bin, chain) ? 0 : -1;
}

/* ----------------------------------------------------------- hosts/dns */

static int write_hosts(void)
{
    char run_hosts[PATH_MAX];
    privacy_path(PATH_RUN_HOSTS, run_hosts, sizeof run_hosts);
    if (mkdir_run() != 0) return -1;
    int fd = open(run_hosts, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return -1;
    FILE *f = fdopen(fd, "w");
    if (!f) { close(fd); return -1; }
    fprintf(f, "# Miragem Privacy - sinkhole local (tmpfs/sessao; restore desmonta)\n");
    fprintf(f, "127.0.0.1 localhost localhost.localdomain\n");
    fprintf(f, "::1 localhost ip6-localhost ip6-loopback\n");
    fprintf(f, "fe00::0 ip6-localnet\n");
    fprintf(f, "ff02::1 ip6-allnodes\n");
    fprintf(f, "ff02::2 ip6-allrouters\n");
    for (int i = 0; i < N_DOMAINS; i++) {
        fprintf(f, "127.0.0.2 %s\n", DOMAINS[i]);
        fprintf(f, "::1 %s\n", DOMAINS[i]);
    }
    if (fclose(f) != 0) return -1;
    chmod(run_hosts, 0644);
    return 0;
}

static int bind_file(const char *src, const char *dst)
{
    char sdst[PATH_MAX];
    privacy_path(dst, sdst, sizeof sdst);
    if (is_ours_mount(sdst)) return 0;
    char bb[PATH_MAX];
    privacy_path("/bin/busybox", bb, sizeof bb);
    int rc;
    if (access(bb, X_OK) == 0) {
        char *argv[] = { (char *)bb, "mount", "--bind", (char *)src, (char *)sdst, NULL };
        rc = run_quiet(argv);
    } else {
        char *argv[] = { "mount", "--bind", (char *)src, (char *)sdst, NULL };
        rc = run_quiet(argv);
    }
    if (rc != 0) {
        log_msg("mount --bind %s %s falhou", src, sdst);
        return -1;
    }
    if (!is_ours_mount(sdst)) {
        log_msg("bind %s nao confirmou", sdst);
        return -1;
    }
    return 0;
}

static int unbind_ours(const char *dst_abs)
{
    char dst[PATH_MAX];
    privacy_path(dst_abs, dst, sizeof dst);
    if (!is_ours_mount(dst)) return 0;
    char bb[PATH_MAX];
    privacy_path("/bin/busybox", bb, sizeof bb);
    int rc;
    if (access(bb, X_OK) == 0) {
        char *a1[] = { (char *)bb, "umount", (char *)dst, NULL };
        rc = run_quiet(a1);
        if (rc != 0 || is_ours_mount(dst)) {
            char *a2[] = { (char *)bb, "umount", "-l", (char *)dst, NULL };
            (void)run_quiet(a2);
        }
    } else {
        char *a1[] = { "umount", (char *)dst, NULL };
        rc = run_quiet(a1);
        if (rc != 0 || is_ours_mount(dst)) {
            char *a2[] = { "umount", "-l", (char *)dst, NULL };
            (void)run_quiet(a2);
        }
    }
    /* hosts/dnsmasq podem ter mounts base empilhados por baixo: o sucesso e'
     * o NOSSO bind (tmpfs /privacy/hosts) ter saido do topo, nao o path sumir. */
    if (is_ours_mount(dst)) {
        log_msg("nao consegui desmontar %s", dst);
        return -1;
    }
    return 0;
}

static int find_dnsmasq_pid(void)
{
    char pidfile[PATH_MAX];
    privacy_path(PATH_DNS_PIDFILE, pidfile, sizeof pidfile);
    int pid = 0;
    if (read_int_file_abs(PATH_DNS_PIDFILE, &pid) == 0 && pid > 0) return pid;
    char procp[PATH_MAX];
    privacy_path("/proc", procp, sizeof procp);
    DIR *d = opendir(procp);
    if (!d) return 0;
    struct dirent *e;
    int found = 0;
    while ((e = readdir(d))) {
        if (e->d_name[0] < '0' || e->d_name[0] > '9') continue;
        char pp[PATH_MAX + 300], cb[64];
        snprintf(pp, sizeof pp, "%s/%s/comm", procp, e->d_name);
        int fd = open(pp, O_RDONLY);
        if (fd < 0) continue;
        ssize_t r = read(fd, cb, sizeof cb - 1);
        close(fd);
        if (r <= 0) continue;
        cb[r] = 0;
        trim_ws(cb);
        if (strcmp(cb, "dnsmasq") == 0) { found = atoi(e->d_name); break; }
    }
    closedir(d);
    return found;
}

static int dnsmasq_alive(void) { return find_dnsmasq_pid() > 0; }

static int dnsmasq_hup(void)
{
    int pid = find_dnsmasq_pid();
    if (pid <= 0) return -1;
    kill(pid, SIGHUP);
    usleep(200000);
    return 0;
}

/* --------------------------------------------------------------- status */

static int is_ours_mount_abs(const char *abs)
{
    char p[PATH_MAX];
    privacy_path(abs, p, sizeof p);
    return is_ours_mount(p);
}

int privacy_cmd_status(void)
{
    privacy_config_info ci;
    privacy_inspect_config(&ci);
    int pref_on = 0, pref_off = 0;
    const char *pref = "auto";
    if (ci.exists) {
        if (!ci.valid) pref = "auto";
        else if (ci.enabled) { pref = "on"; pref_on = 1; }
        else { pref = "off"; pref_off = 1; }
    } else {
        int ef = privacy_read_enabled_file();
        if (ef == 1) { pref = "on"; pref_on = 1; }
        else if (ef == 0) { pref = "off"; pref_off = 1; }
        else pref = "auto";
    }
    int sr = privacy_superroot_ok();
    int v4sup = ipt_family_supported("iptables");
    int v6sup = ipt_family_supported("ip6tables");
    int ipt4 = 0, ipt6 = 0;
    int r4 = 0, r6 = 0;
    unsigned long long h4 = 0, h6 = 0;
    if (v4sup && ipt_chain_exists("iptables", PATH_CHAIN) && ipt_jump_exists("iptables", PATH_CHAIN)) {
        r4 = ipt_rules_count("iptables", PATH_CHAIN);
        h4 = ipt_hits("iptables", PATH_CHAIN);
        if (r4 > 0) ipt4 = 1;
    }
    if (v6sup && ipt_chain_exists("ip6tables", PATH_CHAIN6) && ipt_jump_exists("ip6tables", PATH_CHAIN6)) {
        r6 = ipt_rules_count("ip6tables", PATH_CHAIN6);
        h6 = ipt_hits("ip6tables", PATH_CHAIN6);
        if (r6 > 0) ipt6 = 1;
    }
    const char *fw_mode = "inactive";
    int fw_payload = 0;
    const char *fw_target = "none";
    if (ipt4) {
        if (ipt_has_string_rules("iptables", PATH_CHAIN)) { fw_mode = "payload"; fw_payload = 1; }
        else fw_mode = "sinkhole_only";
        if (ipt_chain_target("iptables", PATH_CHAIN, "-j REJECT")) fw_target = "reject";
        else if (ipt_chain_target("iptables", PATH_CHAIN, "-j DROP")) fw_target = "drop";
    }
    int lim_fwpayload = (strcmp(fw_mode, "sinkhole_only") == 0);
    int lim_v6unavail = !v6sup;
    int lim_v6notapplied = (v6sup && ipt4 && !ipt6);
    int limited = lim_fwpayload || lim_v6unavail || lim_v6notapplied;

    int sh = is_ours_mount_abs(PATH_SYS_HOSTS);
    int dh = is_ours_mount_abs(PATH_DNS_HOSTS);
    int dm = dnsmasq_alive();

    privacy_linkdb_result lr;
    memset(&lr, 0, sizeof lr);
    if (real_db_begin() == 0) {
        linkdb_matches(&lr);
        real_db_end();
    } else {
        lr.total = N_LINKDB_VARS;
        linkdb_matches(&lr);
    }
    int lb = lr.overlay_ok && lr.real_ok;
    int applied = (ipt4 && sh && dh && dm && lb);
    const char *state = "inactive";
    if (pref_off) state = "disabled";
    else if (applied) state = "active";
    else if (pref_on) state = "partial";
    else state = "inactive";

    int boot_enabled = 0;
    if (ci.exists) boot_enabled = ci.valid && ci.enabled && ci.binary_ok;
    else boot_enabled = ci.legacy;

    sbuf j; sb_init(&j);
    char lim[256] = "";
    if (lim_fwpayload) strncat(lim, "\"firewall_payload_unavailable\"", sizeof lim - strlen(lim) - 1);
    if (lim_v6unavail) {
        if (lim[0]) strncat(lim, ",", sizeof lim - strlen(lim) - 1);
        strncat(lim, "\"ipv6_unavailable\"", sizeof lim - strlen(lim) - 1);
    } else if (lim_v6notapplied) {
        if (lim[0]) strncat(lim, ",", sizeof lim - strlen(lim) - 1);
        strncat(lim, "\"ipv6_not_applied\"", sizeof lim - strlen(lim) - 1);
    }
    sb_addf(&j,
        "{\"ok\":true,\"implementation\":\"%s\",\"version\":\"%s\",\"applied\":%s,\"pref\":\"%s\","
        "\"state\":\"%s\",\"superroot\":%s,\"limited\":%s,\"limitations\":[%s],"
        "\"firewall\":{\"v4\":%s,\"v6\":%s,\"rules\":%d,\"hits\":%llu,\"mode\":\"%s\","
        "\"payload\":%s,\"target\":\"%s\",\"v4_supported\":%s,\"v6_supported\":%s},"
        "\"dns\":{\"system_hosts\":%s,\"dnsmasq_hosts\":%s,\"dnsmasq\":%s},"
        "\"linkdb\":{\"ok\":%s,\"matched\":%d,\"total\":%d,\"overlay_ok\":%s,\"real_ok\":%s,"
        "\"persisted\":%s,\"overlay_matched\":%d,\"real_matched\":%d,\"real_access\":%s},",
        PRIVACY_IMPLEMENTATION, PRIVACY_VERSION,
        applied ? "true" : "false", pref, state,
        sr ? "true" : "false", limited ? "true" : "false", lim,
        ipt4 ? "true" : "false", ipt6 ? "true" : "false", r4 + r6, h4 + h6, fw_mode,
        fw_payload ? "true" : "false", fw_target, v4sup ? "true" : "false", v6sup ? "true" : "false",
        sh ? "true" : "false", dh ? "true" : "false", dm ? "true" : "false",
        lb ? "true" : "false", lr.both, lr.total,
        lr.overlay_ok ? "true" : "false", lr.real_ok ? "true" : "false",
        lr.real_ok ? "true" : "false", lr.overlay_matched, lr.real_matched,
        lr.real_access ? "true" : "false");
    sb_addf(&j, "\"counts\":{\"domains\":%d,\"patterns\":%d},\"domains\":[", N_DOMAINS, N_PATTERNS);
    for (int i = 0; i < N_DOMAINS; i++) {
        char esc[256];
        privacy_json_escape(DOMAINS[i], esc, sizeof esc);
        sb_addf(&j, "%s\"%s\"", i ? "," : "", esc);
    }
    char cerr[600];
    privacy_json_escape(ci.error, cerr, sizeof cerr);
    sb_addf(&j,
        "],\"config\":{\"path\":\"%s\",\"exists\":%s,\"valid\":%s,\"enabled\":%s,"
        "\"binary_ok\":%s,\"error\":\"%s\"},\"legacy\":%s,\"boot_enabled\":%s,\"timestamp\":%ld}\n",
        PATH_CONFIG, ci.exists ? "true" : "false", ci.valid ? "true" : "false",
        ci.enabled ? "true" : "false", ci.binary_ok ? "true" : "false", cerr,
        ci.legacy ? "true" : "false", boot_enabled ? "true" : "false", (long)time(NULL));
    if (j.s) { fputs(j.s, stdout); fflush(stdout); }
    sb_free(&j);
    return 0;
}

static int do_apply(void)
{
    if (!is_root_now()) { log_msg("apply sem root"); privacy_cmd_status(); return 1; }
    mkdir_rp(PATH_STATE_DIR, 0755);
    mkdir_rp(PATH_BACKUP_DIR, 0755);
    mkdir_run();
    log_msg("apply: inicio");
    int rc = 0;
    if (linkdb_apply_op() != 0) rc = 1;
    char run_hosts[PATH_MAX];
    privacy_path(PATH_RUN_HOSTS, run_hosts, sizeof run_hosts);
    if (write_hosts() != 0) { log_msg("write_hosts falhou"); rc = 1; }
    if (bind_file(run_hosts, PATH_SYS_HOSTS) != 0) rc = 1;
    if (bind_file(run_hosts, PATH_DNS_HOSTS) != 0) rc = 1;
    if (dnsmasq_hup() != 0) log_msg("dnsmasq HUP falhou");
    if (ipt_apply_one("iptables", PATH_CHAIN, 0) != 0) { log_msg("iptables v4 falhou"); rc = 1; }
    if (ipt_family_supported("ip6tables")) {
        if (ipt_apply_one("ip6tables", PATH_CHAIN6, 1) != 0) { log_msg("ip6tables v6 falhou"); rc = 1; }
    } else {
        ipt_remove_one("ip6tables", PATH_CHAIN6);
        log_msg("ip6tables indisponivel (tabela IPv6 ausente); IPv6 pulado");
    }
    if (rc == 0) {
        write_enabled_if_no_config(1);
        log_msg("apply: ok");
    } else {
        log_msg("apply: parcial/falha rc=%d", rc);
    }
    privacy_cmd_status();
    return rc;
}

static void cleanup_run_files(void)
{
    /* remove apenas arquivos nossos dentro de RUN_DIR; preserva lock/log
     * (o log e recriado se necessario). */
    char runp[PATH_MAX];
    privacy_path(PATH_RUN_DIR, runp, sizeof runp);
    DIR *d = opendir(runp);
    if (!d) return;
    struct dirent *e;
    while ((e = readdir(d))) {
        if (strcmp(e->d_name, ".") == 0 || strcmp(e->d_name, "..") == 0) continue;
        if (strcmp(e->d_name, ".lock") == 0 || strcmp(e->d_name, "privacy.log") == 0) continue;
        char p[PATH_MAX + 300];
        snprintf(p, sizeof p, "%s/%s", runp, e->d_name);
        unlink(p);
    }
    closedir(d);
}

static int do_restore(void)
{
    if (!is_root_now()) { log_msg("restore sem root"); privacy_cmd_status(); return 1; }
    log_msg("restore: inicio");
    int rc = 0;
    ipt_remove_one("iptables", PATH_CHAIN);
    ipt_remove_one("ip6tables", PATH_CHAIN6);
    if (unbind_ours(PATH_SYS_HOSTS) != 0) rc = 1;
    if (unbind_ours(PATH_DNS_HOSTS) != 0) rc = 1;
    (void)dnsmasq_hup();
    if (linkdb_restore_op() != 0) rc = 1;
    if (rc == 0) {
        write_enabled_if_no_config(0);
        cleanup_run_files();
        log_msg("restore: ok");
    } else {
        log_msg("restore: parcial/falha rc=%d", rc);
    }
    privacy_cmd_status();
    return rc;
}

int privacy_cmd_apply(void) { return do_apply(); }
int privacy_cmd_restore(void) { return do_restore(); }

int privacy_cmd_linkdb(int apply)
{
    if (!is_root_now()) {
        log_msg("linkdb-%s sem root", apply ? "apply" : "restore");
        privacy_cmd_status();
        return 1;
    }
    mkdir_run();
    int rc = apply ? linkdb_apply_op() : linkdb_restore_op();
    privacy_cmd_status();
    return rc == 0 ? 0 : 1;
}

/* exported helper for host tests wanting deterministic cleanup */
void privacy_cleanup_for_tests(void) { real_db_end(); }

/* ------------------------------------------------ lock / signal helpers */

static int g_lock_fd = -1;

static int acquire_lock(void)
{
    if (mkdir_run() != 0) return -1;
    char p[PATH_MAX];
    privacy_path(PATH_LOCK, p, sizeof p);
    g_lock_fd = open(p, O_RDWR | O_CREAT, 0600);
    if (g_lock_fd < 0) return -1;
    if (flock(g_lock_fd, LOCK_EX) != 0) { close(g_lock_fd); g_lock_fd = -1; return -1; }
    return 0;
}

static void release_lock(void)
{
    if (g_lock_fd >= 0) { flock(g_lock_fd, LOCK_UN); close(g_lock_fd); g_lock_fd = -1; }
}

static void on_signal(int sig)
{
    (void)sig;
    real_db_end();
    _exit(143);
}

int privacy_main_impl(int argc, char **argv);

int privacy_main_impl(int argc, char **argv)
{
    privacy_init_root();
    umask(022);
    atexit(real_db_atexit);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    signal(SIGHUP, on_signal);
    signal(SIGPIPE, SIG_IGN);
    real_db_reset();

    const char *op = argc > 1 ? argv[1] : getenv("MODE");
    if (!op || !op[0]) op = "status";
    if (strcmp(op, "version") == 0) {
        printf("miragem-privacy %s (%s)\n", PRIVACY_VERSION, PRIVACY_IMPLEMENTATION);
        return 0;
    }
    int mutating = (strcmp(op, "status") != 0 && strcmp(op, "linkdb-status") != 0);
    if (mutating) {
        if (acquire_lock() != 0) {
            fprintf(stderr, "miragem-privacy: falha no lock\n");
            return 1;
        }
    }
    int rc = 0;
    if (strcmp(op, "status") == 0 || strcmp(op, "linkdb-status") == 0) {
        rc = privacy_cmd_status();
    } else if (strcmp(op, "apply") == 0) {
        rc = privacy_cmd_apply();
    } else if (strcmp(op, "restore") == 0 || strcmp(op, "disable") == 0 || strcmp(op, "off") == 0) {
        rc = privacy_cmd_restore();
    } else if (strcmp(op, "linkdb-apply") == 0) {
        rc = privacy_cmd_linkdb(1);
    } else if (strcmp(op, "linkdb-restore") == 0) {
        rc = privacy_cmd_linkdb(0);
    } else {
        printf("{\"ok\":false,\"error\":\"uso: miragem-privacy status|apply|restore|disable|off|linkdb-apply|linkdb-restore|linkdb-status|version\"}\n");
        rc = 2;
    }
    real_db_end();
    release_lock();
    return rc;
}
