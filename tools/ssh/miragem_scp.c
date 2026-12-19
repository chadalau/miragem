/*
 * miragem scp - lado servidor do protocolo SCP (static musl ARMv7)
 *
 * Usado pelo OpenSSH "scp -O" (protocolo legado) quando o cliente pede
 * "scp -t/-f ...". O scp moderno usa SFTP (sftp-server); este binario cobre o
 * fallback -O e clientes antigos. Suporta arquivos, diretorios (-r) e -p
 * basico (modo/mtime).
 */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

static int xread(int fd, void *p, size_t n) {
    unsigned char *q = p;
    while (n) {
        ssize_t r = read(fd, q, n);
        if (r < 0) { if (errno == EINTR) continue; return -1; }
        if (r == 0) return -1;
        q += r; n -= (size_t)r;
    }
    return 0;
}

static int xwrite(int fd, const void *p, size_t n) {
    const unsigned char *q = p;
    while (n) {
        ssize_t r = write(fd, q, n);
        if (r < 0) { if (errno == EINTR) continue; return -1; }
        if (r == 0) return -1;
        q += r; n -= (size_t)r;
    }
    return 0;
}

static int read_byte(int fd) {
    unsigned char c;
    if (xread(fd, &c, 1) < 0) return -1;
    return c;
}

static void send_ack(int fd) { unsigned char z = 0; xwrite(fd, &z, 1); }

static void scp_error(const char *msg) {
    unsigned char e = 1;
    xwrite(1, &e, 1);
    if (msg) { xwrite(1, msg, strlen(msg)); }
    unsigned char nl = '\n';
    xwrite(1, &nl, 1);
}

/* le uma linha terminada em \n sem buffer extra (protocolo é byte a byte) */
static int read_line(int fd, char *buf, size_t cap) {
    size_t n = 0;
    while (n + 1 < cap) {
        int c = read_byte(fd);
        if (c < 0) return -1;
        if (c == '\n') { buf[n] = 0; return (int)n; }
        buf[n++] = (char)c;
    }
    buf[n] = 0;
    return -1;
}

static const char *base_name(const char *p) {
    size_t n = strlen(p);
    while (n > 1 && p[n - 1] == '/') n--;
    const char *s = p;
    const char *last = NULL;
    for (size_t i = 0; i < n; i++) if (p[i] == '/') last = p + i;
    if (last) s = last + 1;
    char *tmp = strndup(s, n - (size_t)(s - p));
    /* caller should not rely on static; use small ring */
    static char ring[4][PATH_MAX];
    static int ri = 0;
    ri = (ri + 1) & 3;
    if (tmp) { snprintf(ring[ri], PATH_MAX, "%s", tmp); free(tmp); }
    else ring[ri][0] = 0;
    return ring[ri];
}

static void join_path(char *out, size_t cap, const char *dir, const char *name) {
    size_t n = strlen(dir);
    if (n && dir[n - 1] == '/') snprintf(out, cap, "%s%s", dir, name);
    else snprintf(out, cap, "%s/%s", dir, name);
}

/* parse de "T<mtime> 0 <atime> 0" ou "<mtime> <usec> <atime> <usec>" */
static int parse_times(const char *line, time_t *mtime, time_t *atime) {
    long long a = 0, b = 0, c = 0, d = 0;
    if (sscanf(line, "T%lld %lld %lld %lld", &a, &b, &c, &d) == 4) {
        *mtime = (time_t)a; *atime = (time_t)c; return 0;
    }
    if (sscanf(line, "%lld %lld %lld %lld", &a, &b, &c, &d) == 4) {
        *mtime = (time_t)a; *atime = (time_t)c; return 0;
    }
    return -1;
}

static void set_times(const char *path, time_t mtime, time_t atime) {
    struct timespec ts[2];
    ts[0].tv_sec = atime; ts[0].tv_nsec = 0;
    ts[1].tv_sec = mtime; ts[1].tv_nsec = 0;
    utimensat(AT_FDCWD, path, ts, 0);
}

/* ---------- sink (receber arquivos do cliente scp) ---------- */

static char sink_root[PATH_MAX];
static int sink_root_exists_dir;
static char sink_cwd[PATH_MAX];

