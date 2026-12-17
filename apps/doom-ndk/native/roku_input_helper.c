/*
 * roku_input_helper.c - helper dinamico (glibc do Roku) que usa
 * libRokuNDK.so / RokuInputContext para ler o controle remoto da TV e
 * imprimir eventos compactos no stdout:
 *
 *   E <down 0|1> <keymask>
 *
 * keymask: 0x1=up 0x2=down 0x4=left 0x8=right 0x10=OK/Select 0x20=Back
 *          0x40=Play 0x80=Rev 0x100=Fwd 0x200=Info
 *
 * O Doom (estatico musl) roda este helper como filho com stdout num pipe,
 * preservando o chroot/uid/env do processo NDK.
 *
 * Build: ver build_input_helper.sh (precisa dos .so do Roku e crt1.o glibc).
 */
#include <stdio.h>
#include <stdint.h>
#include <unistd.h>
#include <string.h>
#include <stdlib.h>
#include <signal.h>

typedef struct RokuInputContext RokuInputContext;
extern int RokuInputContext_create(RokuInputContext **out);
extern int RokuInputContext_getEvent(RokuInputContext *ctx, void **ev_out);
extern int RokuInputEvent_getType(void *ev);
extern int RokuInputEvent_getKey(void *ev);
extern void RokuInputEvent_release(void *ev);
extern void RokuBNI_disableUI(void);
extern void RokuBNI_enableUI(void);
static volatile sig_atomic_t stop_flag = 0;
static void on_sig(int s) { (void)s; stop_flag = 1; }

int main(int argc, char **argv)
{
    (void)argc; (void)argv;
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);
    RokuInputContext *ctx = NULL;
    int r = RokuInputContext_create(&ctx);
    if (r != 0 || !ctx) {
        printf("! create r=%d ctx=%p\n", r, (void *)ctx);
        return 1;
    }
    signal(SIGTERM, on_sig); signal(SIGINT, on_sig); signal(SIGHUP, on_sig);
    RokuBNI_disableUI();
    printf("! ready pid=%d uid=%d ui=disabled\n", (int)getpid(), (int)getuid());
    while (!stop_flag) {
        void *ev = NULL;
        int got;
        while ((got = RokuInputContext_getEvent(ctx, &ev)) > 0 && ev) {
            int type = RokuInputEvent_getType(ev);
            int key = RokuInputEvent_getKey(ev);
            if (type == 0 || type == 1) {
                printf("E %d %d\n", type == 1 ? 1 : 0, key);
            }
            RokuInputEvent_release(ev);
            ev = NULL;
        }
        usleep(4000);
    }
    RokuBNI_enableUI();
    return 0;
}
