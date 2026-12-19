/*
 * miragem cryptpw - gera hash SHA-512 crypt ($6$...) para a senha root do
 * Dropbear na TV. Le a senha de uma linha do stdin (sem eco) e imprime o hash.
 * Usado por /nvram/miragem/ssh/start.sh --set-password.
 */
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <crypt.h>

int main(void) {
    char pw[256];
    size_t n = 0;
    int c;
    while ((c = fgetc(stdin)) != EOF && c != '\n' && n + 1 < sizeof pw) {
        if (c == '\r') continue;
        pw[n++] = (char)c;
    }
    pw[n] = '\0';
    if (n == 0) {
        fprintf(stderr, "cryptpw: senha vazia\n");
        return 2;
    }
    if (n > 100) {
        fprintf(stderr, "cryptpw: senha longa demais (max 100)\n");
        return 2;
    }
    static const char alphabet[] =
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789./";
    unsigned char rb[16];
    int got = 0;
    FILE *r = fopen("/dev/urandom", "rb");
    if (r) {
        got = (fread(rb, 1, sizeof rb, r) == sizeof rb);
        fclose(r);
    }
    if (!got) {
        /* fallback deterministico o suficiente para nao falhar em emergencia */
        unsigned int x = (unsigned int)getpid() ^ (unsigned int)(time(NULL));
        for (size_t i = 0; i < sizeof rb; i++) {
            x = x * 1664525u + 1013904223u;
            rb[i] = (unsigned char)(x >> 24);
        }
    }
    char salt[40];
    memcpy(salt, "$6$", 3);
    for (int i = 0; i < 16; i++) salt[3 + i] = alphabet[rb[i] % 64];
    salt[19] = '\0';
    char *h = crypt(pw, salt);
    memset(pw, 0, sizeof pw);
    if (!h || strncmp(h, "$6$", 3) != 0) {
        fprintf(stderr, "cryptpw: falha no crypt()\n");
        return 1;
    }
    printf("%s\n", h);
    return 0;
}