static int cmd_sink(const char *target, int recursive, int preserve) {
    (void)recursive;
    snprintf(sink_root, sizeof sink_root, "%s", target);
    size_t tn = strlen(sink_root);
    int slash = tn > 0 && sink_root[tn - 1] == '/';
    while (tn > 1 && sink_root[tn - 1] == '/') sink_root[--tn] = 0;
    struct stat st;
    if (stat(sink_root, &st) == 0 && S_ISDIR(st.st_mode)) sink_root_exists_dir = 1;
    else if (slash) {
        if (mkdir(sink_root, 0755) < 0) { scp_error(strerror(errno)); return 1; }
        sink_root_exists_dir = 1;
    } else {
        sink_root_exists_dir = 0;
    }
    sink_cwd[0] = 0;
    /* scp -t remoto manda um NUL inicial; o cliente aguarda esse ack */
    send_ack(1);
    time_t pending_mtime = 0, pending_atime = 0;
    int has_time = 0;
    char dir_stack[64][PATH_MAX];
    int depth = 0;
    snprintf(dir_stack[0], sizeof dir_stack[0], "%s", sink_root);

    for (;;) {
        char line[PATH_MAX + 64];
        int n = read_line(0, line, sizeof line);
        if (n < 0) return 0; /* EOF do cliente apos transferencias = ok */
        if (line[0] == 0) continue;
        if ((unsigned char)line[0] == 1 || (unsigned char)line[0] == 2) {
            /* erro enviado pelo cliente */
            fprintf(stderr, "scp: %s\n", line + 1);
            return 1;
        }
        if (line[0] == 'T' && preserve) {
            if (parse_times(line, &pending_mtime, &pending_atime) == 0) has_time = 1;
            send_ack(1);
            continue;
        }
        if (line[0] == 'E') {
            send_ack(1);
            if (depth > 0) depth--;
            continue;
        }
        if (line[0] == 'D') {
            char modebuf[16] = "", name[PATH_MAX] = "";
            if (sscanf(line, "D%15[0-7] %*s %4095[^\n]", modebuf, name) < 2) {
                scp_error("bad D line"); return 1;
            }
            int mode = (int)strtol(modebuf, NULL, 8) & 07777;
            char dest[PATH_MAX];
            if (depth == 0) {
                if (sink_root_exists_dir) {
                    join_path(dest, sizeof dest, sink_root, name);
                } else {
                    snprintf(dest, sizeof dest, "%s", sink_root);
                    sink_root_exists_dir = 1;
                }
            } else {
                join_path(dest, sizeof dest, dir_stack[depth], name);
            }
            if (mkdir(dest, mode ? mode : 0755) < 0 && errno != EEXIST) {
                scp_error(strerror(errno)); return 1;
            }
            chmod(dest, mode ? mode : 0755);
            if (depth < 63) depth++;
            snprintf(dir_stack[depth], sizeof dir_stack[depth], "%s", dest);
            /* o sink usa sink_cwd para arquivos dentro de D */
            snprintf(sink_cwd, sizeof sink_cwd, "%s", dest);
            send_ack(1);
            continue;
        }
        if (line[0] == 'C') {
            /* handle inline para poder aplicar times apos fechar */
            char modebuf[16] = "", name[PATH_MAX] = "";
            long long size = 0;
            if (sscanf(line, "C%15[0-7] %lld %4095[^\n]", modebuf, &size, name) < 2) {
                scp_error("bad C line"); return 1;
            }
            if (size < 0) size = 0;
            char dest[PATH_MAX];
            if (depth > 0) {
                join_path(dest, sizeof dest, dir_stack[depth], name);
            } else if (sink_root_exists_dir) {
                join_path(dest, sizeof dest, sink_root, name);
            } else {
                snprintf(dest, sizeof dest, "%s", sink_root);
            }
            int mode = (int)strtol(modebuf, NULL, 8) & 07777;
            int fd = open(dest, O_WRONLY | O_CREAT | O_TRUNC, mode ? mode : 0644);
            if (fd < 0) { scp_error(strerror(errno)); return 1; }
            send_ack(1);
            unsigned char buf[32768];
            long long left = size;
            while (left > 0) {
                size_t want = left > (long long)sizeof buf ? sizeof buf : (size_t)left;
                if (xread(0, buf, want) < 0) { close(fd); return 1; }
                if (xwrite(fd, buf, want) < 0) { close(fd); scp_error(strerror(errno)); return 1; }
                left -= (long long)want;
            }
            int end = read_byte(0);
            close(fd);
            if (end != 0) return 1;
            chmod(dest, mode ? mode : 0644);
            if (has_time) { set_times(dest, pending_mtime, pending_atime); has_time = 0; }
            send_ack(1);
            continue;
        }
        /* ignora linhas desconhecidas */
    }
}

/* ---------- source (enviar arquivos para o cliente scp) ---------- */

static int wait_ack(void) {
    int c = read_byte(0);
    if (c == 0) return 0;
    if (c < 0) return -1;
    /* c pode ser 1/2 de erro; tenta ler mensagem */
    return -1;
}

