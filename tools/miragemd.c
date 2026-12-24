/*
 * miragemd - pequeno servidor HTTP local (127.0.0.1) do gerenciador Miragem.
 *
 * Roda como root na TV. Serve a UI (arquivos estaticos) e uma API JSON que o
 * app/channel usa para: status do root, ligar/desligar o tvsh, modo
 * desenvolvedor, listar/instalar plugins.
 *
 * build:
 *   arm-linux-musleabihf-gcc -O2 -static -no-pie -o miragemd miragemd.c
 *
 * uso:
 *   miragemd [-p porta] [-d diretorio]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <ctype.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <time.h>
#include <dirent.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/utsname.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <poll.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#define DEF_PORT 8090
#define DEF_DIR  "/tmp/miragem/www"
#define AGENT    "/tmp/ra6"
#define SRPATCH  "/tmp/srpatch"
#define GRSYS    "/proc/sys/kernel/grsecurity"
#define LINKDB   "/nvram/system.conf.db"
#define LINKDBE  "/bin/linkdbedit"
#define ZIPAPP_SH "/tmp/miragem/zipapp_apply.sh"
#define DLNA_SH   "/tmp/miragem/dlna_apply.sh"
#define SCREEN_BIN "/tmp/miragem/fbserve"
#define TARGET_ENV "/tmp/miragem/target.env"
#define KERNELS_JSON "/tmp/miragem/kernels.json"
#define ZIPAPP_SLOT "/tmp/miragem/zipapp/slot"
#define STORE_JSON "/tmp/miragem/store/index.json"
#define APPS_SH    "/tmp/miragem/apps.sh"
#define STORE_DIR  "/nvram/miragem/store"
#define STORE_REPOS STORE_DIR "/repos.conf"
#define STORE_PKGS "/tmp/miragem/store/packages"
#define STORE_DEF_NAME "Miragem Apps"
#define STORE_DEF_URL  "https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json"

static int g_port = DEF_PORT;
static char g_dir[512] = DEF_DIR;
static char g_bind[64] = "127.0.0.1";

static const char *ctype(const char *p){
    const char *e = strrchr(p, '.');
    if(!e) return "application/octet-stream";
    if(!strcmp(e,".html")||!strcmp(e,".htm")) return "text/html; charset=utf-8";
    if(!strcmp(e,".js"))  return "text/javascript; charset=utf-8";
    if(!strcmp(e,".css")) return "text/css; charset=utf-8";
    if(!strcmp(e,".json"))return "application/json; charset=utf-8";
    if(!strcmp(e,".svg")) return "image/svg+xml";
    if(!strcmp(e,".png")) return "image/png";
    if(!strcmp(e,".jpg")||!strcmp(e,".jpeg")) return "image/jpeg";
    if(!strcmp(e,".woff2")) return "font/woff2";
    if(!strcmp(e,".ico")) return "image/x-icon";
    return "application/octet-stream";
}

static int readfile(const char *path, char **out, long *len){
    int fd = open(path, O_RDONLY);
    if(fd < 0) return -1;
    struct stat st;
    if(fstat(fd, &st) < 0){ close(fd); return -1; }
    char *b = malloc((size_t)st.st_size + 1);
    if(!b){ close(fd); return -1; }
    long r = 0;
    while(r < st.st_size){
        ssize_t n = read(fd, b + r, (size_t)(st.st_size - r));
        if(n <= 0) break;
        r += n;
    }
    close(fd);
    b[r] = 0;
    *out = b; *len = r;
    return 0;
}

/* --- helpers de sistema --- */

static int tcp_open(int port){
    int s = socket(AF_INET, SOCK_STREAM, 0);
    if(s < 0) return 0;
    struct sockaddr_in a;
    memset(&a,0,sizeof a);
    a.sin_family = AF_INET;
    a.sin_port = htons((unsigned short)port);
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    struct timeval tv = {0, 300000};
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    int ok = connect(s,(struct sockaddr*)&a,sizeof a) == 0;
    close(s);
    return ok;
}

static int run(const char *cmd){
    int st = system(cmd);
    if(st == -1) return -1;
    return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}

static int run_wait(const char *cmd){
    struct sigaction sa, old;
    int st;
    memset(&sa, 0, sizeof sa);
    sa.sa_handler = SIG_DFL;
    sigemptyset(&sa.sa_mask);
    sigaction(SIGCHLD, &sa, &old);
    st = system(cmd);
    sigaction(SIGCHLD, &old, NULL);
    if(st == -1) return -1;
    return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}

static int read_cmd(const char *cmd, char *buf, size_t n){
    FILE *f = popen(cmd, "r");
    if(!f) return -1;
    size_t r = fread(buf, 1, n - 1, f);
    buf[r] = 0;
    pclose(f);
    /* tira newlines do fim */
    while(r > 0 && (buf[r-1] == '\n' || buf[r-1] == '\r')) buf[--r] = 0;
    return (int)r;
}

static int agent_listening(int mode_bindsh){
    /* procura "bindsh 2222" / "bind 2323" em /proc */
    DIR *d = opendir("/proc");
    if(!d) return 0;
    struct dirent *e;
    const char *needle = mode_bindsh ? "bindsh" : "bind";
    int found = 0;
    while((e = readdir(d))){
        if(e->d_name[0] < '0' || e->d_name[0] > '9') continue;
        char p[64]; snprintf(p,sizeof p,"/proc/%s/cmdline", e->d_name);
        int fd = open(p, O_RDONLY);
        if(fd < 0) continue;
        char b[256]; ssize_t n = read(fd, b, sizeof b - 1);
        close(fd);
        if(n <= 0) continue;
        b[n] = 0;
        for(ssize_t i = 0; i < n; i++) if(b[i] == 0) b[i] = ' ';
        if(strstr(b, needle) && strstr(b, AGENT + 5)){ found = 1; break; }
    }
    closedir(d);
    return found;
}

static void kill_agent(void){
    DIR *d = opendir("/proc");
    if(!d) return;
    struct dirent *e;
    char me[24]; snprintf(me,sizeof me,"%d",(int)getpid());
    while((e = readdir(d))){
        if(e->d_name[0] < '0' || e->d_name[0] > '9') continue;
        if(!strcmp(e->d_name, me)) continue;
        char p[64]; snprintf(p,sizeof p,"/proc/%s/cmdline", e->d_name);
        int fd = open(p, O_RDONLY);
        if(fd < 0) continue;
        char b[256]; ssize_t n = read(fd, b, sizeof b - 1);
        close(fd);
        if(n <= 0) continue;
        b[n] = 0;
        for(ssize_t i = 0; i < n; i++) if(b[i] == 0) b[i] = ' ';
        if(strstr(b, "ra6") && strstr(b, "bindsh 2222")){
            kill(atoi(e->d_name), SIGKILL);
        }
    }
    closedir(d);
}

static void start_agent(int port){
    if(access(AGENT, X_OK) != 0) return;
    char cmd[256];
    if(port == 2222) snprintf(cmd,sizeof cmd,"%s bindsh 2222 >/dev/null 2>&1 &", AGENT);
    else             snprintf(cmd,sizeof cmd,"%s bind %d >/dev/null 2>&1 &", AGENT, port);
    (void)run(cmd);
    usleep(300000);
}

/* --- JSON --- */

static void jstr(char *dst, size_t n, const char *src){
    size_t o = 0;
    for(; src && *src && o + 2 < n; src++){
        unsigned char c = (unsigned char)*src;
        if(c == '"' || c == '\\'){ dst[o++] = '\\'; dst[o++] = (char)c; }
        else if(c < 0x20) dst[o++] = ' ';
        else dst[o++] = (char)c;
    }
    dst[o] = 0;
}

static void api_status(int c){
    int tvsh = tcp_open(2222);
    char agree[64] = "", ver[128] = "", model[128] = "", up[64] = "0";
    read_cmd(LINKDBE " " LINKDB " -g Developer/Agree 2>/dev/null", agree, sizeof agree);
    read_cmd("cat /etc/build-info 2>/dev/null", ver, sizeof ver);
    read_cmd("cat /proc/device-tree/model 2>/dev/null", model, sizeof model);
    read_cmd("cut -d. -f1 /proc/uptime 2>/dev/null", up, sizeof up);
    char ea[128], ev[256], em[256];
    jstr(ea,sizeof ea,agree); jstr(ev,sizeof ev,ver); jstr(em,sizeof em,model);
    char body[1200];
    int n = snprintf(body,sizeof body,
        "{\"root\":true,\"tvsh\":%s,\"port\":2222,"
        "\"devmode\":%s,\"devagree\":\"%s\",\"version\":\"%s\",\"model\":\"%s\","
        "\"uptime\":%ld,\"agent\":%s}",
        tvsh?"true":"false",
        (!strcmp(agree,"true"))?"true":"false", ea, ev, em,
        atol(up), agent_listening(1)?"true":"false");
    char hdr[256];
    int hl = snprintf(hdr,sizeof hdr,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
        "Content-Length: %d\r\nCache-Control: no-store\r\n"
        "Access-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n", n);
    send(c,hdr,(size_t)hl,0); send(c,body,(size_t)n,0);
}

