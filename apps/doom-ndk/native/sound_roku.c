/*
 * sound_roku.c - modulo de som SFX do Doom para Roku NDK.
 *
 * O Doom (musl estatico) faz o mixdown dos canais de SFX (lumps DS* do
 * DOOM1.WAD: PCM 8-bit unsigned mono ~11025 Hz com header de 8 bytes:
 * u16 fmt=3, u16 rate, u32 len) para PCM S16_LE estereo 44100 Hz e envia
 * por pipe ao helper dinamico `doom_audio_helper`, que toca no ALSA
 * hw:0,1 com period_size=2048 / buffer_size=8192 (mesmos parametros do
 * `aplay -D hw:0,1 --period-size=2048 --buffer-size=8192`).
 *
 * Sem threads: o pump e' chamado no loop do engine (DG_GetTicksMs/
 * DG_SleepMs); escrita no pipe e' non-blocking e descarta chunks se o
 * helper/ALSA atrasar, nunca travando render/input.
 *
 * Musica (MUS/OPL) ainda nao e' sintetizada; DG_music_module e' stub.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <signal.h>
#include <time.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <math.h>

#include "doomtype.h"
#include "doomfeatures.h"
#include "i_sound.h"
#include "sounds.h"
#include "w_wad.h"
#include "z_zone.h"
#include "doomgeneric.h"

#define ROKU_OUT_RATE 44100
#define ROKU_OUT_CH 2
#define ROKU_MAX_CH 16
#define ROKU_MAX_CHUNK 1024

typedef struct {
    const uint8_t *data;
    uint32_t len;
    uint32_t rate;
} roku_sfx_t;

typedef struct {
    int active;
    roku_sfx_t *sfx;
    uint64_t pos;      /* 32.32 fixed point */
    uint64_t step;     /* 32.32 fixed point */
    int gain_l, gain_r;
} roku_chan_t;

static roku_chan_t s_chan[ROKU_MAX_CH];
static int s_audio_fd = -1;
static int s_audio_init = 0;
static int s_audio_started = 0;
static uint64_t s_audio_start_ms = 0;
static uint64_t s_audio_gen_frames = 0;

int use_libsamplerate = 0;
float libsamplerate_scale = 0.65f;

/* contadores exportados para /status */
unsigned long long roku_audio_bytes = 0;
unsigned long long roku_audio_frames = 0;
unsigned long long roku_audio_drops = 0;
unsigned long long roku_audio_started = 0;
int roku_audio_helper_pid = 0;
int roku_audio_active = 0;

static uint64_t mono_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000u + (uint64_t)ts.tv_nsec / 1000000u;
}

static void audio_log(const char *msg)
{
    fprintf(stdout, "%s\n", msg);
    fflush(stdout);
}

static void set_nonblock_fd(int fd)
{
    int fl = fcntl(fd, F_GETFL, 0);
    if (fl >= 0) fcntl(fd, F_SETFL, fl | O_NONBLOCK);
}

static void audio_spawn_helper(void)
{
    int pfd[2];
    if (pipe(pfd) != 0) {
        fprintf(stdout, "ROKU_AUDIO_PIPE_ERR %s\n", strerror(errno));
        fflush(stdout);
        return;
    }
    pid_t pid = fork();
    if (pid < 0) {
        fprintf(stdout, "ROKU_AUDIO_FORK_ERR %s\n", strerror(errno));
        fflush(stdout);
        close(pfd[0]); close(pfd[1]);
        return;
    }
    if (pid == 0) {
        close(pfd[1]);
        if (pfd[0] != 0) {
            dup2(pfd[0], 0);
            close(pfd[0]);
        }
        prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0);
        const char *paths[] = {
            "/pkg_/bin/doom_audio_helper",
            "/pkg/bin/doom_audio_helper",
            "/pkg:/bin/doom_audio_helper",
            NULL
        };
        for (int i = 0; paths[i]; i++) {
            execl(paths[i], "doom_audio_helper", (char *)NULL);
        }
        fprintf(stderr, "doom_roku: exec doom_audio_helper falhou: %s\n", strerror(errno));
        _exit(127);
    }
    close(pfd[0]);
    set_nonblock_fd(pfd[1]);
    s_audio_fd = pfd[1];
    roku_audio_helper_pid = (int)pid;
    roku_audio_active = 1;
    fprintf(stdout, "ROKU_AUDIO_HELPER pid=%d\n", (int)pid);
    fflush(stdout);
}

static int gain_left(int vol, int sep)
{
    int l = ((254 - sep) * vol) / 127;
    if (l < 0) l = 0; else if (l > 255) l = 255;
    return l;
}
static int gain_right(int vol, int sep)
{
    int r = (sep * vol) / 127;
    if (r < 0) r = 0; else if (r > 255) r = 255;
    return r;
}

