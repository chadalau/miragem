/* Host unit tests for privacy_core helpers (compile with -DPRIVACY_TEST_BUILD). */
#define _GNU_SOURCE
#include "privacy.h"

#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int main(void)
{
    int en = -1;
    char err[256];

    assert(privacy_parse_config_text("# c\n", &en, err, sizeof err) == 1 && en == 0);
    assert(privacy_parse_config_text(PRIVACY_BOOT_LINE "\n", &en, err, sizeof err) == 1 && en == 1);
    assert(privacy_parse_config_text("# x\n  " PRIVACY_BOOT_LINE "  \n", &en, err, sizeof err) == 1 && en == 1);
    assert(privacy_parse_config_text("miragemprivacy:/bin/sh\n", &en, err, sizeof err) == 0 && en == 0);
    assert(privacy_parse_config_text(PRIVACY_BOOT_LINE "\n" PRIVACY_BOOT_LINE "\n", &en, err, sizeof err) == 0);
    assert(privacy_parse_config_text("foo\n", &en, err, sizeof err) == 0);
    assert(privacy_parse_config_text(PRIVACY_BOOT_LINE "; echo x\n", &en, err, sizeof err) == 0);

    char k[64], v[64];
    assert(privacy_backup_parse_line("ACR/Enabled|false\n", k, sizeof k, v, sizeof v) == 1);
    assert(strcmp(k, "ACR/Enabled") == 0 && strcmp(v, "false") == 0);
    assert(privacy_backup_parse_line("Bluetooth/AutoUpdate|\r\n", k, sizeof k, v, sizeof v) == 1);
    assert(strcmp(v, "") == 0);
    assert(privacy_backup_parse_line("sem-separador\n", k, sizeof k, v, sizeof v) == 0);

    char esc[64];
    assert(privacy_json_escape("a\"b\\c\nd", esc, sizeof esc) == 0);
    assert(strcmp(esc, "a\\\"b\\\\c d") == 0);

    /* config atomic write + inspect in a fake root (test build) */
    char td[] = "/tmp/miragem-privacy-unit-XXXXXX";
    assert(mkdtemp(td) != NULL);
    setenv("MIRAGEM_PRIVACY_TEST_ROOT", td, 1);
    privacy_init_root();
    char cmd[512];
    snprintf(cmd, sizeof cmd, "mkdir -p '%s/nvram/miragem/bin'", td);
    assert(system(cmd) == 0);
    assert(privacy_write_autostart(1, err, sizeof err) == 0);
    privacy_config_info ci;
    privacy_inspect_config(&ci);
    assert(ci.exists && ci.valid && ci.enabled);
    /* binary absent -> enabled config invalid for boot but syntax valid */
    assert(!ci.binary_ok);
    assert(privacy_write_autostart(0, err, sizeof err) == 0);
    privacy_inspect_config(&ci);
    assert(ci.exists && ci.valid && !ci.enabled);
    /* legacy state */
    char p[700];
    snprintf(p, sizeof p, "%s/nvram/miragem/autostart.conf", td);
    unlink(p);
    snprintf(cmd, sizeof cmd, "mkdir -p '%s/nvram/miragem/apps' '%s/nvram/miragem/privacy'; printf 'enabled=1\\n' > '%s/nvram/miragem/apps/privacy.meta'; printf '1\\n' > '%s/nvram/miragem/privacy/enabled'", td, td, td, td);
    assert(system(cmd) == 0);
    privacy_inspect_config(&ci);
    assert(!ci.exists && ci.legacy);
    /* backup validation */
    char bp[700];
    snprintf(bp, sizeof bp, "%s/bp.tsv", td);
    FILE *f = fopen(bp, "w");
    const char *kv[] = {
        "ACR/Enabled", "ACR/Authorize", "ACR/AutoSuggestEnabled", "ACR/Backoff",
        "ACR/DAI/Enabled", "ACR/DAI/Authorize", "AdIdTrackingDisabled",
        "IsOptOutVoice", "HbbTVDoNotTrack", "Bluetooth/AutoUpdate",
        "Bluetooth/AuxDataAutoUpdate"
    };
    for (int i = 0; i < 11; i++) fprintf(f, "%s|x\n", kv[i]);
    fclose(f);
    assert(privacy_backup_valid_file(bp) == 1);
    f = fopen(bp, "w");
    fprintf(f, "ACR/Enabled|x\n");
    fclose(f);
    assert(privacy_backup_valid_file(bp) == 0);
    snprintf(cmd, sizeof cmd, "rm -rf '%s'", td);
    assert(system(cmd) == 0);
    printf("OK: privacy C unit tests passed\n");
    return 0;
}