static int send_file_source(const char *path, const char *display_name, int preserve) {
    struct stat st;
    if (lstat(path, &st) < 0) { scp_error(strerror(errno)); return -1; }
    if (!S_ISREG(st.st_mode)) { scp_error("not a regular file"); return -1; }
    if (preserve) {
        char line[128];
        snprintf(line, sizeof line, "T%lld 0 %lld 0\n",
                 (long long)st.st_mtime, (long long)st.st_atime);
        if (xwrite(1, line, strlen(line)) < 0) return -1;
        if (wait_ack() < 0) return -1;
    }
    char line[PATH_MAX + 64];
    snprintf(line, sizeof line, "C%04o %lld %s\n",
             (unsigned)(st.st_mode & 07777), (long long)st.st_size, display_name);
    if (xwrite(1, line, strlen(line)) < 0) return -1;
    if (wait_ack() < 0) return -1;
    int fd = open(path, O_RDONLY);
    if (fd < 0) { scp_error(strerror(errno)); return -1; }
    unsigned char buf[32768];
    for (;;) {
        ssize_t r = read(fd, buf, sizeof buf);
        if (r < 0) { if (errno == EINTR) continue; close(fd); return -1; }
        if (r == 0) break;
        if (xwrite(1, buf, (size_t)r) < 0) { close(fd); return -1; }
    }
    close(fd);
    unsigned char z = 0;
    if (xwrite(1, &z, 1) < 0) return -1;
    return wait_ack();
}

static int send_dir_source(const char *path, const char *display_name, int preserve, int recursive) {
    struct stat st;
    if (lstat(path, &st) < 0) { scp_error(strerror(errno)); return -1; }
    if (!S_ISDIR(st.st_mode)) return send_file_source(path, display_name, preserve);
    if (!recursive) { scp_error("is a directory (use -r)"); return -1; }
    if (preserve) {
        char line[128];
        snprintf(line, sizeof line, "T%lld 0 %lld 0\n",
                 (long long)st.st_mtime, (long long)st.st_atime);
        if (xwrite(1, line, strlen(line)) < 0) return -1;
        if (wait_ack() < 0) return -1;
    }
    char line[PATH_MAX + 64];
    snprintf(line, sizeof line, "D%04o 0 %s\n", (unsigned)(st.st_mode & 07777), display_name);
    if (xwrite(1, line, strlen(line)) < 0) return -1;
    if (wait_ack() < 0) return -1;
    DIR *d = opendir(path);
    if (!d) { scp_error(strerror(errno)); return -1; }
    struct dirent *de;
    int rc = 0;
    while ((de = readdir(d))) {
        if (!strcmp(de->d_name, ".") || !strcmp(de->d_name, "..")) continue;
        char child[PATH_MAX];
        join_path(child, sizeof child, path, de->d_name);
        if (send_dir_source(child, de->d_name, preserve, recursive) < 0) { rc = -1; break; }
    }
    closedir(d);
    if (rc < 0) return -1;
    if (xwrite(1, "E\n", 2) < 0) return -1;
    return wait_ack();
}

static int cmd_source(const char *target, int recursive, int preserve) {
    /* cliente envia ack inicial */
    if (wait_ack() < 0) return 1;
    /* target pode ser diretorio: se nao for dir ou for -r, envia diretorio/arquivo */
    struct stat st;
    if (stat(target, &st) < 0) {
        char msg[PATH_MAX * 2 + 256];
        snprintf(msg, sizeof msg, "%s: %s", target, strerror(errno));
        scp_error(msg);
        return 1;
    }
    const char *disp = base_name(target);
    int rc;
    if (S_ISDIR(st.st_mode)) rc = send_dir_source(target, disp, preserve, recursive);
    else rc = send_file_source(target, disp, preserve);
    return rc < 0 ? 1 : 0;
}

int main(int argc, char **argv) {
    signal(SIGPIPE, SIG_IGN);
    int sink = 0, source = 0, recursive = 0, preserve = 0;
    int endopts = 0;
    char target[PATH_MAX * 2] = "";
    size_t tlen = 0;
    for (int i = 1; i < argc; i++) {
        const char *a = argv[i];
        if (!endopts && a[0] == '-' && a[1]) {
            if (a[1] == '-' && a[2] == 0) { endopts = 1; continue; }
            for (const char *p = a + 1; *p; p++) {
                switch (*p) {
                    case 't': sink = 1; break;
                    case 'f': source = 1; break;
                    case 'r': recursive = 1; break;
                    case 'p': preserve = 1; break;
                    case 'v': case 'q': case 'B': case 'O': case 'C':
                    case 'd': case 'S': case '4': case '6': break;
                    default: break;
                }
            }
        } else {
            /* OpenSSH scp -O nao escapa o caminho remoto no comando; o shell
             * pode quebrar nomes com espaco em varios argv. Reune com espaco. */
            if (tlen && tlen + 1 < sizeof target) target[tlen++] = ' ';
            size_t al = strlen(a);
            if (tlen + al >= sizeof target) al = sizeof target - 1 - tlen;
            memcpy(target + tlen, a, al);
            tlen += al;
            target[tlen] = 0;
        }
    }
    if (!target[0]) { scp_error("missing target path"); return 1; }
    if (sink) return cmd_sink(target, recursive, preserve);
    if (source) return cmd_source(target, recursive, preserve);
    scp_error("expected -t or -f");
    return 1;
}
