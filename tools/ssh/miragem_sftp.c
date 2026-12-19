/*
 * miragem sftp-server - servidor SFTP v3 minimo (static musl ARMv7)
 *
 * Usado como subsystem "sftp" do Dropbear no Miragem. Implementa o suficiente
 * para OpenSSH scp/sftp: INIT/VERSION, REALPATH, STAT/LSTAT/FSTAT, OPEN/READ/
 * WRITE/CLOSE, OPENDIR/READDIR, MKDIR/RMDIR/REMOVE/RENAME, SETSTAT/FSETSTAT,
 * READLINK/SYMLINK. Nao precisa de OpenSSL nem de libs externas.
 *
 * Protocolo: cada pacote e uint32 BE length + byte type + payload (campos
 * string = uint32 BE len + bytes; uint64 = BE 8).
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

#define SSH_FXP_INIT 1
#define SSH_FXP_VERSION 2
#define SSH_FXP_OPEN 3
#define SSH_FXP_CLOSE 4
#define SSH_FXP_READ 5
#define SSH_FXP_WRITE 6
#define SSH_FXP_LSTAT 7
#define SSH_FXP_FSTAT 8
#define SSH_FXP_SETSTAT 9
#define SSH_FXP_FSETSTAT 10
#define SSH_FXP_OPENDIR 11
#define SSH_FXP_READDIR 12
#define SSH_FXP_REMOVE 13
#define SSH_FXP_MKDIR 14
#define SSH_FXP_RMDIR 15
#define SSH_FXP_REALPATH 16
#define SSH_FXP_STAT 17
#define SSH_FXP_RENAME 18
#define SSH_FXP_READLINK 19
#define SSH_FXP_SYMLINK 20
#define SSH_FXP_STATUS 101
#define SSH_FXP_HANDLE 102
#define SSH_FXP_DATA 103
#define SSH_FXP_NAME 104
#define SSH_FXP_ATTRS 105
#define SSH_FXP_EXTENDED 200

#define SSH_FX_OK 0
#define SSH_FX_EOF 1
#define SSH_FX_NO_SUCH_FILE 2
#define SSH_FX_PERMISSION_DENIED 3
#define SSH_FX_FAILURE 4
#define SSH_FX_BAD_MESSAGE 5
#define SSH_FX_OP_UNSUPPORTED 8

#define SSH_FXF_READ 0x00000001
#define SSH_FXF_WRITE 0x00000002
#define SSH_FXF_APPEND 0x00000004
#define SSH_FXF_CREAT 0x00000008
#define SSH_FXF_TRUNC 0x00000010
#define SSH_FXF_EXCL 0x00000020

#define ATTR_SIZE 0x00000001
#define ATTR_UIDGID 0x00000002
#define ATTR_PERMISSIONS 0x00000004
#define ATTR_ACMODTIME 0x00000008

#define MAX_PACKET (1024 * 1024)
#define MAX_HANDLES 128

struct buf {
    unsigned char *p;
    size_t len, cap;
    int err;
};

struct handle {
    int used;
    int isdir;
    int fd;          /* file fd ou -1 */
    DIR *dir;
    char *path;
};

static struct handle handles[MAX_HANDLES];
static uint32_t g_rid;

static void b_init(struct buf *b) { b->p = NULL; b->len = b->cap = 0; b->err = 0; }

static void b_reserve(struct buf *b, size_t extra) {
    if (b->err) return;
    if (b->len + extra <= b->cap) return;
    size_t n = b->cap ? b->cap : 256;
    while (n < b->len + extra) n *= 2;
    unsigned char *q = realloc(b->p, n);
    if (!q) { b->err = 1; return; }
    b->p = q;
    b->cap = n;
}

static void b_put(struct buf *b, const void *p, size_t n) {
    if (b->err) return;
    b_reserve(b, n);
    if (b->err) return;
    if (n) memcpy(b->p + b->len, p, n);
    b->len += n;
}

static void b_u8(struct buf *b, uint8_t v) { b_put(b, &v, 1); }

