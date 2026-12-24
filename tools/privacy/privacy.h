#ifndef MIRAGEM_PRIVACY_H
#define MIRAGEM_PRIVACY_H

#include <stddef.h>

#define PRIVACY_VERSION "2.0.0"
#define PRIVACY_IMPLEMENTATION "elf"

#define PATH_STATE_DIR       "/nvram/miragem/privacy"
#define PATH_RUN_DIR         "/tmp/miragem/privacy"
#define PATH_BACKUP_DIR      "/nvram/miragem/privacy/backup"
#define PATH_ENABLED_FILE    "/nvram/miragem/privacy/enabled"
#define PATH_LINKDB_BACKUP   "/nvram/miragem/privacy/backup/linkdb.tsv"
#define PATH_RUN_HOSTS       "/tmp/miragem/privacy/hosts"
#define PATH_REAL_MNT        "/tmp/miragem/privacy/nvram-real"
#define PATH_SYS_HOSTS       "/etc/hosts"
#define PATH_DNS_HOSTS       "/var/run/dnsmasq/etc/hosts"
#define PATH_DNS_PIDFILE     "/var/run/dnsmasq/dnsmasq.pid"
#define PATH_LINKDB          "/nvram/system.conf.db"
#define PATH_LINKDBEDIT      "/bin/linkdbedit"
#define PATH_CHAIN           "MIRAGEM_PRIVACY"
#define PATH_CHAIN6          "MIRAGEM_PRIVACY6"
#define PATH_CONFIG          "/nvram/miragem/autostart.conf"
#define PATH_BIN             "/nvram/miragem/bin/miragem-privacy"
#define PATH_BIN_MD5         "/nvram/miragem/bin/miragem-privacy.md5"
#define PATH_LEGACY_META     "/nvram/miragem/apps/privacy.meta"
#define PATH_LOCK            "/tmp/miragem/privacy/.lock"

#define PRIVACY_BOOT_LINE "miragemprivacy:/nvram/miragem/bin/miragem-privacy"

typedef struct {
    int exists;
    int valid;
    int enabled;
    int binary_ok;
    int legacy;
    char error[256];
} privacy_config_info;

typedef struct {
    int total;
    int both;
    int overlay_matched;
    int real_matched;
    int overlay_ok;
    int real_ok;
    int real_access;
} privacy_linkdb_result;

void privacy_init_root(void);
const char *privacy_path(const char *abs, char *buf, size_t n);

/* config / allowlist */
int privacy_parse_config_text(const char *text, int *enabled, char *err, size_t errn);
void privacy_inspect_config(privacy_config_info *ci);
int privacy_validate_elf_binary(const char *path, char *err, size_t errn);
int privacy_write_autostart(int enabled, char *err, size_t errn);

/* state */
int privacy_read_enabled_file(void); /* 1, 0, -1 ausente/invalido */
int privacy_is_root(void);
int privacy_superroot_ok(void);

/* CLI operations (return process exit code, print status JSON) */
int privacy_cmd_status(void);
int privacy_cmd_apply(void);
int privacy_cmd_restore(void);
int privacy_cmd_linkdb(int apply);

/* exposed for unit tests */
int privacy_backup_valid_file(const char *path);
int privacy_backup_parse_line(const char *line, char *key, size_t keyn, char *val, size_t valn);
int privacy_json_escape(const char *in, char *out, size_t outn);

#endif