static void api_plugins(int c){
    DIR *d = opendir("/nvram/plugins");
    char body[8192]; size_t o = 0;
    o += (size_t)snprintf(body+o,sizeof body-o,"{\"plugins\":[");
    int first = 1;
    if(d){
        struct dirent *e;
        while((e = readdir(d))){
            const char *n = e->d_name;
            size_t l = strlen(n);
            if(l < 5 || strcmp(n + l - 4, ".zip")) continue;
            char p[320]; snprintf(p,sizeof p,"/nvram/plugins/%s", n);
            struct stat st; if(stat(p,&st) < 0) continue;
            char id[64]; snprintf(id,sizeof id,"%.*s",(int)(l - 4), n);
            char t[128];
            snprintf(t,sizeof t,"/nvram/plugins/%.*s.unloaded",(int)(l - 4), n);
            o += (size_t)snprintf(body+o,sizeof body-o,
                "%s{\"id\":\"%s\",\"bytes\":%ld}", first?"":",", id, (long)st.st_size);
            first = 0;
            if(o > sizeof body - 256) break;
        }
        closedir(d);
    }
    o += (size_t)snprintf(body+o,sizeof body-o,"]}");
    char hdr[256];
    int hl = snprintf(hdr,sizeof hdr,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\n"
        "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        (int)o);
    send(c,hdr,(size_t)hl,0); send(c,body,o,0);
}

/* --- superroot (grsec off, por boot) ------------------------------------ */

static const char *SR_FLAGS[] = {
    "chroot_findtask", "chroot_deny_unix", "chroot_deny_mount",
    "chroot_deny_shmat", "chroot_deny_chroot", "chroot_enforce_chdir",
    "chroot_deny_chmod", "chroot_deny_mknod", "chroot_restrict_nice",
    "chroot_caps", "chroot_deny_bad_rename", "chroot_deny_sysctl", NULL
};
static const char *SR_OPT[] = { "chroot_deny_fchdir", "chroot_deny_pivot", NULL };

static int copy_file(const char *src, const char *dst, int mode){
    int in = open(src, O_RDONLY);
    if(in < 0) return -1;
    int out = open(dst, O_WRONLY|O_CREAT|O_TRUNC, mode);
    if(out < 0){ close(in); return -1; }
    char b[8192]; ssize_t n; int rc = 0;
    while((n = read(in, b, sizeof b)) > 0){
        if(write(out, b, (size_t)n) != n){ rc = -1; break; }
    }
    close(in); close(out);
    chmod(dst, (mode_t)mode);
    return rc;
}

/* /tmp e' volatil: se o srpatch sumiu no reboot, restaura de /nvram ou
 * de /tmp/miragem (o instalador deixa uma copia em /nvram). */
static int ensure_srpatch(void){
    const char *src[] = { "/nvram/miragem/srpatch", "/tmp/miragem/srpatch", NULL };
    int i;
    if(access(SRPATCH, X_OK) == 0) return 0;
    for(i = 0; src[i]; i++)
        if(access(src[i], R_OK) == 0 && copy_file(src[i], SRPATCH, 0755) == 0) return 0;
    return -1;
}

static void send_json(int c, const char *body){
    int n = (int)strlen(body);
    char hdr[256];
    int hl = snprintf(hdr,sizeof hdr,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\n"
        "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n", n);
    send(c,hdr,(size_t)hl,0); send(c,body,(size_t)n,0);
}

/* --- zipapp / dlna (helpers em /tmp/miragem) ---------------------------- */

static int valid_slot(const char *s){
    size_t i;
    if(!s || !*s) return 0;
    if(!strcmp(s, ".") || !strcmp(s, "..")) return 0;
    if(strlen(s) >= 64) return 0;
    for(i = 0; s[i]; i++){
        unsigned char ch = (unsigned char)s[i];
        if(!(isalnum(ch) || ch == '.' || ch == '_' || ch == '-')) return 0;
    }
    return 1;
}

static const char *BOOL_KEYS[] = {
    "staged","applied","mounted","bound","cache","has_mod","has_ccc",
    "backup","backup_active","enabled","app_active","running","binary", NULL
};

static int is_bool_key(const char *k){
    int i;
    for(i = 0; BOOL_KEYS[i]; i++) if(!strcmp(k, BOOL_KEYS[i])) return 1;
    return 0;
}

static int run_capture(const char *cmd, char *buf, size_t n){
    FILE *f;
    size_t r;
    int st;
    struct sigaction sa, old;
    /* SIGCHLD esta' em SIG_IGN no main; pclose precisa do wait. */
    memset(&sa, 0, sizeof sa);
    sa.sa_handler = SIG_DFL;
    sigemptyset(&sa.sa_mask);
    sigaction(SIGCHLD, &sa, &old);
    f = popen(cmd, "r");
    if(!f){ sigaction(SIGCHLD, &old, NULL); return -1; }
    r = fread(buf, 1, n - 1, f);
    buf[r] = 0;
    st = pclose(f);
    sigaction(SIGCHLD, &old, NULL);
    if(st == -1) return -1;
    return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}

/* Converte "chave=valor" (uma por linha) em objeto JSON. */
static void kv_to_json(const char *kv, char *out, size_t n){
    size_t o = 0;
    int first = 1;
    const char *p = kv;
    out[o++] = '{';
    while(*p && o + 16 < n){
        const char *e = strchr(p, '\n');
        size_t len = e ? (size_t)(e - p) : strlen(p);
        const char *eq;
        while(len > 0 && p[len-1] == '\r') len--;
        eq = (const char *)memchr(p, '=', len);
        if(eq){
            size_t kl = (size_t)(eq - p), vl = len - kl - 1, k;
            if(kl > 0 && kl < 40 && vl < 900){
                char key[40], val[900];
                int ok = 1;
                memcpy(key, p, kl); key[kl] = 0;
                memcpy(val, eq + 1, vl); val[vl] = 0;
                for(k = 0; k < kl; k++)
                    if(!isalnum((unsigned char)key[k]) && key[k] != '_'){ ok = 0; break; }
                if(ok){
                    if(!first) out[o++] = ',';
                    o += (size_t)snprintf(out + o, n - o, "\"%s\":", key);
                    if(is_bool_key(key)){
                        o += (size_t)snprintf(out + o, n - o, "%s", atoi(val) ? "true" : "false");
                    } else {
                        char ev[920];
                        jstr(ev, sizeof ev, val);
                        o += (size_t)snprintf(out + o, n - o, "\"%s\"", ev);
                    }
                    first = 0;
                }
            }
        }
        p = e ? e + 1 : p + len;
    }
    out[o] = 0;
    if(o + 1 < n){ out[o++] = '}'; out[o] = 0; }
}

static void default_zip_slot(char *slot, size_t n){
    slot[0] = 0;
    (void)read_cmd("cat " ZIPAPP_SLOT " 2>/dev/null", slot, n);
    if(!valid_slot(slot)) snprintf(slot, n, "2213");
}

/* Junta um objeto JSON (ex.: "{}" ou {"a":1}) a um prefixo sem fechar. */
static void merge_json(char *out, size_t n, const char *prefix, const char *obj){
    size_t ol = strlen(obj);
    if(ol <= 2) snprintf(out, n, "%s}", prefix);
    else snprintf(out, n, "%s,%s", prefix, obj + 1);
}

static void api_zipapp_status(int c, const char *slot_in){
    char slot[64], kv[4096], js[6144], body[7168], cmd[300], pre[256];
    int rc;
    if(slot_in && valid_slot(slot_in)) snprintf(slot, sizeof slot, "%s", slot_in);
    else default_zip_slot(slot, sizeof slot);
    snprintf(cmd, sizeof cmd, "%s status %s 2>&1", ZIPAPP_SH, slot);
    rc = run_capture(cmd, kv, sizeof kv);
    kv_to_json(kv, js, sizeof js);
    snprintf(pre, sizeof pre, "{\"ok\":%s,\"helper\":%s",
        rc == 0 ? "true" : "false",
        access(ZIPAPP_SH, X_OK) == 0 ? "true" : "false");
    merge_json(body, sizeof body, pre, js);
    send_json(c, body);
}

static void api_zipapp_action(int c, const char *sub){
    char op[16] = "", slot[64] = "", kv[4096], st[6144], body[12288], pre[512];
    char cmd[300], log[1400], elog[1500];
    int rc, rc2;
    if(sscanf(sub, "%15[^/]/%63s", op, slot) != 2 || !valid_slot(slot) ||
       (strcmp(op, "apply") && strcmp(op, "restore"))){
        send_json(c, "{\"ok\":false,\"msg\":\"uso: apply|restore/<slot>\"}");
        return;
    }
    snprintf(cmd, sizeof cmd, "%s %s %s 2>&1", ZIPAPP_SH, op, slot);
    rc = run_capture(cmd, kv, sizeof kv);
    snprintf(log, sizeof log, "%s", kv);
    snprintf(cmd, sizeof cmd, "%s status %s 2>&1", ZIPAPP_SH, slot);
    rc2 = run_capture(cmd, kv, sizeof kv);
    if(rc2 != 0) rc = rc2;
    kv_to_json(kv, st, sizeof st);
    jstr(elog, sizeof elog, log);
    snprintf(pre, sizeof pre,
        "{\"ok\":%s,\"op\":\"%s\",\"msg\":\"%s %s: %s\",\"log\":\"%s\"",
        rc == 0 ? "true" : "false", op, op, slot, rc == 0 ? "ok" : "falhou",
        elog);
    merge_json(body, sizeof body, pre, st);
    send_json(c, body);
}

static void api_dlna_status(int c){
    char kv[2048], js[3072], body[4096], cmd[200], pre[256];
    int rc;
    snprintf(cmd, sizeof cmd, "%s status 2>&1", DLNA_SH);
    rc = run_capture(cmd, kv, sizeof kv);
    kv_to_json(kv, js, sizeof js);
    snprintf(pre, sizeof pre, "{\"ok\":%s,\"helper\":%s",
        rc == 0 ? "true" : "false",
        access(DLNA_SH, X_OK) == 0 ? "true" : "false");
    merge_json(body, sizeof body, pre, js);
    send_json(c, body);
}

static void api_dlna_action(int c, const char *sub){
    char kv[2048], st[3072], body[6144], cmd[220], log[900], elog[950], pre[1200];
    int rc, rc2;
    if(strcmp(sub, "apply") && strcmp(sub, "restore")){
        send_json(c, "{\"ok\":false,\"msg\":\"uso: apply|restore\"}");
        return;
    }
    snprintf(cmd, sizeof cmd, "%s %s 2>&1", DLNA_SH, sub);
    rc = run_capture(cmd, kv, sizeof kv);
    snprintf(log, sizeof log, "%s", kv);
    snprintf(cmd, sizeof cmd, "%s status 2>&1", DLNA_SH);
    rc2 = run_capture(cmd, kv, sizeof kv);
    if(rc2 != 0) rc = rc2;
    kv_to_json(kv, st, sizeof st);
    jstr(elog, sizeof elog, log);
    snprintf(pre, sizeof pre,
        "{\"ok\":%s,\"op\":\"%s\",\"msg\":\"dlna %s: %s\",\"log\":\"%s\"",
        rc == 0 ? "true" : "false", sub, sub, rc == 0 ? "ok" : "falhou",
        elog);
    merge_json(body, sizeof body, pre, st);
    send_json(c, body);
}

static int screen_running(void){
    char pid[64] = "";
    int i;
    read_cmd("pidof fbserve 2>/dev/null", pid, sizeof pid);
    for(i = 0; pid[i]; i++) if(isspace((unsigned char)pid[i])){ pid[i] = 0; break; }
    return pid[0] != 0;
}

static void screen_kv(char *kv, size_t n){
    char pid[64] = "", cmd[300] = "", cl[512] = "", bpp[8] = "32";
    int running, i;
    read_cmd("pidof fbserve 2>/dev/null", pid, sizeof pid);
    for(i = 0; pid[i]; i++) if(isspace((unsigned char)pid[i])){ pid[i] = 0; break; }
    running = pid[0] != 0;
    if(running){
        snprintf(cmd, sizeof cmd, "tr '\\0' ' ' < /proc/%s/cmdline 2>/dev/null", pid);
        read_cmd(cmd, cl, sizeof cl);
        if(strstr(cl, "-16")) snprintf(bpp, sizeof bpp, "16");
    }
    snprintf(kv, n, "running=%d\nbinary=%d\nport=2331\nbpp=%s\npid=%s\n",
             running, access(SCREEN_BIN, X_OK) == 0, bpp, running ? pid : "");
}

static void api_screen_status(int c){
    char kv[1024], js[1536], body[3072], pre[160];
    screen_kv(kv, sizeof kv);
    kv_to_json(kv, js, sizeof js);
    snprintf(pre, sizeof pre, "{\"ok\":true,\"helper\":%s",
             access(SCREEN_BIN, X_OK) == 0 ? "true" : "false");
    merge_json(body, sizeof body, pre, js);
    send_json(c, body);
}

static void api_screen_action(int c, const char *sub){
    char kv[1024], js[1536], body[3072], pre[256];
    if(strcmp(sub, "start") && strcmp(sub, "stop")){
        send_json(c, "{\"ok\":false,\"msg\":\"uso: start|stop\"}");
        return;
    }
    if(!strcmp(sub, "start")){
        if(access(SCREEN_BIN, X_OK) != 0){
            send_json(c, "{\"ok\":false,\"msg\":\"fbserve ausente (rode install_manager.sh)\"}");
            return;
        }
        int i;
        run("killall fbserve 2>/dev/null");
        run("nohup " SCREEN_BIN " -d /dev/fb1 -p 2331 -f 10 -q >>/tmp/miragem/fbserve.log 2>&1 &");
        for(i = 0; i < 20 && !screen_running(); i++) usleep(50000);
    } else {
        int i;
        run("killall fbserve 2>/dev/null");
        for(i = 0; i < 20 && screen_running(); i++) usleep(50000);
    }
    screen_kv(kv, sizeof kv);
    kv_to_json(kv, js, sizeof js);
    snprintf(pre, sizeof pre, "{\"ok\":true,\"op\":\"%s\"", sub);
    merge_json(body, sizeof body, pre, js);
    send_json(c, body);
}

typedef struct {
    char id[64], build[64], kernel[64], os[32], lock[32];
    int supported, lock_optional, ghostlock_version;
} target_t;

static void target_load(target_t *t){
    char buf[1024], *p;
    memset(t, 0, sizeof *t);
    if(read_cmd("cat " TARGET_ENV " 2>/dev/null", buf, sizeof buf) < 0) return;
    for(p = strtok(buf, "\n"); p; p = strtok(NULL, "\n")){
        char *eq = strchr(p, '=');
        const char *v;
        if(!eq) continue;
        *eq = 0; v = eq + 1;
        if(!strcmp(v, "none")) v = "";
        if(!strcmp(p, "id")) snprintf(t->id, sizeof t->id, "%s", v);
        else if(!strcmp(p, "build")) snprintf(t->build, sizeof t->build, "%s", v);
        else if(!strcmp(p, "kernel")) snprintf(t->kernel, sizeof t->kernel, "%s", v);
        else if(!strcmp(p, "os")) snprintf(t->os, sizeof t->os, "%s", v);
        else if(!strcmp(p, "lock")) snprintf(t->lock, sizeof t->lock, "%s", v);
        else if(!strcmp(p, "supported")) t->supported = atoi(v);
        else if(!strcmp(p, "lock_optional")) t->lock_optional = atoi(v);
        else if(!strcmp(p, "ghostlock_version")) t->ghostlock_version = atoi(v);
    }
}

/* O build-info da TV pode ter prefixo diferente (DDG vs G1G); compara o
 * sufixo depois do ponto (ex.: 04E05537A), que e' o codigo do software. */
static int target_build_ok(const target_t *t){
    char info[256] = "";
    const char *suffix;
    if(!t->build[0]) return 0;
    read_cmd("cat /etc/build-info 2>/dev/null", info, sizeof info);
    suffix = strrchr(t->build, '.');
    suffix = suffix ? suffix + 1 : t->build;
    return strstr(info, suffix) != NULL;
}

static int target_kernel_ok(const target_t *t){
    char ver[256] = "";
    if(!t->kernel[0]) return 0;
    read_cmd("head -1 /proc/version 2>/dev/null", ver, sizeof ver);
    return strstr(ver, t->kernel) != NULL;
}

static int target_version_ok(const target_t *t){
    int legacy = !strcmp(t->id, "h536x-15.0.4.5537") &&
                 !strcmp(t->kernel, "4.9.118") &&
                 strstr(t->build, "04E05537A") != NULL;
    if(legacy) return t->ghostlock_version == 0 || t->ghostlock_version == 1;
    return t->ghostlock_version == 2;
}

static int target_ready(const target_t *t){
    return t->supported == 1 && t->lock[0] && target_version_ok(t) &&
           target_build_ok(t) && target_kernel_ok(t);
}

static int seg_ok(const char *s, size_t max){
    size_t i;
    if(!s || !*s || strlen(s) >= max) return 0;
    for(i = 0; s[i]; i++){
        unsigned char c = (unsigned char)s[i];
        if(!(isalnum(c) || c == '.' || c == '-' || c == '_')) return 0;
    }
    return 1;
}

static void api_superroot(int c);

static void api_superroot_target(int c, const char *path){
    char tmp[512], *parts[5] = {0}, *p;
    int n = 0;
    FILE *f;
    snprintf(tmp, sizeof tmp, "%s", path);
    p = tmp;
    parts[n++] = p;
    while(*p && n < 5){
        if(*p == '/'){ *p = 0; parts[n++] = p + 1; }
        p++;
    }
    if(n != 5 || !seg_ok(parts[0], 64) || !seg_ok(parts[1], 64) ||
       !seg_ok(parts[2], 64) || !seg_ok(parts[3], 32) ||
       (strcmp(parts[4], "0") && strcmp(parts[4], "1")) ||
       (strcmp(parts[3], "none") && (strncmp(parts[3], "0x", 2) || strlen(parts[3]) < 4))){
        send_json(c, "{\"ok\":false,\"msg\":\"uso: target/<id>/<build>/<kernel>/<lock|none>/<0|1>\"}");
        return;
    }
    f = fopen(TARGET_ENV, "w");
    if(!f){ send_json(c, "{\"ok\":false,\"msg\":\"nao escrevi target.env\"}"); return; }
    fprintf(f, "id=%s\nghostlock_version=%d\nbuild=%s\nkernel=%s\nsupported=%s\nlock=%s\n",
            parts[0], !strcmp(parts[0], "h536x-15.0.4.5537") ? 1 : 2,
            parts[1], parts[2], parts[4], parts[3]);
    fclose(f);
    chmod(TARGET_ENV, 0644);
    api_superroot(c);
}

static int sr_get(const char *name, char *buf, size_t n){
    char cmd[256];
    snprintf(cmd,sizeof cmd,"cat %s/%s 2>/dev/null", GRSYS, name);
    buf[0] = 0;
    return read_cmd(cmd, buf, n) < 0 ? -1 : 0;
}

static int sr_set(const char *name, int val){
    char cmd[256];
    snprintf(cmd,sizeof cmd,"echo %d > %s/%s 2>/dev/null", val, GRSYS, name);
    return run(cmd);
}

static int sr_pids(void){
    char b[32];
    if(read_cmd("ls -d /proc/[0-9]* 2>/dev/null | wc -l", b, sizeof b) < 0) return -1;
    return atoi(b);
}

static void sr_status_fields(char *body, size_t n){
    char ft[32] = "", lk[32] = "", p1[64] = "";
    target_t t;
    int build_ok, kern_ok, ver_ok;
    sr_get("chroot_findtask", ft, sizeof ft);
    sr_get("grsec_lock", lk, sizeof lk);
    read_cmd("cat /proc/1/comm 2>/dev/null", p1, sizeof p1);
    target_load(&t);
    build_ok = target_build_ok(&t);
    kern_ok = target_kernel_ok(&t);
    ver_ok = target_version_ok(&t);
    int pids = sr_pids();
    int active = !strcmp(ft, "0");
    char ep1[128]; jstr(ep1, sizeof ep1, p1);
    char eid[160], elock[80]; jstr(eid, sizeof eid, t.id); jstr(elock, sizeof elock, t.lock);
    snprintf(body, n,
        "\"active\":%s,\"findtask\":%s,\"lock\":%s,\"pids\":%d,\"pid1\":\"%s\","
        "\"binary\":%s,\"path\":\"" SRPATCH "\","
        "\"target\":\"%s\",\"supported\":%s,\"build_ok\":%s,\"kernel_ok\":%s,"
        "\"match\":%s,\"lock_addr\":\"%s\",\"lock_optional\":%s",
        active ? "true" : "false",
        ft[0] ? ft : "null",
        lk[0] ? lk : "null",
        pids, ep1,
        access(SRPATCH, X_OK) == 0 ? "true" : "false",
        eid,
        (t.supported == 1 && ver_ok) ? "true" : "false",
        build_ok ? "true" : "false",
        kern_ok ? "true" : "false",
        (build_ok && kern_ok) ? "true" : "false",
        elock,
        t.lock_optional ? "true" : "false");
}

static void api_superroot(int c){
    char st[1024], body[1280];
    sr_status_fields(st, sizeof st);
    snprintf(body, sizeof body, "{\"ok\":true,%s}", st);
    send_json(c, body);
}

static int sr_ensure(const char *name, int tries){
    char cmd[256], v[32];
    int i;
    for(i = 0; i < tries; i++){
        if(sr_get(name, v, sizeof v) == 0 && !strcmp(v, "0")) return 1;
        snprintf(cmd, sizeof cmd, SRPATCH " step %s --no-prim", name);
        (void)run(cmd);
    }
    return sr_get(name, v, sizeof v) == 0 && !strcmp(v, "0");
}

static void api_superroot_action(int c, const char *sub, const char *lockaddr){
    int ok = 1, i;
    char log[1024];
    target_t t;
    log[0] = 0;
    const char *mode = "?";

    target_load(&t);
    if(!strncmp(sub, "apply", 5)){
        char st0[1024], body0[1400];
        if(!t.supported || !target_version_ok(&t)){
            sr_status_fields(st0, sizeof st0);
            snprintf(body0, sizeof body0,
                "{\"ok\":false,\"mode\":\"blocked\",\"msg\":\"kernel alvo sem superroot ou ghostlock_version invalida (nao portado)\",%s}", st0);
            send_json(c, body0); return;
        }
        if(!target_build_ok(&t) || !target_kernel_ok(&t)){
            sr_status_fields(st0, sizeof st0);
            snprintf(body0, sizeof body0,
                "{\"ok\":false,\"mode\":\"blocked\",\"msg\":\"build/kernel nao confere com o alvo\",%s}", st0);
            send_json(c, body0); return;
        }
        if(!strcmp(sub, "apply/lock") && !t.lock[0]){
            sr_status_fields(st0, sizeof st0);
            snprintf(body0, sizeof body0,
                "{\"ok\":false,\"mode\":\"blocked\",\"msg\":\"alvo sem endereco de lock; use por corridas\",%s}", st0);
            send_json(c, body0); return;
        }
        if(!strcmp(sub, "apply/lock") && t.lock[0] && strcasecmp(lockaddr, t.lock)){
            sr_status_fields(st0, sizeof st0);
            snprintf(body0, sizeof body0,
                "{\"ok\":false,\"mode\":\"blocked\",\"msg\":\"endereco de lock diferente do alvo\",%s}", st0);
            send_json(c, body0); return;
        }
    }

    if(access(SRPATCH, X_OK) != 0){
        char st[1200], body[1500];
        sr_status_fields(st, sizeof st);
        snprintf(body, sizeof body,
            "{\"ok\":false,\"mode\":\"none\",\"msg\":\"" SRPATCH " ausente ou sem +x\",%s}", st);
        send_json(c, body);
        return;
    }

    if(!strcmp(sub, "apply/lock")){
        mode = "lock";
        char v[32];
        /* 1) lock (1 corrida) */
        if(sr_get("grsec_lock", v, sizeof v) != 0 || strcmp(v, "0")){
            char lc[128];
            snprintf(lc, sizeof lc, SRPATCH " w %s 0", lockaddr);
            (void)run(lc); (void)run(lc);
            usleep(50000);
            if(sr_get("grsec_lock", v, sizeof v) != 0 || strcmp(v, "0"))
                { ok = 0; strncat(log, "lock falhou; ", sizeof log - strlen(log) - 1); }
        }
        /* 2) caps e gate de sysctl sao pre-requisito para o echo (1 corrida cada) */
        if(ok && !sr_ensure("chroot_caps", 4))
            { ok = 0; strncat(log, "caps falhou; ", sizeof log - strlen(log) - 1); }
        if(ok && !sr_ensure("chroot_deny_sysctl", 4))
            { ok = 0; strncat(log, "sysctl gate falhou; ", sizeof log - strlen(log) - 1); }
        /* 3) o resto por echo (sysctl); segue mesmo se uma falhar */
        for(i = 0; SR_FLAGS[i]; i++){
            if(!strcmp(SR_FLAGS[i], "chroot_caps") || !strcmp(SR_FLAGS[i], "chroot_deny_sysctl")) continue;
            if(sr_get(SR_FLAGS[i], v, sizeof v) == 0 && !strcmp(v, "0")) continue;
            (void)sr_set(SR_FLAGS[i], 0);
            usleep(50000);
            if(sr_get(SR_FLAGS[i], v, sizeof v) != 0 || strcmp(v, "0")){
                ok = 0;
                strncat(log, SR_FLAGS[i], sizeof log - strlen(log) - 1);
                strncat(log, " ", sizeof log - strlen(log) - 1);
            }
        }
        for(i = 0; SR_OPT[i]; i++) (void)sr_set(SR_OPT[i], 0);
    } else if(!strcmp(sub, "apply/races")){
        mode = "races";
        for(i = 0; SR_FLAGS[i]; i++){
            char v[32];
            if(sr_get(SR_FLAGS[i], v, sizeof v) == 0 && !strcmp(v, "0")) continue;
            if(!sr_ensure(SR_FLAGS[i], 4)){
                ok = 0;
                strncat(log, SR_FLAGS[i], sizeof log - strlen(log) - 1);
                strncat(log, " ", sizeof log - strlen(log) - 1);
            }
        }
        for(i = 0; SR_OPT[i]; i++) (void)sr_ensure(SR_OPT[i], 2);
    } else if(!strcmp(sub, "restore")){
        mode = "restore";
        /* ordem importa: caps e sysctl por ultimo, senao os echos seguintes falham */
        for(i = 0; SR_FLAGS[i]; i++){
            if(!strcmp(SR_FLAGS[i], "chroot_caps") || !strcmp(SR_FLAGS[i], "chroot_deny_sysctl")) continue;
            (void)sr_set(SR_FLAGS[i], 1);
        }
        for(i = 0; SR_OPT[i]; i++) (void)sr_set(SR_OPT[i], 1);
        (void)sr_set("chroot_deny_sysctl", 1);
        (void)sr_set("grsec_lock", 1);
        (void)sr_set("chroot_caps", 1);   /* caps por ultimo: bloqueia os echos seguintes */
    } else {
        char st[1200], body[1500];
        sr_status_fields(st, sizeof st);
        snprintf(body, sizeof body, "{\"ok\":false,\"mode\":\"unknown\",%s}", st);
        send_json(c, body);
        return;
    }

    char st[1200], body[1900], elog[1100];
    if(!strncmp(sub, "apply", 5)){
        char ft[32] = "";
        sr_get("chroot_findtask", ft, sizeof ft);
        if(strcmp(ft, "0")){
            ok = 0;
            strncat(log, "verificacao: findtask!=0 (offsets?)", sizeof log - strlen(log) - 1);
        }
    }
    sr_status_fields(st, sizeof st);
    jstr(elog, sizeof elog, log);
    snprintf(body, sizeof body, "{\"ok\":%s,\"mode\":\"%s\",\"msg\":\"%s\",%s}",
        ok ? "true" : "false", mode, elog, st);
    send_json(c, body);
}

static void api_action(int c, const char *what){
    char body[512];
    if(!strcmp(what, "tvsh/start")){
        int up = tcp_open(2222);
        if(!up) start_agent(2222);
        int now = tcp_open(2222);
        snprintf(body,sizeof body,
            "{\"ok\":%s,\"tvsh\":%s,\"msg\":\"%s\"}", now?"true":"false", now?"true":"false",
            now ? "shell ativo na 2222" : "nao subiu (agente ausente?)");
    } else if(!strcmp(what, "tvsh/stop")){
        kill_agent();
        usleep(250000);
        int up = tcp_open(2222);
        snprintf(body,sizeof body,"{\"ok\":true,\"tvsh\":%s,\"msg\":\"%s\"}",
            up?"true":"false", up ? "ainda ativo" : "shell encerrado");
    } else if(!strcmp(what, "devmode")){
        int a = run(LINKDBE " " LINKDB " -s Developer/Agree true");
        int b = run(LINKDBE " " LINKDB " -s Developer/Installer true");
        snprintf(body,sizeof body,
            "{\"ok\":%s,\"msg\":\"%s\"}", (a==0&&b==0)?"true":"false",
            (a==0&&b==0) ? "flags gravadas; reinicie a TV para o instalador subir"
                         : "falha ao gravar as flags");
    } else if(!strcmp(what, "ping")){
        snprintf(body,sizeof body,"{\"ok\":true,\"msg\":\"pong\"}");
    } else {
        snprintf(body,sizeof body,"{\"ok\":false,\"msg\":\"acao desconhecida\"}");
    }
    int n = (int)strlen(body);
    char hdr[256];
    int hl = snprintf(hdr,sizeof hdr,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\n"
        "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n", n);
    send(c,hdr,(size_t)hl,0); send(c,body,(size_t)n,0);
}

static void send_file(int c, const char *path){
    char *buf = NULL; long len = 0;
    if(readfile(path, &buf, &len) < 0){
        const char *m = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nnot found";
        send(c,m,strlen(m),0);
        return;
    }
    char hdr[256];
    int hl = snprintf(hdr,sizeof hdr,
        "HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %ld\r\n"
        "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        ctype(path), len);
    send(c,hdr,(size_t)hl,0);
    long o = 0;
    while(o < len){ ssize_t w = send(c, buf + o, (size_t)(len - o), 0); if(w <= 0) break; o += w; }
    free(buf);
}

/* --- tweaks (loja de tweaks) ------------------------------------------- */

#define TWEAKS_DIR  "/nvram/miragem/tweaks"
#define TWEAKS_RUN  "/tmp/miragem/tweaks"
#define TWEAKS_CONF TWEAKS_DIR "/repos.conf"
#define TWEAK_DEF_NAME "Miragem Tweaks"
#define TWEAK_DEF_URL  "https://raw.githubusercontent.com/teogabrielofc/miragem-tweaks/main/index.json"

static int tw_valid_id(const char *s){
    if(!s || !*s || strlen(s) > 63) return 0;
    if(!strcmp(s, ".") || !strcmp(s, "..")) return 0;
    for(; *s; s++){
        char c = *s;
        if(!(isalnum((unsigned char)c) || c == '.' || c == '_' || c == '-')) return 0;
    }
    return 1;
}

static void tw_url_decode(const char *in, char *out, size_t n){
    size_t o = 0;
    while(*in && o + 1 < n){
        if(*in == '%' && isxdigit((unsigned char)in[1]) && isxdigit((unsigned char)in[2])){
            char h[3]; h[0] = in[1]; h[1] = in[2]; h[2] = 0;
            out[o++] = (char)strtol(h, NULL, 16);
            in += 3;
        } else if(*in == '+'){
            out[o++] = ' '; in++;
        } else {
            out[o++] = *in++;
        }
    }
    out[o] = 0;
}

static int tw_form_get(const char *body, const char *key, char *out, size_t n){
    size_t kl = strlen(key);
    const char *p = body;
    out[0] = 0;
    if(!body) return 0;
    while(p && *p){
        const char *amp = strchr(p, '&');
        size_t len = amp ? (size_t)(amp - p) : strlen(p);
        const char *eq = memchr(p, '=', len);
        if(eq && (size_t)(eq - p) == kl && !strncmp(p, key, kl)){
            const char *v = eq + 1;
            size_t vl = amp ? (size_t)(amp - v) : strlen(v);
            char *tmp = malloc(vl + 1);
            if(!tmp) return 0;
            memcpy(tmp, v, vl); tmp[vl] = 0;
            tw_url_decode(tmp, out, n);
            free(tmp);
            return 1;
        }
        if(!amp) break;
        p = amp + 1;
    }
    return 0;
}

static int tw_write(const char *path, const char *data, size_t len, int mode){
    int fd = open(path, O_WRONLY|O_CREAT|O_TRUNC, mode);
    if(fd < 0) return -1;
    size_t o = 0;
    while(o < len){
        ssize_t w = write(fd, data + o, len - o);
        if(w <= 0) break;
        o += (size_t)w;
    }
    close(fd);
    chmod(path, (mode_t)mode);
    return (o == len) ? 0 : -1;
}

static int tw_b64_to_file(const char *b64, const char *path){
    char tmp[256], cmd[512];
    snprintf(tmp, sizeof tmp, "/tmp/miragem/tweaks/.b64.%ld", (long)getpid());
    if(tw_write(tmp, b64 ? b64 : "", b64 ? strlen(b64) : 0, 0600) != 0) return -1;
    snprintf(cmd, sizeof cmd, "/bin/busybox base64 -d '%s' > '%s' 2>/dev/null", tmp, path);
    int rc = run_wait(cmd);
    unlink(tmp);
    return rc;
}

static int tw_run_script(const char *path, char *out, size_t n){
    char log[256], cmd[512];
    snprintf(log, sizeof log, "/tmp/miragem/tweaks/.run.%ld", (long)getpid());
    snprintf(cmd, sizeof cmd,
        "/bin/sh -c '/bin/sh \"$1\" > \"$2\" 2>&1 & p=$!; (/bin/sleep 30; kill -9 $p 2>/dev/null) & w=$!; wait $p; r=$?; kill $w 2>/dev/null; exit $r' /bin/sh '%s' '%s'",
        path, log);
    int rc = run_wait(cmd);
    int fd = open(log, O_RDONLY);
    size_t o = 0;
    if(fd >= 0){
        ssize_t r;
        while(o + 1 < n && (r = read(fd, out + o, n - o - 1)) > 0) o += (size_t)r;
        close(fd);
    }
    out[o] = 0;
    unlink(log);
    return rc;
}

static int tw_find_youtube(void){
    DIR *d = opendir("/proc");
    struct dirent *e;
    int pid = 0;
    if(!d) return 0;
    while((e = readdir(d))){
        char p[64], c[32];
        int fd;
        ssize_t r;
        if(e->d_name[0] < '0' || e->d_name[0] > '9') continue;
        snprintf(p, sizeof p, "/proc/%s/comm", e->d_name);
        fd = open(p, O_RDONLY);
        if(fd < 0) continue;
        r = read(fd, c, sizeof c - 1);
        close(fd);
        if(r <= 0) continue;
        c[r] = 0;
        if(strstr(c, "loader_app")){ pid = atoi(e->d_name); break; }
    }
    closedir(d);
    return pid;
}

static void tw_repos_json(int c){
    char *buf = NULL;
    long len = 0;
    char body[8192];
    size_t o = 0;
    int first = 1;
    o += (size_t)snprintf(body+o, sizeof body-o, "{\"repos\":[");
    if(readfile(TWEAKS_CONF, &buf, &len) == 0 && len > 0){
        char *copy = strdup(buf), *save = NULL, *line;
        for(line = strtok_r(copy, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
            char *p1 = strchr(line, '|');
            char *p2 = p1 ? strchr(p1 + 1, '|') : NULL;
            char nm[256], ur[1024];
            if(!p1 || !p2) continue;
            *p1 = 0; *p2 = 0;
            jstr(nm, sizeof nm, p1 + 1);
            jstr(ur, sizeof ur, p2 + 1);
            o += (size_t)snprintf(body+o, sizeof body-o,
                "%s{\"enabled\":%s,\"name\":\"%s\",\"url\":\"%s\"}",
                first ? "" : ",", atoi(line) ? "true" : "false", nm, ur);
            first = 0;
            if(o > sizeof body - 256) break;
        }
        free(copy);
    } else {
        char nm[128], ur[1024];
        jstr(nm, sizeof nm, TWEAK_DEF_NAME);
        jstr(ur, sizeof ur, TWEAK_DEF_URL);
        o += (size_t)snprintf(body+o, sizeof body-o,
            "{\"enabled\":true,\"name\":\"%s\",\"url\":\"%s\"}", nm, ur);
    }
    free(buf);
    o += (size_t)snprintf(body+o, sizeof body-o, "]}");
    send_json(c, body);
}

static void api_tweaks_repos(int c, const char *method, const char *body){
    char action[32] = "", name[256] = "", url[1024] = "";
    char *buf = NULL;
    long len = 0;
    char out[16384];
    size_t o = 0;
    int found = 0, first = 1;
    if(!strcmp(method, "GET")){ tw_repos_json(c); return; }
    tw_form_get(body, "action", action, sizeof action);
    tw_form_get(body, "name", name, sizeof name);
    tw_form_get(body, "url", url, sizeof url);
    if(strncmp(url, "http://", 7) && strncmp(url, "https://", 8)){
        send_json(c, "{\"ok\":false,\"msg\":\"url invalida\"}");
        return;
    }
    (void)run("/bin/mkdir -p " TWEAKS_DIR);
    if(readfile(TWEAKS_CONF, &buf, &len) != 0 || len == 0){
        char def[1600];
        int dl = snprintf(def, sizeof def, "1|%s|%s\n", TWEAK_DEF_NAME, TWEAK_DEF_URL);
        (void)tw_write(TWEAKS_CONF, def, (size_t)dl, 0644);
        free(buf); buf = NULL; len = 0;
    }
    if(readfile(TWEAKS_CONF, &buf, &len) == 0 && len > 0){
        char *copy = strdup(buf), *save = NULL, *line;
        for(line = strtok_r(copy, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
            char *p1 = strchr(line, '|');
            char *p2 = p1 ? strchr(p1 + 1, '|') : NULL;
            char *u;
            if(!p1 || !p2) continue;
            u = p2 + 1;
            if(!strcmp(action, "remove") && !strcmp(u, url)){ found = 1; continue; }
            if(!strcmp(action, "toggle") && !strcmp(u, url)){ line[0] = (line[0] == '1') ? '0' : '1'; found = 1; }
            o += (size_t)snprintf(out+o, sizeof out-o, "%s%s", first ? "" : "\n", line);
            first = 0;
        }
        free(copy);
    }
    if(!strcmp(action, "add")){
        if(!name[0]) snprintf(name, sizeof name, "Repo");
        o += (size_t)snprintf(out+o, sizeof out-o, "%s1|%s|%s", first ? "" : "\n", name, url);
        first = 0;
        found = 1;
    }
    if(o > sizeof out - 1) o = sizeof out - 1;
    out[o] = 0;
    if(found) (void)tw_write(TWEAKS_CONF, out, o, 0644);
    free(buf);
    tw_repos_json(c);
}

static void api_tweaks_status(int c){
    char body[4096];
    size_t o = 0;
    int first = 1;
    DIR *d;
    struct dirent *e;
    int yt = tw_find_youtube();
    o += (size_t)snprintf(body+o, sizeof body-o, "{\"installed\":[");
    d = opendir(TWEAKS_RUN);
    if(d){
        while((e = readdir(d))){
            char p[512], id[128];
            if(e->d_name[0] == '.') continue;
            snprintf(p, sizeof p, "%s/%s/.installed", TWEAKS_RUN, e->d_name);
            if(access(p, R_OK) != 0) continue;
            jstr(id, sizeof id, e->d_name);
            o += (size_t)snprintf(body+o, sizeof body-o, "%s{\"id\":\"%s\"}", first ? "" : ",", id);
            first = 0;
        }
        closedir(d);
    }
    o += (size_t)snprintf(body+o, sizeof body-o,
        "],\"engine\":%s,\"youtube\":%d}",
        access("/tmp/miragem/tweakd", X_OK) == 0 ? "true" : "false", yt);
    send_json(c, body);
}

static void api_tweaks_run(int c, const char *body){
    char id[64] = "", kind[32] = "";
    char *script;
    char dir[256], path[300], cmd[512], installed[300];
    char eo[16384], resp[20000];
    char out[8192];
    int rc, n;
    script = malloc(2 * 1024 * 1024);
    if(!script){ send_json(c, "{\"ok\":false,\"msg\":\"sem memoria\"}"); return; }
    (void)run("/bin/mkdir -p " TWEAKS_RUN);
    tw_form_get(body, "id", id, sizeof id);
    tw_form_get(body, "kind", kind, sizeof kind);
    tw_form_get(body, "script", script, 2 * 1024 * 1024);
    if(!tw_valid_id(id) || (strcmp(kind, "install") && strcmp(kind, "restore"))){
        free(script);
        send_json(c, "{\"ok\":false,\"msg\":\"id/kind invalido\"}");
        return;
    }
    snprintf(dir, sizeof dir, TWEAKS_RUN "/%s", id);
    snprintf(path, sizeof path, "%s/%s.sh", dir, kind);
    snprintf(cmd, sizeof cmd, "/bin/mkdir -p '%s'", dir);
    (void)run(cmd);
    if(tw_b64_to_file(script, path) != 0){
        free(script);
        send_json(c, "{\"ok\":false,\"msg\":\"script invalido\"}");
        return;
    }
    free(script);
    chmod(path, 0755);
    rc = tw_run_script(path, out, sizeof out);
    jstr(eo, sizeof eo, out);
    snprintf(installed, sizeof installed, "%s/.installed", dir);
    if(rc == 0){
        if(!strcmp(kind, "install")) (void)tw_write(installed, "1\n", 2, 0644);
        else unlink(installed);
    }
    n = snprintf(resp, sizeof resp,
        "{\"ok\":%s,\"id\":\"%s\",\"kind\":\"%s\",\"rc\":%d,\"output\":\"%s\"}",
        rc == 0 ? "true" : "false", id, kind, rc, eo);
    (void)n;
    send_json(c, resp);
}

/* --- sysinfo / diag / logs / remote ------------------------------------ */

static void trim_end(char *s){
    size_t n = strlen(s);
    while(n > 0){
        unsigned char c = (unsigned char)s[n-1];
        if(c == '\n' || c == '\r' || c == '\t' || c == ' ' || c == 0) s[--n] = 0;
        else break;
    }
}

/* Le arquivo pequeno (inclusive /proc, onde st_size e' 0). */
static int read_text(const char *path, char *buf, size_t n){
    int fd;
    size_t o = 0;
    if(n == 0) return -1;
    buf[0] = 0;
    fd = open(path, O_RDONLY);
    if(fd < 0) return -1;
    while(o + 1 < n){
        ssize_t r = read(fd, buf + o, n - o - 1);
        if(r <= 0) break;
        o += (size_t)r;
    }
    close(fd);
    buf[o] = 0;
    trim_end(buf);
    return 0;
}

/* Le os ultimos n-1 bytes de um arquivo regular (logs). */
static int read_tail(const char *path, char *buf, size_t n){
    int fd, ok = 0;
    off_t sz, start;
    size_t o = 0;
    if(n == 0) return -1;
    buf[0] = 0;
    fd = open(path, O_RDONLY);
    if(fd < 0) return -1;
    sz = lseek(fd, 0, SEEK_END);
    if(sz < 0) sz = 0;
    start = sz > (off_t)(n - 1) ? sz - (off_t)(n - 1) : 0;
    if(lseek(fd, start, SEEK_SET) >= 0){
        while(o + 1 < n){
            ssize_t r = read(fd, buf + o, n - o - 1);
            if(r <= 0) break;
            o += (size_t)r;
        }
        ok = 1;
    }
    close(fd);
    buf[o] = 0;
    return ok ? 0 : -1;
}

/* Variante de jstr que preserva quebras de linha (logs/XML do ECP). */
static void jtext(char *dst, size_t n, const char *src, size_t len){
    size_t o = 0, i;
    for(i = 0; i < len && src[i] && o + 6 < n; i++){
        unsigned char ch = (unsigned char)src[i];
        if(ch == '"' || ch == '\\'){ dst[o++] = '\\'; dst[o++] = (char)ch; }
        else if(ch == '\n'){ dst[o++] = '\\'; dst[o++] = 'n'; }
        else if(ch == '\r'){ dst[o++] = '\\'; dst[o++] = 'r'; }
        else if(ch == '\t'){ dst[o++] = '\\'; dst[o++] = 't'; }
        else if(ch < 0x20) dst[o++] = ' ';
        else dst[o++] = (char)ch;
    }
    dst[o] = 0;
}

static void meminfo_kb(int *total, int *free_kb){
    char buf[4096], *p;
    *total = *free_kb = 0;
    if(read_text("/proc/meminfo", buf, sizeof buf) != 0) return;
    p = strstr(buf, "MemTotal:");
    if(p) *total = atoi(p + 9);
    p = strstr(buf, "MemFree:");
    if(p) *free_kb = atoi(p + 8);
}

static void disk_kb(const char *path, int *total, int *free_kb){
    struct statvfs v;
    *total = *free_kb = 0;
    if(statvfs(path, &v) != 0) return;
    *total = (int)((unsigned long long)v.f_blocks *
                   (unsigned long long)v.f_frsize / 1024ULL);
    *free_kb = (int)((unsigned long long)v.f_bavail *
                     (unsigned long long)v.f_frsize / 1024ULL);
}

static int read_temp_c(double *out){
    char buf[64];
    if(read_text("/sys/class/thermal/thermal_zone0/temp", buf, sizeof buf) != 0 ||
       !buf[0]) return 0;
    *out = (double)atoi(buf) / 1000.0;
    return 1;
}

static int find_app_pid(void){
    DIR *d = opendir("/proc");
    struct dirent *e;
    int pid = 0;
    if(!d) return 0;
    while((e = readdir(d))){
        char p[64], c[64];
        int fd;
        ssize_t r;
        if(e->d_name[0] < '0' || e->d_name[0] > '9') continue;
        snprintf(p, sizeof p, "/proc/%s/comm", e->d_name);
        fd = open(p, O_RDONLY);
        if(fd < 0) continue;
        r = read(fd, c, sizeof c - 1);
        close(fd);
        if(r <= 0) continue;
        c[r] = 0;
        if(strstr(c, "Application")){ pid = atoi(e->d_name); break; }
    }
    closedir(d);
    return pid;
}

static int collect_dns(char dns[][64], int max){
    const char *files[] = { "/etc/resolv.conf", "/tmp/resolv.conf", NULL };
    int i, n = 0;
    for(i = 0; files[i] && n < max; i++){
        char buf[2048], *save = NULL, *line;
        if(read_text(files[i], buf, sizeof buf) != 0) continue;
        for(line = strtok_r(buf, "\n", &save); line && n < max;
            line = strtok_r(NULL, "\n", &save)){
            char *p = line, *q;
            size_t l;
            while(*p == ' ' || *p == '\t') p++;
            if(strncmp(p, "nameserver", 10)) continue;
            p += 10;
            while(*p == ' ' || *p == '\t') p++;
            for(q = p; *q && !isspace((unsigned char)*q); q++) ;
            *q = 0;
            l = strlen(p);
            if(l == 0 || l > 63) continue;
            for(q = p; *q; q++)
                if(!(isalnum((unsigned char)*q) || *q == '.' ||
                     *q == ':' || *q == '-')) break;
            if(*q) continue;
            snprintf(dns[n], 64, "%s", p);
            n++;
        }
    }
    return n;
}

/* Sem consulta de rede: so' /etc/hosts (a resolucao local e' o proprio hosts). */
static int update_blocked(void){
    char buf[8192], *save = NULL, *line;
    if(read_text("/etc/hosts", buf, sizeof buf) != 0) return 0;
    for(line = strtok_r(buf, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
        char *p = line;
        while(*p == ' ' || *p == '\t') p++;
        if(*p == '#') continue;
        if(strstr(p, "update.roku.com")) return 1;
    }
    return 0;
}

static int tweaks_count(void){
    DIR *d = opendir(TWEAKS_RUN);
    struct dirent *e;
    int n = 0;
    if(!d) return 0;
    while((e = readdir(d))){
        char p[512];
        if(e->d_name[0] == '.') continue;
        snprintf(p, sizeof p, "%s/%s/.installed", TWEAKS_RUN, e->d_name);
        if(access(p, R_OK) == 0) n++;
    }
    closedir(d);
    return n;
}

static void os_release_pretty(char *out, size_t n){
    char buf[2048], *p, *e;
    out[0] = 0;
    if(read_text("/etc/os-release", buf, sizeof buf) != 0) return;
    p = strstr(buf, "PRETTY_NAME=");
    if(!p) p = strstr(buf, "VERSION=");
    if(!p) return;
    p = strchr(p, '=');
    if(!p) return;
    p++;
    e = strchr(p, '\n');
    if(e) *e = 0;
    while(*p == '"' || *p == '\'') p++;
    e = p + strlen(p);
    while(e > p && (e[-1] == '"' || e[-1] == '\'' || e[-1] == '\r')) *--e = 0;
    snprintf(out, n, "%s", p);
}

static void sys_firmware(char *fw, size_t fn, char *model, size_t mn){
    char b[512];
    fw[0] = 0; model[0] = 0;
    if(read_text("/etc/BUILD_PLID", b, sizeof b) == 0 && b[0])
        snprintf(fw, fn, "%s", b);
    if(!fw[0]){
        char rel[256] = "";
        os_release_pretty(rel, sizeof rel);
        if(rel[0]) snprintf(fw, fn, "%s", rel);
    }
    if(!fw[0] && read_text("/etc/build-info", b, sizeof b) == 0 && b[0])
        snprintf(fw, fn, "%s", b);
    if(read_text("/proc/device-tree/model", b, sizeof b) == 0 && b[0])
        snprintf(model, mn, "%s", b);
    if(!model[0] && read_text("/sys/firmware/devicetree/base/model", b, sizeof b) == 0 && b[0])
        snprintf(model, mn, "%s", b);
}

/* LISTEN (st=0A) em /proc/net/tcp. */
static int port_listening(int port){
    char buf[16384], *save = NULL, *line;
    if(read_text("/proc/net/tcp", buf, sizeof buf) != 0) return 0;
    for(line = strtok_r(buf, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
        int sl, lp, rp, st;
        char laddr[64], raddr[64];
        if(sscanf(line, "%d: %63[0-9A-Fa-f]:%X %63[0-9A-Fa-f]:%X %X",
                  &sl, laddr, &lp, raddr, &rp, &st) != 6) continue;
        if(st == 0x0A && lp == port) return 1;
    }
    return 0;
}

static int home_lite_path(char *out, size_t n){
    DIR *d;
    struct dirent *e;
    if(access("/tmp/miragem/tweaks/home-lite/.installed", R_OK) == 0){
        snprintf(out, n, "/tmp/miragem/tweaks/home-lite/.installed");
        return 1;
    }
    d = opendir("/tmp/tpe");
    if(!d){ out[0] = 0; return 0; }
    while((e = readdir(d))){
        if(strncmp(e->d_name, "home-lite", 9)) continue;
        snprintf(out, n, "/tmp/tpe/%s", e->d_name);
        closedir(d);
        return 1;
    }
    closedir(d);
    out[0] = 0;
    return 0;
}

static size_t diag_item(char *out, size_t cap, size_t o, int *first,
                        const char *id, const char *name, const char *level,
                        const char *detail, int *n_ok, int *n_warn, int *n_fail){
    char en[128], ed[768];
    jstr(en, sizeof en, name);
    jstr(ed, sizeof ed, detail);
    if(!*first && o < cap)
        o += (size_t)snprintf(out + o, cap - o, ",");
    if(o < cap)
        o += (size_t)snprintf(out + o, cap - o,
            "{\"id\":\"%s\",\"name\":\"%s\",\"ok\":%s,\"level\":\"%s\",\"detail\":\"%s\"}",
            id, en, !strcmp(level, "ok") ? "true" : "false", level, ed);
    if(o > cap) o = cap;
    if(!strcmp(level, "ok")) (*n_ok)++;
    else if(!strcmp(level, "warn")) (*n_warn)++;
    else (*n_fail)++;
    *first = 0;
    return o;
}

/* --- Miragem Privacy ELF (config allowlist + endpoint fixo) -------------- */
#define PRIVACY_BIN "/nvram/miragem/bin/miragem-privacy"
#define PRIVACY_CONF "/nvram/miragem/autostart.conf"
#define PRIVACY_EXEC "/tmp/miragem/miragem-privacy"
#define PRIVACY_LINE "miragemprivacy:/nvram/miragem/bin/miragem-privacy"
#define PRIVACY_HEADER "# Miragem autostart v1 - root:root 0644\n"

static int privacy_conf_present(void){
    struct stat st;
    return lstat(PRIVACY_CONF, &st) == 0;
}
static int privacy_conf_enabled_raw(void){
    char b[1024];
    if(read_text(PRIVACY_CONF, b, sizeof b) != 0) return 0;
    char *save = NULL;
    for(char *ln = strtok_r(b, "\n", &save); ln; ln = strtok_r(NULL, "\n", &save)){
        while(*ln == ' ' || *ln == '\t' || *ln == '\r') ln++;
        size_t l = strlen(ln);
        while(l && (ln[l-1]=='\r' || ln[l-1]==' ' || ln[l-1]=='\t')) ln[--l] = 0;
        if(!ln[0] || ln[0]=='#') continue;
        if(!strcmp(ln, PRIVACY_LINE)) return 1;
        return 0;
    }
    return 0;
}

/* --- persistencia de root (capacidade + estado real, read-only) ---------- */
static int persist_read_file(const char *path, char *buf, size_t n){
    return read_text(path, buf, n);
}

static int persist_find_init(char *out, size_t n, char *text, size_t tn){
    const char *fixed = "/etc/init.d/S20nvram_sharedobject";
    out[0] = 0; text[0] = 0;
    if(persist_read_file(fixed, text, tn) == 0 && strstr(text, "SharedObjectNumPages")){
        snprintf(out, n, "%s", fixed);
        return 1;
    }
    {
        DIR *d = opendir("/etc/init.d");
        struct dirent *e;
        if(!d) return 0;
        while((e = readdir(d))){
            char p[512], b[8192];
            if(e->d_name[0] == '.') continue;
            snprintf(p, sizeof p, "/etc/init.d/%s", e->d_name);
            if(persist_read_file(p, b, sizeof b) == 0 &&
               strstr(b, "SharedObjectNumPages") && strstr(b, "shared_object_alloc")){
                snprintf(out, n, "%s", p);
                snprintf(text, tn, "%s", b);
                closedir(d);
                return 1;
            }
        }
        closedir(d);
    }
    return 0;
}

static void persist_hook_path(const char *init_text, char *out, size_t n){
    snprintf(out, n, "/nvram/SharedObjectNumPages");
    if(!init_text || !*init_text) return;
    {
        const char *p = strstr(init_text, "SharedObjectNumPages");
        while(p){
            const char *line = p;
            const char *q1 = NULL, *q2 = NULL;
            while(line > init_text && line[-1] != '\n') line--;
            q1 = line;
            while(q1 < p){
                if(*q1 == '"' || *q1 == '\''){ q2 = q1; break; }
                q1++;
            }
            if(q2){
                char quote = *q2;
                const char *s = q2 + 1;
                const char *e = strchr(s, quote);
                if(e && e > s && *s == '/' && (size_t)(e - s) < n && strstr(s, "SharedObjectNumPages")){
                    size_t l = (size_t)(e - s);
                    memcpy(out, s, l); out[l] = 0;
                    return;
                }
            }
            p = strstr(p + 1, "SharedObjectNumPages");
        }
    }
}

static int persist_mount_ok(int *mount, int *yaffs, int *rw){
    char buf[16384], *save = NULL, *line;
    *mount = *yaffs = *rw = 0;
    if(persist_read_file("/proc/mounts", buf, sizeof buf) != 0) return 0;
    for(line = strtok_r(buf, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
        if(strstr(line, " /nvram ") && strstr(line, "yaffs")){
            *mount = 1; *yaffs = 1;
            if(strstr(line, " rw,") || strstr(line, " rw ")) *rw = 1;
            return 1;
        }
    }
    return 0;
}

static int persist_file_has(const char *path, const char *needle){
    char b[16384];
    if(persist_read_file(path, b, sizeof b) != 0) return 0;
    return strstr(b, needle) ? 1 : 0;
}

static void api_persistence(int c){
    char kernel[128] = "?", build[256] = "", procv[256] = "", plid[64] = "";
    char initp[256] = "", inittext[8192] = "", hookp[256] = "";
    char hook[256] = "", enabled[64] = "", attempts[64] = "0", mode[64] = "";
    char hook_path_used[256] = "", hook_cur[512] = "";
    char base_tid[128] = "", envtext[4096] = "", envpath[128] = "", env_id[128] = "";
    char priv_enabled[64] = "", priv_meta[256] = "", privacy_zip[256] = "";
    int priv_conf = 0, priv_conf_en = 0, priv_legacy = 0, priv_elf = 0;
    char e_kernel[140], e_build[520], e_init[300], e_hookp[300], e_env[9000], e_priv[140];
    int mech = 0, s20 = 0, s20_hook = 0, s20_alloc = 0, nvw_m = 0, nvw_y = 0, nvw_r = 0;
    int busybox = 0, busybox_setsid = 0, su_ok = 0, startapp = 0, root_ok = 0;
    int target_validated = 0, payload_available = 0, enabled_file = 0, staged = 0, files = 0;
    int hook_state = 0; /* 0 disabled, 1 enabled, 2 foreign */
    const char *hook_content = "; /bin/sh /nvram/miragem/rootpersist/boot.sh";
    char *body = malloc(24576);
    char out[2048];
    int i;
    if(!body){ send_json(c, "{\"ok\":false,\"msg\":\"sem memoria\"}"); return; }
    {
        struct utsname u;
        if(uname(&u) == 0) snprintf(kernel, sizeof kernel, "%s", u.release);
    }
    if(persist_read_file("/etc/build-info", build, sizeof build) == 0){
        size_t l = strlen(build);
        while(l && (build[l-1] == '\n' || build[l-1] == '\r' || build[l-1] == ' ')) build[--l] = 0;
    }
    (void)persist_read_file("/proc/version", procv, sizeof procv);
    (void)persist_read_file("/etc/BUILD_PLID", plid, sizeof plid);
    {
        size_t l = strlen(procv); while(l && (procv[l-1]=='\n'||procv[l-1]=='\r')) procv[--l]=0;
        l = strlen(plid); while(l && (plid[l-1]=='\n'||plid[l-1]=='\r')) plid[--l]=0;
    }
    s20 = persist_find_init(initp, sizeof initp, inittext, sizeof inittext);
    if(s20){
        s20_hook = strstr(inittext, "SharedObjectNumPages") ? 1 : 0;
        s20_alloc = strstr(inittext, "shared_object_alloc") ? 1 : 0;
        persist_hook_path(inittext, hookp, sizeof hookp);
    } else {
        snprintf(hookp, sizeof hookp, "/nvram/SharedObjectNumPages");
    }
    (void)persist_mount_ok(&nvw_m, &nvw_y, &nvw_r);
    busybox = access("/bin/busybox", X_OK) == 0;
    if(busybox){
        char bb[128];
        bb[0] = 0;
        if(run_capture("/bin/busybox --list 2>/dev/null | grep -qx setsid && echo 1 || echo 0", bb, sizeof bb) == 0 && strstr(bb, "1"))
            busybox_setsid = 1;
    }
    su_ok = (access("/bin/su", X_OK) == 0 || access("/usr/bin/su", X_OK) == 0);
    startapp = access("/tmp/app_perf/start_app", F_OK) == 0;
    mech = s20 && s20_hook && s20_alloc && nvw_m && nvw_y && nvw_r && busybox && busybox_setsid && su_ok;
    target_validated = (!strcmp(kernel, "4.9.118") && strstr(build, "04E05537A")) ? 1 : 0;
    root_ok = getuid() == 0;

    {
        const char *envs[] = { "/tmp/miragem/target.env", "/tmp/appx/target.env",
                               "/nvram/miragem/rootpersist/appx/target.env", NULL };
        for(i = 0; envs[i]; i++){
            if(access(envs[i], R_OK) == 0){
                long len = 0; char *buf = NULL;
                if(readfile(envs[i], &buf, &len) == 0 && buf && len > 0){
                    size_t take = (size_t)len < sizeof envtext - 1 ? (size_t)len : sizeof envtext - 1;
                    memcpy(envtext, buf, take); envtext[take] = 0;
                    snprintf(envpath, sizeof envpath, "%s", envs[i]);
                    free(buf);
                    break;
                }
                free(buf);
            }
        }
        if(envtext[0]){
            char *p = strstr(envtext, "\nid=");
            if(!p && !strncmp(envtext, "id=", 3)) p = envtext;
            else if(p) p++;
            if(p){
                char *e = strchr(p, '\n');
                size_t l = strncmp(p, "id=", 3) == 0 ? (e ? (size_t)(e - (p + 3)) : strlen(p + 3)) : 0;
                if(l >= sizeof env_id) l = sizeof env_id - 1;
                memcpy(env_id, p + 3, l); env_id[l] = 0;
            }
        }
        payload_available = target_validated ? 1 : (envtext[0] && !strstr(envtext, "TODO") ? 1 : 0);
    }
    {
        const char *bp = "/nvram/miragem/rootpersist";
        char p[512], dirp[512];
        snprintf(base_tid, sizeof base_tid, "%s", env_id);
        snprintf(p, sizeof p, "%s/hook_path", bp);
        if(persist_read_file(p, hook_path_used, sizeof hook_path_used) == 0){
            size_t l = strlen(hook_path_used); while(l && (hook_path_used[l-1]=='\n'||hook_path_used[l-1]=='\r')) hook_path_used[--l]=0;
        }
        if(!hook_path_used[0]) snprintf(hook_path_used, sizeof hook_path_used, "%s", hookp);
        snprintf(p, sizeof p, "%s/ENABLED", bp);
        enabled_file = access(p, R_OK) == 0 ? 1 : 0;
        snprintf(p, sizeof p, "%s/attempts", bp);
        (void)persist_read_file(p, attempts, sizeof attempts);
        { size_t l = strlen(attempts); while(l && (attempts[l-1]=='\n'||attempts[l-1]=='\r'||attempts[l-1]==' ')) attempts[--l]=0; if(!attempts[0]) strcpy(attempts, "0"); }
        snprintf(p, sizeof p, "%s/MODE", bp);
        if(persist_read_file(p, mode, sizeof mode) == 0){ size_t l = strlen(mode); while(l && (mode[l-1]=='\n'||mode[l-1]=='\r'||mode[l-1]==' ')) mode[--l]=0; }
        snprintf(p, sizeof p, "%s/appx/target.env", bp);
        if(persist_read_file(p, out, sizeof out) == 0 && !base_tid[0]){
            char *pp = strstr(out, "id=");
            if(pp) sscanf(pp + 3, "%127[^\n\r]", base_tid);
        }
        snprintf(p, sizeof p, "%s/appx", bp);
        {
            DIR *d = opendir(p);
            if(d){
                struct dirent *e; staged = 1;
                while((e = readdir(d))){ if(e->d_name[0] != '.') files++; }
                closedir(d);
            }
        }
        snprintf(hook, sizeof hook, "%s", hook_path_used);
        if(persist_read_file(hook, hook_cur, sizeof hook_cur) == 0){
            size_t l = strlen(hook_cur);
            while(l && (hook_cur[l-1] == '\n' || hook_cur[l-1] == '\r' || hook_cur[l-1] == ' ')) hook_cur[--l] = 0;
            if(!strcmp(hook_cur, hook_content)) hook_state = 1;
            else hook_state = 2;
        } else hook_state = 0;
    }
    {
        char p[512];
        snprintf(privacy_zip, sizeof privacy_zip, "/nvram/miragem/apps/packages/privacy.zip");
        snprintf(p, sizeof p, "/nvram/miragem/privacy/enabled");
        (void)persist_read_file(p, priv_enabled, sizeof priv_enabled);
        { size_t l = strlen(priv_enabled); while(l && (priv_enabled[l-1]=='\n'||priv_enabled[l-1]=='\r'||priv_enabled[l-1]==' ')) priv_enabled[--l]=0; }
        snprintf(p, sizeof p, "/nvram/miragem/apps/privacy.meta");
        priv_meta[0] = access(p, R_OK) == 0 ? '1' : 0;
        {
            struct stat pst;
            priv_elf = (lstat(PRIVACY_BIN, &pst) == 0 && S_ISREG(pst.st_mode) &&
                        pst.st_uid == 0 && (pst.st_mode & 0111) == 0111) ? 1 : 0;
        }
        priv_conf = privacy_conf_present();
        priv_conf_en = priv_conf ? privacy_conf_enabled_raw() : 0;
        if(!priv_conf && priv_meta[0] && strcmp(priv_enabled, "0") != 0) priv_legacy = 1;
    }
    {
        const char *pstate = "not_installed";
        const char *cstate = "unsupported";
        if(!mech) cstate = "unsupported";
        else if(target_validated) cstate = "validated";
        else if(payload_available) cstate = "experimental";
        else cstate = "needs_port";
        if(hook_state == 2) pstate = "foreign";
        else if(hook_state == 1 && enabled_file) pstate = "enabled";
        else if(hook_state == 1 || enabled_file) pstate = "partial";
        else if(staged) pstate = "disabled";
        else pstate = "not_installed";
        jstr(e_kernel, sizeof e_kernel, kernel);
        jstr(e_build, sizeof e_build, build);
        jstr(e_init, sizeof e_init, initp);
        jstr(e_hookp, sizeof e_hookp, hook_path_used[0] ? hook_path_used : hookp);
        jtext(e_env, sizeof e_env, envtext, strlen(envtext));
        jstr(e_priv, sizeof e_priv, priv_enabled);
        snprintf(body, 24576,
            "{\"ok\":true,\"ts\":%ld,\"mechanism_present\":%s,\"target_validated\":%s,\"payload_available\":%s,"
            "\"state\":\"%s\",\"persist_state\":\"%s\",\"kernel\":\"%s\",\"build_info\":\"%s\","
            "\"target_id\":\"%s\",\"init_script\":\"%s\",\"hook_path\":\"%s\",\"target_env_path\":\"%s\","
            "\"root\":%s,\"can_enable\":%s,\"hook\":\"%s\",\"enabled_file\":%s,\"attempts\":%s,"
            "\"staged\":%s,\"files\":%d,\"mode\":\"%s\",\"target_env\":\"%s\","
            "\"checks\":{\"s20\":%s,\"s20_hook\":%s,\"s20_alloc\":%s,\"nvram_rw\":%s,\"nvram_yaffs\":%s,"
            "\"busybox\":%s,\"busybox_setsid\":%s,\"su_app\":%s,\"start_app\":%s},"
            "\"privacy\":{\"installed\":%s,\"enabled\":\"%s\",\"script\":%s,\"package\":%s,"
            "\"mode\":\"%s\",\"elf\":%s,\"config\":%s,\"config_enabled\":%s,\"legacy\":%s},"
            "\"capability\":{\"mechanism_present\":%s,\"target_validated\":%s,\"payload_available\":%s,"
            "\"state\":\"%s\",\"target_id\":\"%s\",\"kernel\":\"%s\",\"build_info\":\"%s\","
            "\"init_script\":\"%s\",\"hook_path\":\"%s\"}}",
            (long)time(NULL), mech ? "true" : "false", target_validated ? "true" : "false",
            payload_available ? "true" : "false", cstate, pstate, e_kernel, e_build,
            env_id[0] ? env_id : base_tid, e_init, e_hookp,
            envpath[0] ? envpath : "", root_ok ? "true" : "false",
            (root_ok && mech && (target_validated || payload_available)) ? "true" : "false",
            hook_state == 1 ? "enabled" : (hook_state == 2 ? "foreign" : "disabled"),
            enabled_file ? "true" : "false", attempts, staged ? "true" : "false", files,
            mode, e_env,
            s20 ? "true" : "false", s20_hook ? "true" : "false", s20_alloc ? "true" : "false",
            nvw_r ? "true" : "false", nvw_y ? "true" : "false",
            busybox ? "true" : "false", busybox_setsid ? "true" : "false",
            su_ok ? "true" : "false", startapp ? "true" : "false",
            priv_meta[0] ? "true" : "false", e_priv,
            access("/nvram/miragem/privacy/privacy.sh", R_OK) == 0 ? "true" : "false",
            access(privacy_zip, R_OK) == 0 ? "true" : "false",
            priv_elf ? "elf" : "legacy",
            priv_elf ? "true" : "false", priv_conf ? "true" : "false",
            priv_conf_en ? "true" : "false", priv_legacy ? "true" : "false",
            mech ? "true" : "false", target_validated ? "true" : "false",
            payload_available ? "true" : "false", cstate, env_id[0] ? env_id : base_tid,
            e_kernel, e_build, e_init, e_hookp);
    }
    send_json(c, body);
    free(body);
}

static void api_sysinfo(int c){
    char fw[256], model[256], body[6144], temp[32], dnsjson[640];
    char efw[520], emd[520];
    char dns[4][64];
    char up[64] = "0";
    char ft[32] = "", lk[32] = "";
    int ndns, i, mt, mf, tt, tf, nt, nf, has_temp, findtask, lockv, superroot;
    double temp_c = 0.0;
    size_t d = 0;

    sys_firmware(fw, sizeof fw, model, sizeof model);
    meminfo_kb(&mt, &mf);
    disk_kb("/tmp", &tt, &tf);
    disk_kb("/nvram", &nt, &nf);
    ndns = collect_dns(dns, 4);
    (void)read_text("/proc/uptime", up, sizeof up);
    has_temp = read_temp_c(&temp_c);
    (void)sr_get("chroot_findtask", ft, sizeof ft);
    (void)sr_get("grsec_lock", lk, sizeof lk);
    findtask = ft[0] ? atoi(ft) : -1;
    lockv = lk[0] ? atoi(lk) : -1;
    superroot = ft[0] && lk[0] && !strcmp(ft, "0") && !strcmp(lk, "0");

    dnsjson[0] = 0;
    for(i = 0; i < ndns; i++){
        char ed[128];
        size_t r;
        jstr(ed, sizeof ed, dns[i]);
        r = (size_t)snprintf(dnsjson + d, sizeof dnsjson - d, "%s\"%s\"",
                             i ? "," : "", ed);
        if(d + r >= sizeof dnsjson) break;
        d += r;
    }
    if(has_temp) snprintf(temp, sizeof temp, "%.1f", temp_c);
    else snprintf(temp, sizeof temp, "null");
    jstr(efw, sizeof efw, fw);
    jstr(emd, sizeof emd, model);

    snprintf(body, sizeof body,
        "{\"ok\":true,\"ts\":%ld,\"uptime\":%ld,\"firmware\":\"%s\",\"model\":\"%s\","
        "\"app_pid\":%d,\"mem_total_kb\":%d,\"mem_free_kb\":%d,"
        "\"tmp_total_kb\":%d,\"tmp_free_kb\":%d,\"nvram_total_kb\":%d,\"nvram_free_kb\":%d,"
        "\"temp_c\":%s,\"root\":%s,\"superroot\":%s,\"findtask\":%d,\"lock\":%d,"
        "\"dns\":[%s],\"update_blocked\":%s,\"tweaks_installed\":%d}",
        (long)time(NULL), atol(up), efw, emd,
        find_app_pid(), mt, mf, tt, tf, nt, nf,
        temp, getuid() == 0 ? "true" : "false", superroot ? "true" : "false",
        findtask, lockv, dnsjson,
        update_blocked() ? "true" : "false", tweaks_count());
    send_json(c, body);
}

static void api_diag(int c){
    char body[16384], detail[512], hlpath[256];
    char dns[4][64], ft[32] = "", lk[32] = "";
    size_t o = 0;
    int first = 1, nok = 0, nwarn = 0, nfail = 0;
    int is_root = getuid() == 0;
    int apid, p2222, p2323, ndns, blocked, tt, tf, has_temp, has_hl, store_ok, apps_ok;
    int hft, hlk, sr_ok;
    double temp_c = 0.0;

    apid = find_app_pid();
    p2222 = port_listening(2222);
    p2323 = port_listening(2323);
    ndns = collect_dns(dns, 4);
    blocked = update_blocked();
    disk_kb("/tmp", &tt, &tf);
    has_temp = read_temp_c(&temp_c);
    has_hl = home_lite_path(hlpath, sizeof hlpath);
    store_ok = access(STORE_JSON, R_OK) == 0;
    apps_ok = access(APPS_SH, X_OK) == 0;
    hft = sr_get("chroot_findtask", ft, sizeof ft) == 0 && ft[0] != 0;
    hlk = sr_get("grsec_lock", lk, sizeof lk) == 0 && lk[0] != 0;
    sr_ok = hft && hlk && !strcmp(ft, "0") && !strcmp(lk, "0");

    o += (size_t)snprintf(body + o, sizeof body - o,
        "{\"ok\":true,\"ts\":%ld,\"checks\":[", (long)time(NULL));

    snprintf(detail, sizeof detail, "uid %d", (int)getuid());
    o = diag_item(body, sizeof body, o, &first, "root", "Root",
                  is_root ? "ok" : "fail", detail, &nok, &nwarn, &nfail);

    if(!hft || !hlk)
        snprintf(detail, sizeof detail, "indisponivel (findtask=%s lock=%s)",
                 hft ? ft : "?", hlk ? lk : "?");
    else
        snprintf(detail, sizeof detail, "findtask=%s lock=%s", ft, lk);
    o = diag_item(body, sizeof body, o, &first, "superroot", "Superroot",
                  sr_ok ? "ok" : "warn", detail, &nok, &nwarn, &nfail);

    if(apid) snprintf(detail, sizeof detail, "pid %d", apid);
    else snprintf(detail, sizeof detail, "processo Application ausente");
    o = diag_item(body, sizeof body, o, &first, "app", "Application",
                  apid ? "ok" : "fail", detail, &nok, &nwarn, &nfail);

    snprintf(detail, sizeof detail, "miragemd pid %d em %s:%d",
             (int)getpid(), g_bind, g_port);
    o = diag_item(body, sizeof body, o, &first, "manager", "Manager",
                  "ok", detail, &nok, &nwarn, &nfail);

    o = diag_item(body, sizeof body, o, &first, "shell2222", "Shell 2222",
                  p2222 ? "ok" : "warn", p2222 ? "LISTEN" : "sem LISTEN na porta",
                  &nok, &nwarn, &nfail);
    o = diag_item(body, sizeof body, o, &first, "shell2323", "Shell 2323",
                  p2323 ? "ok" : "warn", p2323 ? "LISTEN" : "sem LISTEN na porta",
                  &nok, &nwarn, &nfail);

    if(ndns) snprintf(detail, sizeof detail, "nameserver %s", dns[0]);
    else snprintf(detail, sizeof detail, "nenhum nameserver");
    o = diag_item(body, sizeof body, o, &first, "dns", "DNS",
                  ndns ? "ok" : "fail", detail, &nok, &nwarn, &nfail);

    o = diag_item(body, sizeof body, o, &first, "update_blocked", "Update bloqueado",
                  blocked ? "ok" : "warn",
                  blocked ? "update.roku.com bloqueado em /etc/hosts"
                          : "update.roku.com nao bloqueado",
                  &nok, &nwarn, &nfail);

    snprintf(detail, sizeof detail, "%d MB livres de %d MB em /tmp", tf / 1024, tt / 1024);
    o = diag_item(body, sizeof body, o, &first, "disk", "Disco /tmp",
                  tf > 10240 ? "ok" : (tf > 2048 ? "warn" : "fail"),
                  detail, &nok, &nwarn, &nfail);

    if(has_temp) snprintf(detail, sizeof detail, "%.1f C", temp_c);
    else snprintf(detail, sizeof detail, "sensor ausente");
    o = diag_item(body, sizeof body, o, &first, "temp", "Temperatura",
                  !has_temp ? "ok" : (temp_c < 80.0 ? "ok" : "warn"),
                  detail, &nok, &nwarn, &nfail);

    if(has_hl) snprintf(detail, sizeof detail, "instalado: %s", hlpath);
    else snprintf(detail, sizeof detail, "home-lite nao instalado");
    o = diag_item(body, sizeof body, o, &first, "home_lite", "Home Lite",
                  has_hl ? "ok" : "warn", detail, &nok, &nwarn, &nfail);

    snprintf(detail, sizeof detail, "catalogo: %s · apps.sh: %s",
             store_ok ? "ok" : "ausente", apps_ok ? "ok" : "ausente");
    o = diag_item(body, sizeof body, o, &first, "apps", "Apps (Loja)",
                  (store_ok && apps_ok) ? "ok" : "warn", detail, &nok, &nwarn, &nfail);

    if(o >= sizeof body) o = sizeof body - 1;
    o += (size_t)snprintf(body + o, sizeof body - o,
        "],\"summary\":{\"ok\":%d,\"warn\":%d,\"fail\":%d}}", nok, nwarn, nfail);
    if(o >= sizeof body) o = sizeof body - 1;
    body[o] = 0;
    send_json(c, body);
}

static void api_logs(int c){
    const char *paths[2] = { "/tmp/miragem/miragemd.log", "/tmp/home-lite.log" };
    const char *ids[2] = { "miragemd", "home-lite" };
    const char *names[2] = { "Miragemd", "Home Lite" };
    size_t tmax = 16384;
    size_t cap = 3 * (tmax * 2 + 512) + 2048;
    char *body = malloc(cap);
    char *raw = malloc(tmax + 1);
    char *esc = malloc(tmax * 2 + 1);
    char dbuf[16385];
    size_t o = 0;
    int i, rc;

    if(!body || !raw || !esc){
        free(body); free(raw); free(esc);
        send_json(c, "{\"ok\":false,\"msg\":\"sem memoria\"}");
        return;
    }
    o += (size_t)snprintf(body + o, cap - o,
        "{\"ok\":true,\"ts\":%ld,\"logs\":[", (long)time(NULL));
    for(i = 0; i < 2; i++){
        if(read_tail(paths[i], raw, tmax + 1) != 0) raw[0] = 0;
        jtext(esc, tmax * 2 + 1, raw, strlen(raw));
        if(o < cap)
            o += (size_t)snprintf(body + o, cap - o,
                "%s{\"id\":\"%s\",\"name\":\"%s\",\"text\":\"%s\"}",
                i ? "," : "", ids[i], names[i], esc);
        if(o >= cap) o = cap - 1;
    }
    rc = run_capture("/bin/dmesg 2>/dev/null | tail -n 60", dbuf, sizeof dbuf);
    if(rc != 0) dbuf[0] = 0;
    jtext(esc, tmax * 2 + 1, dbuf, strlen(dbuf));
    if(o < cap)
        o += (size_t)snprintf(body + o, cap - o,
            ",{\"id\":\"dmesg\",\"name\":\"Kernel (dmesg)\",\"text\":\"%s\"}", esc);
    if(o >= cap) o = cap - 1;
    if(o < cap - 2) o += (size_t)snprintf(body + o, cap - o, "]}");
    if(o >= cap) o = cap - 1;
    body[o] = 0;
    send_json(c, body);
    free(body); free(raw); free(esc);
}

static int ecp_token_ok(const char *s){
    return tw_valid_id(s);
}

static int ecp_path_ok(const char *s){
    size_t i;
    if(!s || !*s || strlen(s) > 200) return 0;
    if(*s == '/' || strstr(s, "..")) return 0;
    for(i = 0; s[i]; i++){
        unsigned char ch = (unsigned char)s[i];
        if(!(isalnum(ch) || ch == '/' || ch == '.' || ch == '_' || ch == '-'))
            return 0;
    }
    return 1;
}

static void relay_addr(char *out, size_t n){
    const char *files[] = { "/tmp/miragem/ecp_relay",
                            "/tmp/miragem/ecp_relay.addr", NULL };
    int i;
    out[0] = 0;
    for(i = 0; files[i]; i++){
        if(read_text(files[i], out, n) == 0 && out[0]) break;
    }
    if(out[0]){
        char *p = out;
        size_t l, k;
        while(*p == ' ' || *p == '\t') p++;
        if(p != out) memmove(out, p, strlen(p) + 1);
        l = strlen(out);
        for(k = 0; k < l; k++){
            unsigned char ch = (unsigned char)out[k];
            if(!(isalnum(ch) || ch == '.' || ch == ':' || ch == '-' || ch == '_')){
                out[0] = 0; break;
            }
        }
        if(!strchr(out, ':')) out[0] = 0;
    }
    if(!out[0]) snprintf(out, n, "127.0.0.1:8060");
}

/* Separa host:porta (formato de /tmp/miragem/ecp_relay). */
static int relay_split(const char *addr, char *host, size_t hn, int *port){
    const char *c = strrchr(addr, ':');
    const char *p;
    size_t hl;
    int v;
    if(!c) return -1;
    hl = (size_t)(c - addr);
    if(hl == 0 || hl >= hn) return -1;
    p = c + 1;
    if(!*p) return -1;
    for(; *p; p++) if(!isdigit((unsigned char)*p)) return -1;
    v = atoi(c + 1);
    if(v < 1 || v > 65535) return -1;
    memcpy(host, addr, hl);
    host[hl] = 0;
    *port = v;
    return 0;
}

static void api_remote(int c, const char *method, const char *body){
    char action[32] = "", key[64] = "", id[64] = "", path[256] = "";
    char relay[128], host[128], ep[300], url[512], cmd[1024];
    char out[8192], err[2048], esc[8300], resp[12288];
    char eact[80], eurl[1100], outf[64], errf[64];
    int rc = -1, ok = 0, bad = 0, port = 8060;
    const char *msg = "acao invalida";
    const char *hbin = "/tmp/miragem/ecp";

    if(strcmp(method, "POST")){
        send_json(c, "{\"ok\":false,\"action\":\"\",\"target\":\"\",\"rc\":-1,"
                     "\"output\":\"use POST\"}");
        return;
    }
    if(access(hbin, X_OK) != 0){
        send_json(c, "{\"ok\":false,\"action\":\"\",\"target\":\"\",\"rc\":-1,"
                     "\"output\":\"helper /tmp/miragem/ecp ausente ou sem +x (rode install_manager)\"}");
        return;
    }
    out[0] = 0;
    url[0] = 0;
    ep[0] = 0;
    host[0] = 0;
    tw_form_get(body, "action", action, sizeof action);
    tw_form_get(body, "key", key, sizeof key);
    tw_form_get(body, "id", id, sizeof id);
    tw_form_get(body, "path", path, sizeof path);
    relay_addr(relay, sizeof relay);
    if(relay_split(relay, host, sizeof host, &port) != 0){
        snprintf(host, sizeof host, "127.0.0.1");
        port = 8060;
    }

    if(!strcmp(action, "key")){
        if(!ecp_token_ok(key)){ bad = 1; msg = "key invalida"; }
        else snprintf(ep, sizeof ep, "/keypress/%s", key);
    } else if(!strcmp(action, "launch")){
        if(!ecp_token_ok(id)){ bad = 1; msg = "id invalido"; }
        else snprintf(ep, sizeof ep, "/launch/%s", id);
    } else if(!strcmp(action, "reload")){
        snprintf(ep, sizeof ep, "/launch/562859");
    } else if(!strcmp(action, "query")){
        if(!path[0]) snprintf(path, sizeof path, "active-app");
        if(!ecp_path_ok(path)){ bad = 1; msg = "path invalido"; }
        else snprintf(ep, sizeof ep, "/query/%s", path);
    } else {
        bad = 1;
    }

    jstr(eact, sizeof eact, action);
    if(bad){
        jstr(esc, sizeof esc, msg);
        snprintf(resp, sizeof resp,
            "{\"ok\":false,\"action\":\"%s\",\"target\":\"\",\"rc\":-1,\"output\":\"%s\"}",
            eact, esc);
        send_json(c, resp);
        return;
    }

    snprintf(url, sizeof url, "http://%s:%d%s", host, port, ep);
    snprintf(outf, sizeof outf, "/tmp/.miragem-ecp.%ld.out", (long)getpid());
    snprintf(errf, sizeof errf, "/tmp/.miragem-ecp.%ld.err", (long)getpid());
    snprintf(cmd, sizeof cmd, "'%s' %s '%s' %d '%s' > '%s' 2> '%s'",
             hbin, !strcmp(action, "query") ? "GET" : "POST", ep, port, host,
             outf, errf);
    rc = run_wait(cmd);

    out[0] = 0;
    (void)read_tail(outf, out, sizeof out);
    if(rc != 0){
        err[0] = 0;
        if(read_tail(errf, err, sizeof err) == 0 && err[0]){
            size_t l = strlen(out);
            if(l && l + 1 < sizeof out) out[l++] = '\n';
            if(l < sizeof out - 1) snprintf(out + l, sizeof out - l, "%s", err);
        }
    }
    unlink(outf);
    unlink(errf);

    ok = rc == 0;
    if(strlen(out) > 4096) out[4096] = 0;
    jstr(eurl, sizeof eurl, url);
    jtext(esc, sizeof esc, out, strlen(out));
    snprintf(resp, sizeof resp,
        "{\"ok\":%s,\"action\":\"%s\",\"target\":\"%s\",\"rc\":%d,\"output\":\"%s\"}",
        ok ? "true" : "false", eact, eurl, rc, esc);
    send_json(c, resp);
}

/* --- app store / apps (Loja) -------------------------------------------- */

static long long mono_ms(void){
    struct timespec ts;
    if(clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return (long long)time(NULL) * 1000;
    return (long long)ts.tv_sec * 1000 + (long long)(ts.tv_nsec / 1000000);
}

static void cap_append(char *out, size_t n, size_t *o, const char *src, size_t len){
    size_t take = len;
    if(!out || n == 0 || *o + 1 >= n) return;
    if(take > n - 1 - *o) take = n - 1 - *o;
    memcpy(out + *o, src, take);
    *o += take;
    out[*o] = 0;
}

/* Executa um helper via fork/execv (sem shell), com timeout e captura de
 * stdout+stderr. O processo roda em seu proprio grupo para o kill no timeout. */
static int exec_capture(char *const argv[], char *out, size_t n, int timeout_ms){
    int pfd[2];
    pid_t pid;
    int status = 0, rc = -1, done = 0, timed_out = 0;
    size_t o = 0;
    long long deadline;
    struct sigaction sa, old;
    if(!out || n == 0 || !argv || !argv[0]) return -1;
    out[0] = 0;
    if(pipe(pfd) != 0) return -1;
    memset(&sa, 0, sizeof sa);
    sa.sa_handler = SIG_DFL;
    sigemptyset(&sa.sa_mask);
    sigaction(SIGCHLD, &sa, &old);
    pid = fork();
    if(pid == 0){
        struct sigaction dfl;
        memset(&dfl, 0, sizeof dfl);
        dfl.sa_handler = SIG_DFL;
        sigemptyset(&dfl.sa_mask);
        sigaction(SIGCHLD, &dfl, NULL);
        sigaction(SIGPIPE, &dfl, NULL);
        setpgid(0, 0);
        close(pfd[0]);
        if(dup2(pfd[1], STDOUT_FILENO) < 0) _exit(126);
        if(dup2(pfd[1], STDERR_FILENO) < 0) _exit(126);
        if(pfd[1] != STDOUT_FILENO && pfd[1] != STDERR_FILENO) close(pfd[1]);
        execv(argv[0], argv);
        {
            const char *m = "exec failed\n";
            ssize_t w = write(STDERR_FILENO, m, strlen(m));
            (void)w;
        }
        _exit(127);
    }
    close(pfd[1]);
    if(pid < 0){
        close(pfd[0]);
        sigaction(SIGCHLD, &old, NULL);
        return -1;
    }
    setpgid(pid, pid);
    {
        int fl = fcntl(pfd[0], F_GETFL, 0);
        if(fl >= 0) fcntl(pfd[0], F_SETFL, fl | O_NONBLOCK);
    }
    deadline = mono_ms() + (timeout_ms > 0 ? timeout_ms : 60000);
    while(!done){
        struct pollfd pf;
        int pr, wp;
        char tmp[1024];
        ssize_t r;
        pf.fd = pfd[0];
        pf.events = POLLIN;
        pf.revents = 0;
        pr = poll(&pf, 1, 100);
        if(pr > 0){
            for(;;){
                r = read(pfd[0], tmp, sizeof tmp);
                if(r > 0){ cap_append(out, n, &o, tmp, (size_t)r); continue; }
                break;
            }
        }
        wp = waitpid(pid, &status, WNOHANG);
        if(wp == pid){
            for(;;){
                r = read(pfd[0], tmp, sizeof tmp);
                if(r > 0){ cap_append(out, n, &o, tmp, (size_t)r); continue; }
                break;
            }
            rc = WIFEXITED(status) ? WEXITSTATUS(status) : -1;
            done = 1;
            break;
        }
        if(mono_ms() >= deadline){
            timed_out = 1;
            kill(-pid, SIGKILL);
            kill(pid, SIGKILL);
            while(waitpid(pid, &status, 0) < 0 && errno == EINTR) ;
            for(;;){
                r = read(pfd[0], tmp, sizeof tmp);
                if(r > 0){ cap_append(out, n, &o, tmp, (size_t)r); continue; }
                break;
            }
            rc = 124;
            done = 1;
            break;
        }
    }
    close(pfd[0]);
    sigaction(SIGCHLD, &old, NULL);
    if(timed_out) cap_append(out, n, &o, "\n[timeout]\n", 11);
    return rc;
}

/* --- Miragem Privacy: endpoint fixo /api/privacy ----------------------- */
static int privacy_mkdir_root(const char *path){
    struct stat st;
    if(lstat(path, &st) == 0){
        if(!S_ISDIR(st.st_mode) || S_ISLNK(st.st_mode)) return -1;
        (void)chown(path, 0, 0);
        (void)chmod(path, 0755);
        return 0;
    }
    if(mkdir(path, 0755) != 0 && errno != EEXIST) return -1;
    (void)chown(path, 0, 0);
    (void)chmod(path, 0755);
    return 0;
}

static int privacy_elf_shape(const char *path, int require_root_owner, char *err, size_t errn){
    struct stat st;
    if(err && errn) err[0] = 0;
    if(lstat(path, &st) != 0){ if(err&&errn) snprintf(err,errn,"binario ausente"); return -1; }
    if(!S_ISREG(st.st_mode) || S_ISLNK(st.st_mode)){ if(err&&errn) snprintf(err,errn,"binario nao e arquivo regular"); return -1; }
    if(require_root_owner){
        if(st.st_uid != 0 || st.st_gid != 0){ if(err&&errn) snprintf(err,errn,"binario owner invalido"); return -1; }
        if((st.st_mode & 07777) != 0755){ if(err&&errn) snprintf(err,errn,"binario modo invalido"); return -1; }
    }
    if(st.st_size < 52 || st.st_size > 16 * 1024 * 1024){ if(err&&errn) snprintf(err,errn,"binario tamanho invalido"); return -1; }
    int fd = open(path, O_RDONLY);
    if(fd < 0){ if(err&&errn) snprintf(err,errn,"binario ilegivel"); return -1; }
    unsigned char hdr[52];
    if(read(fd, hdr, sizeof hdr) != (ssize_t)sizeof hdr || memcmp(hdr, "\x7f""ELF", 4) != 0 || hdr[4] != 1 || hdr[5] != 1){
        close(fd); if(err&&errn) snprintf(err,errn,"binario nao e ELF32 LE"); return -1;
    }
    unsigned e_type = (unsigned)(hdr[16] | (hdr[17] << 8));
    unsigned e_machine = (unsigned)(hdr[18] | (hdr[19] << 8));
    unsigned phoff = (unsigned)hdr[28] | ((unsigned)hdr[29] << 8) | ((unsigned)hdr[30] << 16) | ((unsigned)hdr[31] << 24);
    unsigned phentsize = (unsigned)(hdr[42] | (hdr[43] << 8));
    unsigned phnum = (unsigned)(hdr[44] | (hdr[45] << 8));
    if(e_type != 2 || e_machine != 40 || phentsize != 32 || phnum == 0 || phnum > 64){
        close(fd); if(err&&errn) snprintf(err,errn,"binario nao e ARM ET_EXEC"); return -1;
    }
    for(unsigned i = 0; i < phnum; i++){
        unsigned char ph[32];
        off_t off = (off_t)phoff + (off_t)i * phentsize;
        if(pread(fd, ph, sizeof ph, off) != (ssize_t)sizeof ph){
            close(fd); if(err&&errn) snprintf(err,errn,"program headers invalidos"); return -1;
        }
        unsigned p_type = (unsigned)ph[0] | ((unsigned)ph[1] << 8) | ((unsigned)ph[2] << 16) | ((unsigned)ph[3] << 24);
        if(p_type == 3){ close(fd); if(err&&errn) snprintf(err,errn,"binario ELF dinamico"); return -1; }
    }
    close(fd);
    return 0;
}

static int privacy_copy_atomic(const char *src, const char *dst, mode_t mode, char *err, size_t errn){
    char tmp[512];
    snprintf(tmp, sizeof tmp, "%s.tmp.%ld", dst, (long)getpid());
    unlink(tmp);
    int in = open(src, O_RDONLY);
    if(in < 0){ if(err&&errn) snprintf(err,errn,"falha ao abrir origem"); return -1; }
    int out = open(tmp, O_WRONLY|O_CREAT|O_EXCL|O_TRUNC, 0600);
    if(out < 0){ close(in); if(err&&errn) snprintf(err,errn,"falha ao criar tmp"); return -1; }
    char buf[8192]; ssize_t n; int rc = 0;
    while((n = read(in, buf, sizeof buf)) > 0){
        ssize_t w = write(out, buf, (size_t)n);
        if(w != n){ rc = -1; break; }
    }
    if(n < 0) rc = -1;
    close(in);
    if(rc == 0 && (chown(tmp, 0, 0) != 0 || chmod(tmp, mode) != 0)) rc = -1;
    if(rc == 0 && fsync(out) != 0) rc = -1;
    close(out);
    if(rc != 0){ unlink(tmp); if(err&&errn) snprintf(err,errn,"falha ao copiar binario"); return -1; }
    if(rename(tmp, dst) != 0){
        unlink(tmp); if(err&&errn) snprintf(err,errn,"falha ao instalar binario"); return -1;
    }
    sync();
    return 0;
}

static int privacy_prepare_exec(char *err, size_t errn){
    if(privacy_elf_shape(PRIVACY_BIN, 1, err, errn) != 0) return -1;
    if(privacy_mkdir_root("/tmp/miragem") != 0){
        if(err&&errn) snprintf(err,errn,"falha ao preparar /tmp/miragem");
        return -1;
    }
    if(privacy_copy_atomic(PRIVACY_BIN, PRIVACY_EXEC, 0755, err, errn) != 0) return -1;
    return privacy_elf_shape(PRIVACY_EXEC, 1, err, errn);
}

static int privacy_stage_bin(char *err, size_t errn){
    if(privacy_elf_shape(PRIVACY_BIN, 1, err, errn) == 0){
        if(privacy_prepare_exec(err, errn) != 0) return -1;
        return 0;
    }
    if(privacy_mkdir_root("/nvram/miragem") != 0 ||
       privacy_mkdir_root("/nvram/miragem/bin") != 0){
        if(err&&errn) snprintf(err,errn,"nao criei /nvram/miragem/bin");
        return -1;
    }
    const char *cands[] = {
        "/tmp/miragem/miragem-privacy",
        "/tmp/appx/miragem-privacy",
        "/nvram/miragem/rootpersist/appx/miragem-privacy",
        NULL
    };
    for(int i = 0; cands[i]; i++){
        if(privacy_elf_shape(cands[i], 0, NULL, 0) == 0){
            if(privacy_copy_atomic(cands[i], PRIVACY_BIN, 0755, err, errn) == 0){
                unlink("/nvram/miragem/bin/miragem-privacy.md5");
                if(privacy_elf_shape(PRIVACY_BIN, 1, err, errn) != 0) return -1;
                return privacy_prepare_exec(err, errn);
            }
        }
    }
    if(err&&errn && !err[0]) snprintf(err,errn,"ELF ausente (re-stage rootpersist/root)");
    return -1;
}

static int privacy_atomic_text(const char *path, const char *data, mode_t mode, char *err, size_t errn){
    char dir[512], tmp[600];
    snprintf(dir, sizeof dir, "%s", path);
    char *slash = strrchr(dir, '/');
    if(!slash){ if(err&&errn) snprintf(err,errn,"path invalido"); return -1; }
    *slash = 0;
    if(strcmp(dir, "/nvram/miragem/bin") == 0 || strcmp(dir, "/nvram/miragem/privacy") == 0){
        if(privacy_mkdir_root("/nvram/miragem") != 0 || privacy_mkdir_root(dir) != 0){
            if(err&&errn) snprintf(err,errn,"falha ao criar diretorio");
            return -1;
        }
    }
    if(privacy_mkdir_root(dir) != 0){
        if(err&&errn) snprintf(err,errn,"diretorio invalido");
        return -1;
    }
    snprintf(tmp, sizeof tmp, "%s.tmp.%ld", path, (long)getpid());
    unlink(tmp);
    int fd = open(tmp, O_WRONLY|O_CREAT|O_EXCL|O_TRUNC, 0600);
    if(fd < 0){ if(err&&errn) snprintf(err,errn,"falha ao criar tmp config"); return -1; }
    size_t len = strlen(data), o = 0;
    while(o < len){
        ssize_t w = write(fd, data + o, len - o);
        if(w <= 0) break;
        o += (size_t)w;
    }
    int ok = (o == len) && fchown(fd, 0, 0) == 0 && fchmod(fd, mode) == 0 && fsync(fd) == 0;
    close(fd);
    if(!ok){ unlink(tmp); if(err&&errn) snprintf(err,errn,"falha ao gravar config"); return -1; }
    if(rename(tmp, path) != 0){ unlink(tmp); if(err&&errn) snprintf(err,errn,"falha ao renomear config"); return -1; }
    int dfd = open(dir, O_RDONLY);
    if(dfd >= 0){ (void)fsync(dfd); close(dfd); }
    sync();
    return 0;
}

static int privacy_write_conf(int enabled, char *err, size_t errn){
    char data[256];
    if(enabled) snprintf(data, sizeof data, "%s%s\n", PRIVACY_HEADER, PRIVACY_LINE);
    else snprintf(data, sizeof data, "%s", PRIVACY_HEADER);
    return privacy_atomic_text(PRIVACY_CONF, data, 0644, err, errn);
}

static int privacy_write_mirror(int enabled){
    char err[128];
    privacy_mkdir_root("/nvram/miragem/privacy");
    return privacy_atomic_text("/nvram/miragem/privacy/enabled", enabled ? "1\n" : "0\n", 0644, err, sizeof err);
}

static void privacy_status_reply(int c){
    char err[256] = "", *out;
    if(privacy_stage_bin(err, sizeof err) != 0){
        char e[300], b[600];
        jstr(e, sizeof e, err);
        snprintf(b, sizeof b, "{\"ok\":false,\"installed\":false,\"state\":\"unavailable\",\"error\":\"%s\"}", e);
        send_json(c, b);
        return;
    }
    out = malloc(65536);
    if(!out){ send_json(c, "{\"ok\":false,\"error\":\"sem memoria\"}"); return; }
    {
        char *argv[] = { (char *)PRIVACY_EXEC, "status", NULL };
        int rc = exec_capture(argv, out, 65536, 15000);
        const char *b, *e;
        char *x = out;
        while(*x == ' ' || *x == '\t' || *x == '\r' || *x == '\n') x++;
        size_t l = strlen(x);
        while(l && (x[l-1] == '\r' || x[l-1] == '\n' || x[l-1] == ' ' || x[l-1] == '\t')) x[--l] = 0;
        if(rc == 0 && x[0] == '{' && x[l-1] == '}'){
            send_json(c, x);
        } else {
            char eo[1200];
            jstr(eo, sizeof eo, x[0] ? x : err);
            char b2[1600];
            snprintf(b2, sizeof b2, "{\"ok\":false,\"installed\":true,\"rc\":%d,\"error\":\"status falhou\",\"output\":\"%s\"}", rc, eo);
            send_json(c, b2);
            (void)b; (void)e;
        }
    }
    free(out);
}

static void api_privacy(int c, const char *method, const char *body){
    char action[32] = "";
    if(!method || !strcmp(method, "GET")){ privacy_status_reply(c); return; }
    if(body) tw_form_get(body, "action", action, sizeof action);
    if(!action[0] || !strcmp(action, "status") || !strcmp(action, "refresh")){
        privacy_status_reply(c);
        return;
    }
    if(getuid() != 0){
        send_json(c, "{\"ok\":false,\"error\":\"requer root\"}");
        return;
    }
    {
        char ft[32] = "", lk[32] = "";
        (void)sr_get("chroot_findtask", ft, sizeof ft);
        (void)sr_get("grsec_lock", lk, sizeof lk);
        if(strcmp(ft, "0") || strcmp(lk, "0")){
            send_json(c, "{\"ok\":false,\"error\":\"requer superroot ativo\"}");
            return;
        }
    }
    int valid_action = !strcmp(action, "enable") || !strcmp(action, "disable") ||
                       !strcmp(action, "off") || !strcmp(action, "restore") ||
                       !strcmp(action, "apply");
    if(!valid_action){
        char ea[64];
        jstr(ea, sizeof ea, action);
        char b[256];
        snprintf(b, sizeof b, "{\"ok\":false,\"error\":\"acao invalida\",\"action\":\"%s\"}", ea);
        send_json(c, b);
        return;
    }
    char err[256] = "";
    if(privacy_stage_bin(err, sizeof err) != 0){
        char e[300], b[500];
        jstr(e, sizeof e, err);
        snprintf(b, sizeof b, "{\"ok\":false,\"action\":\"%s\",\"error\":\"%s\"}", action, e);
        send_json(c, b);
        return;
    }
    int wrote_conf = 0;
    if(!strcmp(action, "enable")){
        if(privacy_write_conf(1, err, sizeof err) != 0){
            char e[300], b[400];
            jstr(e, sizeof e, err);
            snprintf(b, sizeof b, "{\"ok\":false,\"action\":\"enable\",\"error\":\"%s\"}", e);
            send_json(c, b); return;
        }
        wrote_conf = 1;
        (void)privacy_write_mirror(1);
    } else if(!strcmp(action, "disable") || !strcmp(action, "off")){
        if(privacy_write_conf(0, err, sizeof err) != 0){
            char e[300], b[400];
            jstr(e, sizeof e, err);
            snprintf(b, sizeof b, "{\"ok\":false,\"action\":\"%s\",\"error\":\"%s\"}", action, e);
            send_json(c, b); return;
        }
        wrote_conf = 1;
        (void)privacy_write_mirror(0);
    }
    const char *sub = "status";
    if(!strcmp(action, "enable") || !strcmp(action, "apply")) sub = "apply";
    else if(!strcmp(action, "disable") || !strcmp(action, "off") || !strcmp(action, "restore")) sub = "restore";
    char *out = malloc(65536);
    if(!out){ send_json(c, "{\"ok\":false,\"error\":\"sem memoria\"}"); return; }
    char *argv[] = { (char *)PRIVACY_EXEC, (char *)sub, NULL };
    int rc = exec_capture(argv, out, 65536, 25000);
    char *x = out;
    while(*x == ' ' || *x == '\t' || *x == '\r' || *x == '\n') x++;
    size_t l = strlen(x);
    while(l && (x[l-1] == '\r' || x[l-1] == '\n' || x[l-1] == ' ' || x[l-1] == '\t')) x[--l] = 0;
    int has_status = (x[0] == '{' && l > 1 && x[l-1] == '}');
    char resp[65536 + 1024];
    char erresc[300] = "";
    if(rc != 0) {
        char msg[64];
        snprintf(msg, sizeof msg, "%s falhou (rc=%d)", sub, rc);
        jstr(erresc, sizeof erresc, msg);
    }
    int n;
    if(has_status){
        n = snprintf(resp, sizeof resp,
            "{\"ok\":%s,\"action\":\"%s\",\"command\":\"%s\",\"rc\":%d,\"config_written\":%s%s%s%s,\"status\":",
            rc == 0 ? "true" : "false", action, sub, rc, wrote_conf ? "true" : "false",
            rc ? ",\"error\":\"" : "", rc ? erresc : "", rc ? "\"" : "");
        if(n > 0 && (size_t)n < sizeof resp){
            size_t rem = sizeof resp - (size_t)n - 1;
            if(l < rem){
                memcpy(resp + n, x, l);
                resp[n + l] = '}';
                resp[n + l + 1] = 0;
            } else {
                snprintf(resp + n, rem, "null}");
            }
        }
    } else {
        char eo[1024];
        jstr(eo, sizeof eo, x);
        n = snprintf(resp, sizeof resp,
            "{\"ok\":%s,\"action\":\"%s\",\"command\":\"%s\",\"rc\":%d,\"config_written\":%s,"
            "\"error\":\"%s\",\"output\":\"%s\"}",
            rc == 0 ? "true" : "false", action, sub, rc, wrote_conf ? "true" : "false",
            rc ? erresc : "status sem JSON", eo);
    }
    if(n >= 0) send_json(c, resp);
    free(out);
}

static void trim_bounds(const char *s, const char **b, const char **e){
    const char *x;
    if(!s) s = "";
    while(*s == ' ' || *s == '\t' || *s == '\r' || *s == '\n') s++;
    x = s + strlen(s);
    while(x > s && (x[-1] == ' ' || x[-1] == '\t' || x[-1] == '\r' || x[-1] == '\n')) x--;
    *b = s;
    *e = x;
}

/* Normaliza a saida de list-slots: JSON array/objeto e' embutido como esta;
 * linhas simples viram um array de strings JSON. */
static void slots_to_json(const char *raw, char *out, size_t n){
    const char *b, *e, *p;
    size_t o = 0;
    int first = 1;
    if(!out || n < 4) return;
    out[0] = 0;
    trim_bounds(raw, &b, &e);
    if(e > b && ((*b == '[' && e[-1] == ']') || (*b == '{' && e[-1] == '}'))){
        size_t len = (size_t)(e - b);
        if(len >= n) len = n - 1;
        memcpy(out, b, len);
        out[len] = 0;
        return;
    }
    cap_append(out, n, &o, "[", 1);
    p = b;
    while(p < e){
        const char *nl = p, *lb, *le;
        while(nl < e && *nl != '\n') nl++;
        lb = p; le = nl;
        while(lb < le && (*lb == ' ' || *lb == '\t' || *lb == '\r')) lb++;
        while(le > lb && (le[-1] == ' ' || le[-1] == '\t' || le[-1] == '\r')) le--;
        if(le > lb && *lb != '#'){
            char item[512], esc[1100];
            size_t ll = (size_t)(le - lb);
            int w;
            if(ll >= sizeof item) ll = sizeof item - 1;
            memcpy(item, lb, ll); item[ll] = 0;
            jstr(esc, sizeof esc, item);
            if(!first) cap_append(out, n, &o, ",", 1);
            w = snprintf(out + o, n - o, "\"%s\"", esc);
            if(w < 0) break;
            if((size_t)w >= n - o){ o = n - 1; out[o] = 0; break; }
            o += (size_t)w;
            first = 0;
        }
        p = (nl < e) ? nl + 1 : e;
    }
    if(o + 1 < n){ out[o++] = ']'; out[o] = 0; }
    else out[n - 1] = 0;
}

static void status_to_json(const char *raw, int rc, char *out, size_t n){
    const char *b, *e;
    if(!out || n < 4) return;
    out[0] = 0;
    trim_bounds(raw, &b, &e);
    if(e > b && (*b == '{' || *b == '[')){
        size_t len = (size_t)(e - b);
        if(len >= n) len = n - 1;
        memcpy(out, b, len);
        out[len] = 0;
        return;
    }
    {
        char esc[12000];
        jstr(esc, sizeof esc, raw ? raw : "");
        snprintf(out, n, "{\"output\":\"%s\",\"rc\":%d}", esc, rc);
    }
}

static void api_store(int c){
    char *buf = NULL;
    long len = 0;
    if(readfile(STORE_JSON, &buf, &len) == 0 && buf && len > 0){
        send_json(c, buf);
        free(buf);
        return;
    }
    free(buf);
    send_json(c, "{\"ok\":false,\"error\":\"store catalog not found\","
                 "\"msg\":\"catalogo da loja ausente\",\"apps\":[]}");
}

static long tw_content_length(const char *req);

static void store_repos_json(int c){
    char *buf = NULL;
    long len = 0;
    char body[8192];
    size_t o = 0;
    int first = 1;
    o += (size_t)snprintf(body+o, sizeof body-o, "{\"repos\":[");
    if(readfile(STORE_REPOS, &buf, &len) == 0 && len > 0){
        char *copy = strdup(buf), *save = NULL, *line;
        for(line = strtok_r(copy, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
            char *p1 = strchr(line, '|');
            char *p2 = p1 ? strchr(p1 + 1, '|') : NULL;
            char nm[256], ur[1024];
            if(!p1 || !p2) continue;
            *p1 = 0; *p2 = 0;
            jstr(nm, sizeof nm, p1 + 1);
            jstr(ur, sizeof ur, p2 + 1);
            o += (size_t)snprintf(body+o, sizeof body-o,
                "%s{\"enabled\":%s,\"name\":\"%s\",\"url\":\"%s\"}",
                first ? "" : ",", atoi(line) ? "true" : "false", nm, ur);
            first = 0;
            if(o > sizeof body - 384) break;
        }
        free(copy);
    } else {
        char nm[128], ur[1024];
        jstr(nm, sizeof nm, STORE_DEF_NAME);
        jstr(ur, sizeof ur, STORE_DEF_URL);
        o += (size_t)snprintf(body+o, sizeof body-o,
            "{\"enabled\":true,\"name\":\"%s\",\"url\":\"%s\"}", nm, ur);
    }
    free(buf);
    o += (size_t)snprintf(body+o, sizeof body-o, "]}");
    send_json(c, body);
}

static void api_store_repos(int c, const char *method, const char *body){
    char action[32] = "", name[256] = "", url[1024] = "";
    char *buf = NULL;
    long len = 0;
    char out[16384];
    size_t o = 0;
    int found = 0, first = 1;
    if(!strcmp(method, "GET")){ store_repos_json(c); return; }
    if(strcmp(method, "POST")){ send_json(c, "{\"ok\":false,\"msg\":\"use GET/POST\"}"); return; }
    tw_form_get(body, "action", action, sizeof action);
    tw_form_get(body, "name", name, sizeof name);
    tw_form_get(body, "url", url, sizeof url);
    if(strcmp(action, "add") && strcmp(action, "remove") && strcmp(action, "toggle")){
        send_json(c, "{\"ok\":false,\"msg\":\"action invalida\"}");
        return;
    }
    if(strncmp(url, "http://", 7) && strncmp(url, "https://", 8)){
        send_json(c, "{\"ok\":false,\"msg\":\"url invalida\"}");
        return;
    }
    (void)run("/bin/mkdir -p " STORE_DIR);
    if(readfile(STORE_REPOS, &buf, &len) != 0 || len == 0){
        char def[1600];
        int dl = snprintf(def, sizeof def, "1|%s|%s\n", STORE_DEF_NAME, STORE_DEF_URL);
        (void)tw_write(STORE_REPOS, def, (size_t)dl, 0644);
        free(buf); buf = NULL; len = 0;
    }
    if(readfile(STORE_REPOS, &buf, &len) == 0 && len > 0){
        char *copy = strdup(buf), *save = NULL, *line;
        for(line = strtok_r(copy, "\n", &save); line; line = strtok_r(NULL, "\n", &save)){
            char *p1 = strchr(line, '|');
            char *p2 = p1 ? strchr(p1 + 1, '|') : NULL;
            char *u;
            if(!p1 || !p2) continue;
            u = p2 + 1;
            if(!strcmp(action, "remove") && !strcmp(u, url)){ found = 1; continue; }
            if(!strcmp(action, "toggle") && !strcmp(u, url)){ line[0] = (line[0] == '1') ? '0' : '1'; found = 1; }
            o += (size_t)snprintf(out+o, sizeof out-o, "%s%s", first ? "" : "\n", line);
            first = 0;
        }
        free(copy);
    }
    if(!strcmp(action, "add")){
        if(!name[0]) snprintf(name, sizeof name, "Repo");
        o += (size_t)snprintf(out+o, sizeof out-o, "%s1|%s|%s", first ? "" : "\n", name, url);
        first = 0;
        found = 1;
    }
    if(o > sizeof out - 1) o = sizeof out - 1;
    out[o] = 0;
    if(found) (void)tw_write(STORE_REPOS, out, o, 0644);
    free(buf);
    store_repos_json(c);
}

/* Upload binario do pacote (JS fetch do repo -> POST /api/store/package/<id>).
 * Grava em /tmp/miragem/store/packages/<id>.zip (limite 32 MB). */
static void api_store_package(int c, const char *req, ssize_t n, const char *method, const char *id){
    char dest[512], idbuf[80], resp[512], buf[8192];
    const char *sep;
    size_t hdrlen, have, total = 0;
    long clen;
    int fd;
    if(strcmp(method, "POST")){ send_json(c, "{\"ok\":false,\"msg\":\"use POST\"}"); return; }
    if(!tw_valid_id(id)){
        send_json(c, "{\"ok\":false,\"msg\":\"id invalido\"}");
        return;
    }
    snprintf(idbuf, sizeof idbuf, "%s", id);
    sep = strstr(req, "\r\n\r\n");
    clen = tw_content_length(req);
    if(!sep || clen <= 0 || clen > 32 * 1024 * 1024){
        send_json(c, "{\"ok\":false,\"msg\":\"corpo invalido (Content-Length 1..32MB)\"}");
        return;
    }
    hdrlen = (size_t)(sep + 4 - req);
    have = (n > (ssize_t)hdrlen) ? (size_t)(n - hdrlen) : 0;
    if(have > (size_t)clen) have = (size_t)clen;
    (void)run("/bin/mkdir -p " STORE_PKGS);
    snprintf(dest, sizeof dest, "%s/%s.zip", STORE_PKGS, idbuf);
    fd = open(dest, O_WRONLY|O_CREAT|O_TRUNC, 0644);
    if(fd < 0){
        send_json(c, "{\"ok\":false,\"msg\":\"nao consegui criar arquivo do pacote\"}");
        return;
    }
    if(have > 0){
        ssize_t w = write(fd, req + hdrlen, have);
        if(w < 0 || (size_t)w != have){ close(fd); unlink(dest); send_json(c, "{\"ok\":false,\"msg\":\"falha ao gravar pacote\"}"); return; }
        total = have;
    }
    while(total < (size_t)clen){
        size_t want = (size_t)clen - total;
        ssize_t r;
        if(want > sizeof buf) want = sizeof buf;
        r = recv(c, buf, want, 0);
        if(r <= 0) break;
        {
            ssize_t w = write(fd, buf, (size_t)r);
            if(w < 0 || w != r) break;
            total += (size_t)r;
        }
    }
    close(fd);
    if(total != (size_t)clen){
        unlink(dest);
        send_json(c, "{\"ok\":false,\"msg\":\"upload incompleto\"}");
        return;
    }
    snprintf(resp, sizeof resp,
        "{\"ok\":true,\"id\":\"%s\",\"bytes\":%lu,\"path\":\"%s\"}",
        idbuf, (unsigned long)total, dest);
    send_json(c, resp);
}

static void api_apps(int c){
    char out[32768], sjs[16384], sljs[32768], body[65536];
    int helper = access(APPS_SH, X_OK) == 0;
    int rc1 = -1, rc2 = -1;
    if(!helper){
        send_json(c, "{\"ok\":false,\"helper\":false,"
                     "\"msg\":\"apps.sh ausente (rode install_manager.sh)\","
                     "\"status\":{},\"slots\":[]}");
        return;
    }
    {
        char *argv_s[] = { (char *)APPS_SH, "status", NULL };
        rc1 = exec_capture(argv_s, out, sizeof out, 30000);
    }
    status_to_json(out, rc1, sjs, sizeof sjs);
    {
        char *argv_l[] = { (char *)APPS_SH, "list-slots", NULL };
        rc2 = exec_capture(argv_l, out, sizeof out, 30000);
    }
    slots_to_json(out, sljs, sizeof sljs);
    snprintf(body, sizeof body,
        "{\"ok\":true,\"helper\":true,\"status_rc\":%d,\"slots_rc\":%d,"
        "\"status\":%s,\"slots\":%s}",
        rc1, rc2, sjs, sljs);
    send_json(c, body);
}

static void api_apps_slots(int c){
    char out[32768], sljs[32768], resp[40960];
    char *argv_l[] = { (char *)APPS_SH, "list-slots", NULL };
    int rc;
    if(access(APPS_SH, X_OK) != 0){
        send_json(c, "{\"ok\":false,\"helper\":false,"
                     "\"msg\":\"apps.sh ausente (rode install_manager.sh)\",\"slots\":[]}");
        return;
    }
    rc = exec_capture(argv_l, out, sizeof out, 30000);
    slots_to_json(out, sljs, sizeof sljs);
    snprintf(resp, sizeof resp, "{\"ok\":%s,\"rc\":%d,\"slots\":%s}",
             rc == 0 ? "true" : "false", rc, sljs);
    send_json(c, resp);
}

static void api_apps_reapply(int c, const char *method){
    char out[16384], eout[16600], resp[17000];
    char *argv[] = { (char *)APPS_SH, "reapply", NULL };
    int rc;
    if(strcmp(method, "POST")){
        send_json(c, "{\"ok\":false,\"msg\":\"use POST\"}");
        return;
    }
    if(access(APPS_SH, X_OK) != 0){
        send_json(c, "{\"ok\":false,\"msg\":\"apps.sh ausente (rode install_manager.sh)\"}");
        return;
    }
    rc = exec_capture(argv, out, sizeof out, 180000);
    jtext(eout, sizeof eout, out, strlen(out));
    snprintf(resp, sizeof resp, "{\"ok\":%s,\"rc\":%d,\"output\":\"%s\"}",
             rc == 0 ? "true" : "false", rc, eout);
    send_json(c, resp);
}

static void api_apps_action(int c, const char *op, const char *id,
                            const char *method, const char *query,
                            const char *body){
    char slot[64] = "", idbuf[64], eid[132], eslot[132], out[16384];
    char eout[34000], resp[36000];
    char *argv[5];
    int rc;
    if(strcmp(method, "POST")){
        send_json(c, "{\"ok\":false,\"msg\":\"use POST\"}");
        return;
    }
    if(!tw_valid_id(id)){
        send_json(c, "{\"ok\":false,\"msg\":\"id invalido\"}");
        return;
    }
    snprintf(idbuf, sizeof idbuf, "%s", id);
    if(query && *query) (void)tw_form_get(query, "slot", slot, sizeof slot);
    if(!slot[0] && body && *body) (void)tw_form_get(body, "slot", slot, sizeof slot);
    if(slot[0] && !valid_slot(slot)){
        send_json(c, "{\"ok\":false,\"msg\":\"slot invalido\"}");
        return;
    }
    if(access(APPS_SH, X_OK) != 0){
        send_json(c, "{\"ok\":false,\"msg\":\"apps.sh ausente (rode install_manager.sh)\"}");
        return;
    }
    argv[0] = (char *)APPS_SH;
    argv[1] = (char *)op;
    argv[2] = idbuf;
    if(!strcmp(op, "install") && slot[0]){
        argv[3] = slot;
        argv[4] = NULL;
    } else {
        argv[3] = NULL;
        argv[4] = NULL;
    }
    {
        char upkg[512];
        snprintf(upkg, sizeof upkg, "%s/%s.zip", STORE_PKGS, idbuf);
        if(!strcmp(op, "install") && access(upkg, R_OK) == 0) setenv("MIRAGEM_APP_PACKAGE", upkg, 1);
        else unsetenv("MIRAGEM_APP_PACKAGE");
    }
    rc = exec_capture(argv, out, sizeof out, 180000);
    unsetenv("MIRAGEM_APP_PACKAGE");
    jstr(eid, sizeof eid, idbuf);
    jstr(eslot, sizeof eslot, slot);
    jtext(eout, sizeof eout, out, strlen(out));
    snprintf(resp, sizeof resp,
        "{\"ok\":%s,\"id\":\"%s\",\"kind\":\"%s\",\"slot\":\"%s\",\"rc\":%d,\"output\":\"%s\"}",
        rc == 0 ? "true" : "false", eid, op, eslot, rc, eout);
    send_json(c, resp);
}

static long tw_content_length(const char *req){
    const char *p = req;
    while((p = strchr(p, '\n'))){
        p++;
        if(!strncasecmp(p, "Content-Length:", 15)) return atol(p + 15);
    }
    return -1;
}

static char *read_http_body(int c, const char *req, ssize_t n, size_t *out_len){
    const char *sep = strstr(req, "\r\n\r\n");
    size_t hdr, have;
    long clen;
    char *body;
    if(!sep) return NULL;
    hdr = (size_t)(sep + 4 - req);
    clen = tw_content_length(req);
    if(clen <= 0 || clen > 2 * 1024 * 1024) return NULL;
    body = malloc((size_t)clen + 1);
    if(!body) return NULL;
    have = (n > (ssize_t)hdr) ? (size_t)(n - hdr) : 0;
    if(have > (size_t)clen) have = (size_t)clen;
    memcpy(body, req + hdr, have);
    while(have < (size_t)clen){
        ssize_t r = recv(c, body + have, (size_t)clen - have, 0);
        if(r <= 0) break;
        have += (size_t)r;
    }
    body[have] = 0;
    *out_len = have;
    return body;
}

static void handle(int c){
    char req[4096];
    ssize_t n = recv(c, req, sizeof req - 1, 0);
    if(n <= 0){ close(c); return; }
    req[n] = 0;
    char method[8] = "", target[1024] = "";
    sscanf(req, "%7s %1023s", method, target);
    char *q = strchr(target, '?');
    char *query = NULL;
    if(q){ *q = 0; query = q + 1; }

    /* CORS preflight (manager no Ginga/file:// falando com 127.0.0.1:8090).
     * Precisa responder antes do roteamento: os endpoints POST nao tem OPTIONS. */
    if(!strcmp(method, "OPTIONS")){
        const char *r = "HTTP/1.1 204 No Content\r\n"
                        "Access-Control-Allow-Origin: *\r\n"
                        "Access-Control-Allow-Methods: GET,POST,OPTIONS\r\n"
                        "Access-Control-Allow-Headers: Content-Type\r\n"
                        "Access-Control-Allow-Private-Network: true\r\n"
                        "Access-Control-Max-Age: 86400\r\n"
                        "Content-Length: 0\r\nConnection: close\r\n\r\n";
        send(c,r,strlen(r),0); close(c); return;
    }

    /* API */
    if(!strncmp(target, "/api/", 5)){
        const char *a = target + 5;
        if(!strcmp(a, "store")) { api_store(c); close(c); return; }
        if(!strcmp(a, "store/repos")) {
            size_t blen = 0;
            char *body = NULL;
            if(!strcmp(method, "POST")) body = read_http_body(c, req, n, &blen);
            api_store_repos(c, method, body);
            free(body);
            (void)blen;
            close(c); return;
        }
        if(!strncmp(a, "store/package/", 14)) {
            api_store_package(c, req, n, method, a + 14);
            close(c); return;
        }
        if(!strcmp(a, "apps")) { api_apps(c); close(c); return; }
        if(!strcmp(a, "apps/slots")) { api_apps_slots(c); close(c); return; }
        if(!strcmp(a, "apps/reapply")) { api_apps_reapply(c, method); close(c); return; }
        if(!strncmp(a, "apps/install/", 13)){
            size_t blen = 0;
            char *body = NULL;
            if(!strcmp(method, "POST")) body = read_http_body(c, req, n, &blen);
            api_apps_action(c, "install", a + 13, method, query, body);
            free(body);
            (void)blen;
            close(c); return;
        }
        if(!strncmp(a, "apps/remove/", 12)){
            size_t blen = 0;
            char *body = NULL;
            if(!strcmp(method, "POST")) body = read_http_body(c, req, n, &blen);
            api_apps_action(c, "remove", a + 12, method, query, body);
            free(body);
            (void)blen;
            close(c); return;
        }
        if(!strcmp(a, "persistence")) { api_persistence(c); close(c); return; }
        if(!strcmp(a, "privacy")) {
            size_t blen = 0;
            char *body = NULL;
            if(!strcmp(method, "POST")) body = read_http_body(c, req, n, &blen);
            api_privacy(c, method, body);
            free(body);
            (void)blen;
            close(c); return;
        }
        if(!strcmp(a, "sysinfo")) { api_sysinfo(c); close(c); return; }
        if(!strcmp(a, "diag"))    { api_diag(c); close(c); return; }
        if(!strcmp(a, "logs"))    { api_logs(c); close(c); return; }
        if(!strcmp(a, "remote")) {
            size_t blen = 0;
            char *body = read_http_body(c, req, n, &blen);
            api_remote(c, method, body);
            free(body);
            (void)blen;
            close(c); return;
        }
        if(!strncmp(a, "tweaks/", 7)){
            size_t blen = 0;
            char *body = read_http_body(c, req, n, &blen);
            if(!strcmp(a, "tweaks/repos")) api_tweaks_repos(c, method, body);
            else if(!strcmp(a, "tweaks/status")) api_tweaks_status(c);
            else if(!strcmp(a, "tweaks/run")) api_tweaks_run(c, body);
            else send_json(c, "{\"ok\":false,\"msg\":\"rota tweaks\"}");
            free(body);
            (void)blen;
            close(c); return;
        }
        if(!strcmp(a, "status"))  { api_status(c); close(c); return; }
        if(!strcmp(a, "targets")) { send_file(c, KERNELS_JSON); close(c); return; }
        if(!strcmp(a, "plugins")) { api_plugins(c); close(c); return; }
        if(!strcmp(a, "info"))    { api_status(c); close(c); return; }
        if(!strcmp(a, "superroot")) { api_superroot(c); close(c); return; }
        if(!strncmp(a, "superroot/target/", 17)) { api_superroot_target(c, a + 17); close(c); return; }
        if(!strcmp(a, "superroot/install")) { (void)ensure_srpatch(); api_superroot(c); close(c); return; }
        if(!strncmp(a, "superroot/", 10)) {
            char sub[64] = "", addr[16] = "0x8091e574";
            const char *p = a + 10, *last = strrchr(p, '/');
            const char *x = NULL;
            if(last && last[1] == '0' && (last[2] == 'x' || last[2] == 'X')) x = last + 1;
            size_t n = x ? (size_t)(last - p) : strlen(p);
            if(n >= sizeof sub) n = sizeof sub - 1;
            memcpy(sub, p, n); sub[n] = 0;
            if(x){
                size_t m = strlen(x);
                int valid = (m > 2 && m < sizeof addr);
                size_t k;
                for(k = 2; valid && k < m; k++)
                    if(!strchr("0123456789abcdefABCDEF", x[k])) valid = 0;
                if(valid) snprintf(addr, sizeof addr, "%s", x);
            }
            api_superroot_action(c, sub, addr);
            close(c); return;
        }
        if(!strcmp(a, "zipapp") || !strcmp(a, "zipapp/status")) {
            api_zipapp_status(c, NULL); close(c); return;
        }
        if(!strncmp(a, "zipapp/status/", 14)) {
            api_zipapp_status(c, a + 14); close(c); return;
        }
        if(!strncmp(a, "zipapp/", 7)) {
            api_zipapp_action(c, a + 7); close(c); return;
        }
        if(!strcmp(a, "dlna")) {
            api_dlna_status(c); close(c); return;
        }
        if(!strncmp(a, "dlna/", 5)) {
            api_dlna_action(c, a + 5); close(c); return;
        }
        if(!strcmp(a, "screen") || !strcmp(a, "screen/status")) {
            api_screen_status(c); close(c); return;
        }
        if(!strncmp(a, "screen/", 7)) {
            api_screen_action(c, a + 7); close(c); return;
        }
        api_action(c, a);
        close(c); return;
    }

    if(!strcmp(method, "GET")){
        char path[1024];
        if(!strcmp(target, "/") || !strcmp(target, "")) snprintf(path,sizeof path,"%s/index.html", g_dir);
        else snprintf(path,sizeof path,"%s%s", g_dir, target);
        if(strstr(path, "..")){ close(c); return; }
        send_file(c, path);
    } else {
        const char *r = "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        send(c,r,strlen(r),0);
    }
    close(c);
}

int main(int argc, char **argv){
    int i;
    for(i = 1; i < argc; i++){
        if(!strcmp(argv[i], "-p") && i + 1 < argc) g_port = atoi(argv[++i]);
        else if(!strcmp(argv[i], "-d") && i + 1 < argc){ snprintf(g_dir,sizeof g_dir,"%s",argv[++i]); }
        else if(!strcmp(argv[i], "-a") && i + 1 < argc){ snprintf(g_bind,sizeof g_bind,"%s",argv[++i]); }
    }
    signal(SIGCHLD, SIG_IGN);
    signal(SIGPIPE, SIG_IGN);

    int s = socket(AF_INET, SOCK_STREAM, 0);
    if(s < 0){ perror("socket"); return 1; }
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in a;
    memset(&a,0,sizeof a);
    a.sin_family = AF_INET;
    a.sin_port = htons((unsigned short)g_port);
    a.sin_addr.s_addr = inet_addr(g_bind);
    if(bind(s,(struct sockaddr*)&a,sizeof a) < 0){ perror("bind"); return 1; }
    if(listen(s, 16) < 0){ perror("listen"); return 1; }

    (void)ensure_srpatch();
    fprintf(stderr, "miragemd: http://%s:%d/ (dir %s)\n", g_bind, g_port, g_dir);
    for(;;){
        int c = accept(s, 0, 0);
        if(c < 0){ if(errno == EINTR) continue; usleep(50000); continue; }
        if(fork() == 0){ close(s); handle(c); _exit(0); }
        close(c);
        while(waitpid(-1, 0, WNOHANG) > 0) ;
    }
    return 0;
}