static void b_u32(struct buf *b, uint32_t v) {
    unsigned char t[4] = { (unsigned char)(v >> 24), (unsigned char)(v >> 16),
                           (unsigned char)(v >> 8), (unsigned char)v };
    b_put(b, t, 4);
}

static void b_u64(struct buf *b, uint64_t v) {
    b_u32(b, (uint32_t)(v >> 32));
    b_u32(b, (uint32_t)v);
}

static void b_str(struct buf *b, const char *s) {
    size_t n = s ? strlen(s) : 0;
    b_u32(b, (uint32_t)n);
    if (n) b_put(b, s, n);
}

static void b_strn(struct buf *b, const void *s, size_t n) {
    b_u32(b, (uint32_t)n);
    if (n) b_put(b, s, n);
}

static int read_full(int fd, void *p, size_t n) {
    unsigned char *q = p;
    while (n) {
        ssize_t r = read(fd, q, n);
        if (r < 0) { if (errno == EINTR) continue; return -1; }
        if (r == 0) return -1;
        q += r; n -= (size_t)r;
    }
    return 0;
}

static int write_full(int fd, const void *p, size_t n) {
    const unsigned char *q = p;
    while (n) {
        ssize_t r = write(fd, q, n);
        if (r < 0) { if (errno == EINTR) continue; return -1; }
        if (r == 0) return -1;
        q += r; n -= (size_t)r;
    }
    return 0;
}

static int send_packet(struct buf *b) {
    if (b->err) return -1;
    uint32_t n = (uint32_t)b->len;
    unsigned char h[4] = { (unsigned char)(n >> 24), (unsigned char)(n >> 16),
                           (unsigned char)(n >> 8), (unsigned char)n };
    if (write_full(1, h, 4) < 0) return -1;
    if (b->len && write_full(1, b->p, b->len) < 0) return -1;
    return 0;
}