static int roku_audio_init(boolean use_sfx_prefix)
{
    (void)use_sfx_prefix;
    memset(s_chan, 0, sizeof(s_chan));
    s_audio_started = 0;
    s_audio_gen_frames = 0;
    s_audio_init = 1;
    if (s_audio_fd < 0) audio_spawn_helper();
    return s_audio_fd >= 0;
}

static void roku_audio_shutdown(void)
{
    for (int i = 0; i < ROKU_MAX_CH; i++) s_chan[i].active = 0;
    if (s_audio_fd >= 0) {
        close(s_audio_fd);
        s_audio_fd = -1;
        audio_log("ROKU_AUDIO_HELPER_CLOSED");
    }
    if (roku_audio_helper_pid > 0) {
        kill(roku_audio_helper_pid, SIGTERM);
        int st;
        waitpid(roku_audio_helper_pid, &st, WNOHANG);
        roku_audio_helper_pid = 0;
    }
    roku_audio_active = 0;
    s_audio_init = 0;
}

static int roku_get_sfx_lump(sfxinfo_t *sfx)
{
    char name[16];
    if (sfx == NULL) return -1;
    if (sfx->link != NULL) sfx = sfx->link;
    snprintf(name, sizeof(name), "ds%s", sfx->name);
    return W_CheckNumForName(name);
}

static void roku_precache_sounds(sfxinfo_t *sounds, int num_sounds)
{
    (void)sounds; (void)num_sounds;
}

static int roku_start_sound(sfxinfo_t *sfxinfo, int channel, int vol, int sep)
{
    if (s_audio_fd < 0 || channel < 0 || channel >= ROKU_MAX_CH || sfxinfo == NULL)
        return -1;
    roku_chan_t *ch = &s_chan[channel];
    ch->active = 0;
    roku_sfx_t *s = (roku_sfx_t *)sfxinfo->driver_data;
    if (s == NULL) {
        int lump = sfxinfo->lumpnum;
        if (lump < 0) lump = roku_get_sfx_lump(sfxinfo);
        if (lump < 0) return -1;
        int lumplen = W_LumpLength((unsigned int)lump);
        if (lumplen < 8) return -1;
        const uint8_t *raw = (const uint8_t *)W_CacheLumpNum(lump, PU_STATIC);
        if (raw == NULL) return -1;
        uint16_t fmt = (uint16_t)(raw[0] | ((uint16_t)raw[1] << 8));
        uint16_t rate = (uint16_t)(raw[2] | ((uint16_t)raw[3] << 8));
        uint32_t slen = (uint32_t)(raw[4] | ((uint32_t)raw[5] << 8) |
                                   ((uint32_t)raw[6] << 16) | ((uint32_t)raw[7] << 24));
        if (slen == 0 || slen > (uint32_t)(lumplen - 8)) slen = (uint32_t)(lumplen - 8);
        if (slen == 0) return -1;
        if (rate == 0) rate = 11025;
        s = (roku_sfx_t *)calloc(1, sizeof(*s));
        if (!s) return -1;
        s->data = raw + 8;
        s->len = slen;
        s->rate = rate;
        sfxinfo->driver_data = s;
        fprintf(stdout, "ROKU_SFX_LOAD name=ds%s fmt=%u rate=%u len=%u\n",
                sfxinfo->name, (unsigned)fmt, (unsigned)rate, (unsigned)slen);
        fflush(stdout);
    }
    ch->active = 1;
    ch->sfx = s;
    ch->pos = 0;
    ch->step = ((uint64_t)s->rate << 32) / (uint64_t)ROKU_OUT_RATE;
    ch->gain_l = gain_left(vol, sep);
    ch->gain_r = gain_right(vol, sep);
    roku_audio_started++;
    return channel;
}

static void roku_stop_sound(int handle)
{
    if (handle < 0 || handle >= ROKU_MAX_CH) return;
    s_chan[handle].active = 0;
}

static boolean roku_sound_is_playing(int handle)
{
    if (handle < 0 || handle >= ROKU_MAX_CH) return false;
    roku_chan_t *ch = &s_chan[handle];
    if (!ch->active || !ch->sfx) return false;
    if (ch->pos >= ((uint64_t)ch->sfx->len << 32)) {
        ch->active = 0;
        return false;
    }
    return true;
}

static void roku_update_sound_params(int handle, int vol, int sep)
{
    if (handle < 0 || handle >= ROKU_MAX_CH) return;
    s_chan[handle].gain_l = gain_left(vol, sep);
    s_chan[handle].gain_r = gain_right(vol, sep);
}