static uint32_t get_u32(const unsigned char *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static uint64_t get_u64(const unsigned char *p) {
    return ((uint64_t)get_u32(p) << 32) | get_u32(p + 4);
}

/* cursor para leitura de payload */
struct cur { const unsigned char *p; size_t len, off; int err; };

static uint32_t c_u32(struct cur *c) {
    if (c->err || c->off + 4 > c->len) { c->err = 1; return 0; }
    uint32_t v = get_u32(c->p + c->off); c->off += 4; return v;
}

static uint64_t c_u64(struct cur *c) {
    if (c->err || c->off + 8 > c->len) { c->err = 1; return 0; }
    uint64_t v = get_u64(c->p + c->off); c->off += 8; return v;
}

static const char *c_str(struct cur *c, size_t *outlen) {
    uint32_t n = c_u32(c);
    if (c->err || c->off + n > c->len) { c->err = 1; if (outlen) *outlen = 0; return ""; }
    const char *s = (const char *)(c->p + c->off);
    c->off += n;
    if (outlen) *outlen = n;
    return s;
}

static char *dup_str(const char *s, size_t n) {
    char *r = malloc(n + 1);
    if (!r) return NULL;
    memcpy(r, s, n);
    r[n] = 0;
    return r;
}

static int status_code(int err) {
    switch (err) {
        case 0: return SSH_FX_OK;
        case ENOENT: case ENOTDIR: return SSH_FX_NO_SUCH_FILE;
        case EACCES: case EPERM: return SSH_FX_PERMISSION_DENIED;
        default: return SSH_FX_FAILURE;
    }
}

static void send_status(const char *msg, int code, int lang_en) {
    struct buf b; b_init(&b);
    b_u8(&b, SSH_FXP_STATUS);
    b_u32(&b, g_rid);
    b_u32(&b, (uint32_t)code);
    b_str(&b, msg ? msg : "");
    b_str(&b, lang_en ? "en" : "");
    send_packet(&b);
    free(b.p);
}

static void send_ok(void) { send_status("", SSH_FX_OK, 1); }

static void send_errno(const char *what, int e) {
    char m[256];
    snprintf(m, sizeof m, "%s: %s", what, strerror(e));
    send_status(m, status_code(e), 0);
}

static void put_attrs(struct buf *b, const struct stat *st) {
    uint32_t flags = ATTR_SIZE | ATTR_UIDGID | ATTR_PERMISSIONS | ATTR_ACMODTIME;
    b_u32(b, flags);
    b_u64(b, (uint64_t)st->st_size);
    b_u32(b, (uint32_t)st->st_uid);
    b_u32(b, (uint32_t)st->st_gid);
    b_u32(b, (uint32_t)st->st_mode);
    b_u32(b, (uint32_t)st->st_atime);
    b_u32(b, (uint32_t)st->st_mtime);
}

struct attrs {
    int has_size, has_uidgid, has_perm, has_time;
    uint64_t size;
    uint32_t uid, gid, perm, atime, mtime;
};

static struct attrs read_attrs(struct cur *c) {
    struct attrs a; memset(&a, 0, sizeof a);
    uint32_t flags = c_u32(c);
    if (flags & ATTR_SIZE) { a.size = c_u64(c); a.has_size = 1; }
    if (flags & ATTR_UIDGID) { a.uid = c_u32(c); a.gid = c_u32(c); a.has_uidgid = 1; }
    if (flags & ATTR_PERMISSIONS) { a.perm = c_u32(c); a.has_perm = 1; }
    if (flags & ATTR_ACMODTIME) { a.atime = c_u32(c); a.mtime = c_u32(c); a.has_time = 1; }
    if (flags & 0x80000000u) {
        uint32_t n = c_u32(c);
        for (uint32_t i = 0; i < n && !c->err; i++) {
            c_u32(c); c_str(c, NULL); c_str(c, NULL);
        }
    }
    return a;
}

static void apply_attrs_fd(int fd, const struct attrs *a) {
    if (a->has_size) { if (ftruncate(fd, (off_t)a->size) < 0) { /* ignore */ } }
    if (a->has_perm) { if (fchmod(fd, a->perm & 07777) < 0) { /* ignore */ } }
    if (a->has_uidgid) { if (fchown(fd, (uid_t)a->uid, (gid_t)a->gid) < 0) { } }
    if (a->has_time) {
        struct timespec ts[2];
        ts[0].tv_sec = (time_t)a->atime; ts[0].tv_nsec = 0;
        ts[1].tv_sec = (time_t)a->mtime; ts[1].tv_nsec = 0;
        futimens(fd, ts);
    }
}

static void apply_attrs_path(const char *path, const struct attrs *a) {
    if (a->has_size) { if (truncate(path, (off_t)a->size) < 0) { } }
    if (a->has_perm) { if (chmod(path, a->perm & 07777) < 0) { } }
    if (a->has_uidgid) { if (chown(path, (uid_t)a->uid, (gid_t)a->gid) < 0) { } }
    if (a->has_time) {
        struct timespec ts[2];
        ts[0].tv_sec = (time_t)a->atime; ts[0].tv_nsec = 0;
        ts[1].tv_sec = (time_t)a->mtime; ts[1].tv_nsec = 0;
        utimensat(AT_FDCWD, path, ts, 0);
    }
}

/* canonicaliza caminho: realpath se existir; senao normaliza lexicamente */
static char *canon_path(const char *in) {
    if (!in || !*in) in = ".";
    char *rp = realpath(in, NULL);
    if (rp) return rp;
    char *full;
    if (in[0] == '/') {
        full = strdup(in);
    } else {
        char cwd[PATH_MAX];
        if (!getcwd(cwd, sizeof cwd)) strcpy(cwd, "/");
        size_t n = strlen(cwd) + 1 + strlen(in) + 1;
        full = malloc(n);
        if (full) snprintf(full, n, "%s/%s", cwd, in);
    }
    if (!full) return NULL;
    char *out = malloc(strlen(full) + 2);
    if (!out) { free(full); return NULL; }
    size_t olen = 1;
    out[0] = '/'; out[1] = 0;
    char *save = NULL;
    for (char *tok = strtok_r(full, "/", &save); tok; tok = strtok_r(NULL, "/", &save)) {
        if (!strcmp(tok, ".")) continue;
        if (!strcmp(tok, "..")) {
            while (olen > 1 && out[olen - 1] != '/') olen--;
            if (olen > 1) olen--;
            out[olen] = 0;
            if (olen == 0) { out[0] = '/'; out[1] = 0; olen = 1; }
            continue;
        }
        if (olen > 1) out[olen++] = '/';
        size_t tl = strlen(tok);
        memcpy(out + olen, tok, tl);
        olen += tl;
        out[olen] = 0;
    }
    free(full);
    return out;
}

static void send_attrs_stat(const char *what, const char *path, int lstat_mode) {
    struct stat st;
    int r = lstat_mode ? lstat(path, &st) : stat(path, &st);
    if (r < 0) { send_errno(what, errno); return; }
    struct buf b; b_init(&b);
    b_u8(&b, SSH_FXP_ATTRS);
    b_u32(&b, g_rid);
    put_attrs(&b, &st);
    send_packet(&b);
    free(b.p);
}

static void send_name_one(const char *name, const char *longname, const struct stat *st) {
    struct buf b; b_init(&b);
    b_u8(&b, SSH_FXP_NAME);
    b_u32(&b, g_rid);
    b_u32(&b, 1);
    b_str(&b, name);
    b_str(&b, longname ? longname : name);
    put_attrs(&b, st);
    send_packet(&b);
    free(b.p);
}

static void format_longname(const char *path, const struct stat *st, char *out, size_t cap) {
    char mode[11];
    mode[0] = S_ISDIR(st->st_mode) ? 'd' : S_ISLNK(st->st_mode) ? 'l' : '-';
    const char *rwx = "rwxrwxrwx";
    for (int i = 0; i < 9; i++)
        mode[i + 1] = (st->st_mode & (1 << (8 - i))) ? rwx[i] : '-';
    mode[10] = 0;
    char tbuf[64] = "";
    struct tm tm;
    localtime_r(&st->st_mtime, &tm);
    strftime(tbuf, sizeof tbuf, "%b %d %H:%M", &tm);
    const char *base = strrchr(path, '/');
    base = base ? base + 1 : path;
    snprintf(out, cap, "%s %3u %-8u %-8u %10lld %s %s",
             mode, 1u, (unsigned)st->st_uid, (unsigned)st->st_gid,
             (long long)st->st_size, tbuf, base);
}

static int alloc_handle(void) {
    for (int i = 0; i < MAX_HANDLES; i++) {
        if (!handles[i].used) {
            memset(&handles[i], 0, sizeof handles[i]);
            handles[i].used = 1;
            handles[i].fd = -1;
            handles[i].dir = NULL;
            handles[i].path = NULL;
            return i;
        }
    }
    return -1;
}

static int find_handle(uint32_t id) {
    if (id >= MAX_HANDLES || !handles[id].used) return -1;
    return (int)id;
}

static void free_handle(int i) {
    if (i < 0 || i >= MAX_HANDLES || !handles[i].used) return;
    if (handles[i].dir) { closedir(handles[i].dir); handles[i].dir = NULL; }
    if (handles[i].fd >= 0) { close(handles[i].fd); handles[i].fd = -1; }
    free(handles[i].path);
    handles[i].path = NULL;
    handles[i].used = 0;
}

static void handle_id_bytes(struct buf *b, uint32_t id) {
    b_u32(b, 4);
    b_u32(b, id);
}

static uint32_t read_handle(struct cur *c) {
    size_t n = 0;
    const char *s = c_str(c, &n);
    if (c->err || n != 4) { c->err = 1; return UINT32_MAX; }
    return get_u32((const unsigned char *)s);
}

static void handle_requests(const unsigned char *payload, size_t plen) {
    if (plen < 1) return;
    uint8_t type = payload[0];
    struct cur c = { payload + 1, plen - 1, 0, 0 };
    g_rid = 0;
    if (type != SSH_FXP_INIT) g_rid = c_u32(&c);

    switch (type) {
        case SSH_FXP_INIT: {
            uint32_t ver = c_u32(&c);
            (void)ver;
            struct buf b; b_init(&b);
            b_u8(&b, SSH_FXP_VERSION);
            b_u32(&b, 3);
            send_packet(&b);
            free(b.p);
            break;
        }
        case SSH_FXP_REALPATH: {
            size_t n = 0;
            const char *p = c_str(&c, &n);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *raw = dup_str(p, n);
            char *rp = canon_path(raw);
            free(raw);
            if (!rp) { send_errno("realpath", errno); break; }
            struct stat st;
            memset(&st, 0, sizeof st);
            if (stat(rp, &st) < 0) st.st_mode = S_IFDIR | 0755;
            send_name_one(rp, rp, &st);
            free(rp);
            break;
        }
        case SSH_FXP_STAT:
        case SSH_FXP_LSTAT: {
            size_t n = 0;
            const char *p = c_str(&c, &n);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(p, n);
            send_attrs_stat(type == SSH_FXP_LSTAT ? "lstat" : "stat", path, type == SSH_FXP_LSTAT);
            free(path);
            break;
        }
        case SSH_FXP_FSTAT: {
            uint32_t h = read_handle(&c);
            int hi = find_handle(h);
            if (hi < 0 || handles[hi].isdir) { send_status("invalid handle", SSH_FX_FAILURE, 1); break; }
            struct stat st;
            if (fstat(handles[hi].fd, &st) < 0) { send_errno("fstat", errno); break; }
            struct buf b; b_init(&b);
            b_u8(&b, SSH_FXP_ATTRS);
            b_u32(&b, g_rid);
            put_attrs(&b, &st);
            send_packet(&b);
            free(b.p);
            break;
        }
        case SSH_FXP_SETSTAT: {
            size_t n = 0;
            const char *p = c_str(&c, &n);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            struct attrs a = read_attrs(&c);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(p, n);
            apply_attrs_path(path, &a);
            free(path);
            send_ok();
            break;
        }
        case SSH_FXP_FSETSTAT: {
            uint32_t h = read_handle(&c);
            struct attrs a = read_attrs(&c);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            int hi = find_handle(h);
            if (hi < 0 || handles[hi].isdir) { send_status("invalid handle", SSH_FX_FAILURE, 1); break; }
            apply_attrs_fd(handles[hi].fd, &a);
            send_ok();
            break;
        }
        case SSH_FXP_OPEN: {
            size_t pn = 0;
            const char *pp = c_str(&c, &pn);
            uint32_t pflags = c_u32(&c);
            struct attrs a = read_attrs(&c);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(pp, pn);
            int flags;
            int acc = pflags & (SSH_FXF_READ | SSH_FXF_WRITE);
            if (acc == SSH_FXF_READ) flags = O_RDONLY;
            else if (acc == SSH_FXF_WRITE) flags = O_WRONLY;
            else flags = O_RDWR;
            if (pflags & SSH_FXF_APPEND) flags |= O_APPEND;
            if (pflags & SSH_FXF_CREAT) flags |= O_CREAT;
            if (pflags & SSH_FXF_TRUNC) flags |= O_TRUNC;
            if (pflags & SSH_FXF_EXCL) flags |= O_EXCL;
            mode_t mode = a.has_perm ? (a.perm & 07777) : 0666;
            int fd = open(path, flags, mode);
            if (fd < 0) { send_errno("open", errno); free(path); break; }
            int hi = alloc_handle();
            if (hi < 0) { close(fd); send_status("too many handles", SSH_FX_FAILURE, 1); free(path); break; }
            handles[hi].fd = fd;
            handles[hi].path = path;
            struct buf b; b_init(&b);
            b_u8(&b, SSH_FXP_HANDLE);
            b_u32(&b, g_rid);
            handle_id_bytes(&b, (uint32_t)hi);
            send_packet(&b);
            free(b.p);
            break;
        }
        case SSH_FXP_CLOSE: {
            uint32_t h = read_handle(&c);
            int hi = find_handle(h);
            if (hi < 0) { send_status("invalid handle", SSH_FX_FAILURE, 1); break; }
            free_handle(hi);
            send_ok();
            break;
        }
        case SSH_FXP_READ: {
            uint32_t h = read_handle(&c);
            uint64_t off = c_u64(&c);
            uint32_t len = c_u32(&c);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            int hi = find_handle(h);
            if (hi < 0 || handles[hi].isdir) { send_status("invalid handle", SSH_FX_FAILURE, 1); break; }
            if (len > 256 * 1024) len = 256 * 1024;
            unsigned char *tmp = malloc(len ? len : 1);
            if (!tmp) { send_status("nomem", SSH_FX_FAILURE, 1); break; }
            ssize_t r = pread(handles[hi].fd, tmp, len, (off_t)off);
            if (r < 0) { send_errno("read", errno); free(tmp); break; }
            if (r == 0) { send_status("EOF", SSH_FX_EOF, 1); free(tmp); break; }
            struct buf b; b_init(&b);
            b_u8(&b, SSH_FXP_DATA);
            b_u32(&b, g_rid);
            b_strn(&b, tmp, (size_t)r);
            send_packet(&b);
            free(b.p); free(tmp);
            break;
        }
        case SSH_FXP_WRITE: {
            uint32_t h = read_handle(&c);
            uint64_t off = c_u64(&c);
            size_t dn = 0;
            const char *dp = c_str(&c, &dn);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            int hi = find_handle(h);
            if (hi < 0 || handles[hi].isdir) { send_status("invalid handle", SSH_FX_FAILURE, 1); break; }
            size_t done = 0;
            int werr = 0;
            while (done < dn) {
                ssize_t w = pwrite(handles[hi].fd, dp + done, dn - done, (off_t)(off + done));
                if (w < 0) { if (errno == EINTR) continue; werr = errno; break; }
                if (w == 0) { werr = EIO; break; }
                done += (size_t)w;
            }
            if (werr) { send_errno("write", werr); break; }
            send_ok();
            break;
        }
        case SSH_FXP_OPENDIR: {
            size_t pn = 0;
            const char *pp = c_str(&c, &pn);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(pp, pn);
            char *rp = canon_path(path);
            DIR *d = opendir(rp ? rp : path);
            free(path);
            if (!d) { send_errno("opendir", errno); free(rp); break; }
            int hi = alloc_handle();
            if (hi < 0) { closedir(d); send_status("too many handles", SSH_FX_FAILURE, 1); free(rp); break; }
            handles[hi].isdir = 1;
            handles[hi].dir = d;
            handles[hi].path = rp;
            struct buf b; b_init(&b);
            b_u8(&b, SSH_FXP_HANDLE);
            b_u32(&b, g_rid);
            handle_id_bytes(&b, (uint32_t)hi);
            send_packet(&b);
            free(b.p);
            break;
        }
        case SSH_FXP_READDIR: {
            uint32_t h = read_handle(&c);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            int hi = find_handle(h);
            if (hi < 0 || !handles[hi].isdir || !handles[hi].dir) {
                send_status("invalid handle", SSH_FX_FAILURE, 1); break;
            }
            struct buf body; b_init(&body);
            /* placeholder count */
            b_u32(&body, 0);
            uint32_t count = 0;
            struct dirent *de;
            while ((de = readdir(handles[hi].dir)) != NULL) {
                if (!strcmp(de->d_name, ".") || !strcmp(de->d_name, "..")) continue;
                size_t pn = strlen(handles[hi].path) + 1 + strlen(de->d_name) + 1;
                char *full = malloc(pn);
                if (!full) continue;
                snprintf(full, pn, "%s/%s", handles[hi].path, de->d_name);
                struct stat st;
                if (lstat(full, &st) < 0) { free(full); continue; }
                char longname[512];
                format_longname(full, &st, longname, sizeof longname);
                b_str(&body, de->d_name);
                b_str(&body, longname);
                put_attrs(&body, &st);
                free(full);
                count++;
                if (body.len > 48000) break;
            }
            if (count == 0) {
                free(body.p);
                send_status("EOF", SSH_FX_EOF, 1);
                break;
            }
            body.p[0] = (unsigned char)(count >> 24);
            body.p[1] = (unsigned char)(count >> 16);
            body.p[2] = (unsigned char)(count >> 8);
            body.p[3] = (unsigned char)count;
            struct buf b; b_init(&b);
            b_u8(&b, SSH_FXP_NAME);
            b_u32(&b, g_rid);
            b_put(&b, body.p, body.len);
            free(body.p);
            send_packet(&b);
            free(b.p);
            break;
        }
        case SSH_FXP_REMOVE: {
            size_t n = 0; const char *p = c_str(&c, &n);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(p, n);
            if (unlink(path) < 0) send_errno("remove", errno); else send_ok();
            free(path);
            break;
        }
        case SSH_FXP_MKDIR: {
            size_t n = 0; const char *p = c_str(&c, &n);
            struct attrs a = read_attrs(&c);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(p, n);
            mode_t mode = a.has_perm ? (a.perm & 07777) : 0777;
            if (mkdir(path, mode) < 0) send_errno("mkdir", errno);
            else { if (a.has_perm) chmod(path, mode); send_ok(); }
            free(path);
            break;
        }
        case SSH_FXP_RMDIR: {
            size_t n = 0; const char *p = c_str(&c, &n);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(p, n);
            if (rmdir(path) < 0) send_errno("rmdir", errno); else send_ok();
            free(path);
            break;
        }
        case SSH_FXP_RENAME: {
            size_t n1 = 0, n2 = 0;
            const char *p1 = c_str(&c, &n1);
            const char *p2 = c_str(&c, &n2);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *a = dup_str(p1, n1), *b = dup_str(p2, n2);
            if (rename(a, b) < 0) send_errno("rename", errno); else send_ok();
            free(a); free(b);
            break;
        }
        case SSH_FXP_READLINK: {
            size_t n = 0; const char *p = c_str(&c, &n);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *path = dup_str(p, n);
            char target[PATH_MAX + 1];
            ssize_t r = readlink(path, target, PATH_MAX);
            if (r < 0) send_errno("readlink", errno);
            else {
                target[r] = 0;
                struct stat st; memset(&st, 0, sizeof st); st.st_mode = S_IFLNK | 0777;
                send_name_one(target, target, &st);
            }
            free(path);
            break;
        }
        case SSH_FXP_SYMLINK: {
            size_t n1 = 0, n2 = 0;
            const char *p1 = c_str(&c, &n1);
            const char *p2 = c_str(&c, &n2);
            if (c.err) { send_status("bad message", SSH_FX_BAD_MESSAGE, 1); break; }
            char *linkpath = dup_str(p1, n1), *targetpath = dup_str(p2, n2);
            /* OpenSSH sftp-server (v3) receives linkpath then targetpath */
            if (symlink(targetpath, linkpath) < 0) send_errno("symlink", errno); else send_ok();
            free(linkpath); free(targetpath);
            break;
        }
        case SSH_FXP_EXTENDED: {
            send_status("unsupported", SSH_FX_OP_UNSUPPORTED, 1);
            break;
        }
        default:
            send_status("unsupported op", SSH_FX_OP_UNSUPPORTED, 1);
            break;
    }
}

int main(void) {
    signal(SIGPIPE, SIG_IGN);
    for (;;) {
        unsigned char hdr[4];
        if (read_full(0, hdr, 4) < 0) break;
        uint32_t n = get_u32(hdr);
        if (n < 1 || n > MAX_PACKET) break;
        unsigned char *p = malloc(n);
        if (!p) break;
        if (read_full(0, p, n) < 0) { free(p); break; }
        handle_requests(p, n);
        free(p);
    }
    for (int i = 0; i < MAX_HANDLES; i++) if (handles[i].used) free_handle(i);
    return 0;
}