extern void opl_roku_render(int32_t *accL, int32_t *accR, int n);

static void roku_audio_update(void)
{
    /* o mixer marca canais terminados no pump */
}

 void roku_audio_pump(void)
{
    if (s_audio_fd < 0) return;
    uint64_t now = mono_ms();
    if (!s_audio_started) {
        s_audio_started = 1;
        s_audio_start_ms = now;
        s_audio_gen_frames = 0;
        return;
    }
    if (now < s_audio_start_ms) now = s_audio_start_ms;
    uint64_t target = (now - s_audio_start_ms) * (uint64_t)ROKU_OUT_RATE / 1000u;
    if (target <= s_audio_gen_frames) return;
    uint64_t due = target - s_audio_gen_frames;
    /* nao acumular latencia: se muito atrasado, descarta o excesso */
    if (due > 4096) {
        uint64_t skip = due - 2048;
        s_audio_gen_frames += skip;
        roku_audio_drops += skip;
        due = 2048;
    }
    if (due > ROKU_MAX_CHUNK) due = ROKU_MAX_CHUNK;
    int n = (int)due;
    static int32_t accL[ROKU_MAX_CHUNK];
    static int32_t accR[ROKU_MAX_CHUNK];
    static int16_t out[ROKU_MAX_CHUNK * 2];
    memset(accL, 0, (size_t)n * sizeof(int32_t));
    memset(accR, 0, (size_t)n * sizeof(int32_t));
    for (int c = 0; c < ROKU_MAX_CH; c++) {
        roku_chan_t *ch = &s_chan[c];
        if (!ch->active || !ch->sfx) continue;
        const uint8_t *data = ch->sfx->data;
        uint32_t len = ch->sfx->len;
        uint64_t pos = ch->pos;
        uint64_t step = ch->step;
        uint64_t end = (uint64_t)len << 32;
        int gl = ch->gain_l, gr = ch->gain_r;
        for (int i = 0; i < n; i++) {
            if (pos >= end) { ch->active = 0; break; }
            int32_t smp = ((int32_t)data[(uint32_t)(pos >> 32)] - 128) << 8;
            accL[i] += smp * gl;
            accR[i] += smp * gr;
            pos += step;
        }
        ch->pos = pos;
        if (pos >= end) ch->active = 0;
    }
    opl_roku_render(accL, accR, n);
    for (int i = 0; i < n; i++) {
        int32_t l = accL[i] >> 7;
        int32_t r = accR[i] >> 7;
        if (l > 32767) l = 32767; else if (l < -32768) l = -32768;
        if (r > 32767) r = 32767; else if (r < -32768) r = -32768;
        out[i * 2 + 0] = (int16_t)l;
        out[i * 2 + 1] = (int16_t)r;
    }
    size_t bytes = (size_t)n * sizeof(int16_t) * ROKU_OUT_CH;
    ssize_t w = write(s_audio_fd, out, bytes);
    if (w == (ssize_t)bytes) {
        s_audio_gen_frames += (uint64_t)n;
        roku_audio_bytes += (unsigned long long)bytes;
        roku_audio_frames += (unsigned long long)n;
    } else if (w < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
        s_audio_gen_frames += (uint64_t)n;
        roku_audio_drops += (uint64_t)n;
    } else if (w < 0 && errno == EINTR) {
        /* tenta de novo no proximo pump sem avancar o relogio */
    } else {
        static int logged = 0;
        if (!logged) {
            logged = 1;
            fprintf(stdout, "ROKU_AUDIO_DISABLED write=%ld errno=%d\n", (long)w, errno);
            fflush(stdout);
        }
        close(s_audio_fd);
        s_audio_fd = -1;
        roku_audio_active = 0;
        s_audio_gen_frames += (uint64_t)n;
        roku_audio_drops += (uint64_t)n;
    }
}

static snddevice_t roku_sfx_devices[] = {
    SNDDEVICE_SB,
    SNDDEVICE_PAS,
    SNDDEVICE_GUS,
    SNDDEVICE_WAVEBLASTER,
    SNDDEVICE_SOUNDCANVAS,
    SNDDEVICE_AWE32
};

sound_module_t DG_sound_module = {
    roku_sfx_devices,
    (int)(sizeof(roku_sfx_devices) / sizeof(roku_sfx_devices[0])),
    roku_audio_init,
    roku_audio_shutdown,
    roku_get_sfx_lump,
    roku_audio_update,
    roku_update_sound_params,
    roku_start_sound,
    roku_stop_sound,
    roku_sound_is_playing,
    roku_precache_sounds
};
