/*
 * doom_audio_helper.c - reproduz PCM S16_LE estereo 44.1 kHz no ALSA hw:0,1
 * com period_size=2048 / buffer_size=8192 (mesmos parametros do aplay que o
 * dono confirmou funcionar: aplay -D hw:0,1 --period-size=2048 --buffer-size=8192).
 *
 * Le PCM cru do stdin e escreve no PCM; no EOF/sinal fecha o device e sai.
 * Uso de teste: doom_audio_helper --tone <ms>  (gated 440 Hz)
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <errno.h>
#include <math.h>
#include <time.h>

typedef struct snd_pcm snd_pcm_t;
typedef struct snd_pcm_hw_params snd_pcm_hw_params_t;
typedef unsigned long snd_pcm_uframes_t;
typedef long snd_pcm_sframes_t;

#define SND_PCM_STREAM_PLAYBACK 0
#define SND_PCM_ACCESS_RW_INTERLEAVED 3
#define SND_PCM_FORMAT_S16_LE 2

extern int snd_pcm_open(snd_pcm_t **pcm, const char *name, int stream, int mode);
extern int snd_pcm_close(snd_pcm_t *pcm);
extern int snd_pcm_hw_params_malloc(snd_pcm_hw_params_t **ptr);
extern void snd_pcm_hw_params_free(snd_pcm_hw_params_t *obj);
extern int snd_pcm_hw_params_any(snd_pcm_t *pcm, snd_pcm_hw_params_t *params);
extern int snd_pcm_hw_params_set_access(snd_pcm_t *pcm, snd_pcm_hw_params_t *params, int access);
extern int snd_pcm_hw_params_set_format(snd_pcm_t *pcm, snd_pcm_hw_params_t *params, int fmt);
extern int snd_pcm_hw_params_set_channels(snd_pcm_t *pcm, snd_pcm_hw_params_t *params, unsigned int val);
extern int snd_pcm_hw_params_set_rate_near(snd_pcm_t *pcm, snd_pcm_hw_params_t *params, unsigned int *val, int *dir);
extern int snd_pcm_hw_params_set_period_size_near(snd_pcm_t *pcm, snd_pcm_hw_params_t *params, snd_pcm_uframes_t *val, int *dir);
extern int snd_pcm_hw_params_set_buffer_size_near(snd_pcm_t *pcm, snd_pcm_hw_params_t *params, snd_pcm_uframes_t *val);
extern int snd_pcm_hw_params(snd_pcm_t *pcm, snd_pcm_hw_params_t *params);
extern int snd_pcm_hw_params_get_period_size(const snd_pcm_hw_params_t *params, snd_pcm_uframes_t *frames, int *dir);
extern int snd_pcm_hw_params_get_buffer_size(const snd_pcm_hw_params_t *params, snd_pcm_uframes_t *val);
extern int snd_pcm_prepare(snd_pcm_t *pcm);
extern snd_pcm_sframes_t snd_pcm_writei(snd_pcm_t *pcm, const void *buffer, snd_pcm_uframes_t size);
extern int snd_pcm_recover(snd_pcm_t *pcm, int err, int silent);
extern int snd_pcm_drop(snd_pcm_t *pcm);
extern const char *snd_strerror(int errnum);

static volatile sig_atomic_t stop_flag = 0;
static void on_sig(int s) { (void)s; stop_flag = 1; }

static int xwrite(snd_pcm_t *pcm, const uint8_t *buf, size_t frames, unsigned long long *written)
{
    size_t off = 0;
    while (off < frames && !stop_flag) {
        snd_pcm_sframes_t n = snd_pcm_writei(pcm, buf + off * 4, frames - off);
        if (n < 0) {
            int r = snd_pcm_recover(pcm, (int)n, 1);
            if (r < 0) {
                fprintf(stderr, "DOOM_AUDIO_WRITE_ERR %ld (%s) recover=%d\n",
                        (long)n, snd_strerror((int)n), r);
                return -1;
            }
            continue;
        }
        if (n == 0) continue;
        off += (size_t)n;
        *written += (unsigned long long)n;
    }
    return 0;
}

static unsigned long long last_report = 0;
static void maybe_report(unsigned long long written, unsigned int rate)
{
    if (written - last_report >= (unsigned long long)rate * 2) {
        last_report = written;
        fprintf(stderr, "DOOM_AUDIO_PROGRESS frames_written=%llu\n", written);
    }
}

int main(int argc, char **argv)
{
    signal(SIGPIPE, SIG_IGN);
    signal(SIGTERM, on_sig);
    signal(SIGINT, on_sig);
    signal(SIGHUP, on_sig);
    setvbuf(stderr, NULL, _IOLBF, 0);
    long tone_ms = 0;
    if (argc >= 3 && strcmp(argv[1], "--tone") == 0) tone_ms = atol(argv[2]);

    snd_pcm_t *pcm = NULL;
    int r = snd_pcm_open(&pcm, "hw:0,1", SND_PCM_STREAM_PLAYBACK, 0);
    if (r < 0) {
        fprintf(stderr, "DOOM_AUDIO_OPEN_ERR hw:0,1 %d (%s)\n", r, snd_strerror(r));
        return 1;
    }
    snd_pcm_hw_params_t *params = NULL;
    snd_pcm_hw_params_malloc(&params);
    snd_pcm_hw_params_any(pcm, params);
    snd_pcm_hw_params_set_access(pcm, params, SND_PCM_ACCESS_RW_INTERLEAVED);
    snd_pcm_hw_params_set_format(pcm, params, SND_PCM_FORMAT_S16_LE);
    unsigned int rate = 44100; int dir = 0;
    snd_pcm_hw_params_set_rate_near(pcm, params, &rate, &dir);
    snd_pcm_hw_params_set_channels(pcm, params, 2);
    snd_pcm_uframes_t period = 2048, buffer = 8192;
    snd_pcm_hw_params_set_period_size_near(pcm, params, &period, &dir);
    snd_pcm_hw_params_set_buffer_size_near(pcm, params, &buffer);
    r = snd_pcm_hw_params(pcm, params);
    if (r < 0) {
        fprintf(stderr, "DOOM_AUDIO_PARAMS_ERR %d (%s)\n", r, snd_strerror(r));
        return 1;
    }
    snd_pcm_uframes_t got_period = 0, got_buffer = 0; int dir2 = 0;
    snd_pcm_hw_params_get_period_size(params, &got_period, &dir2);
    snd_pcm_hw_params_get_buffer_size(params, &got_buffer);
    snd_pcm_hw_params_free(params);
    r = snd_pcm_prepare(pcm);
    if (r < 0) { fprintf(stderr, "DOOM_AUDIO_PREPARE_ERR %d\n", r); return 1; }
    fprintf(stderr, "DOOM_AUDIO_HELPER_READY dev=hw:0,1 rate=%u ch=2 fmt=S16_LE period=%lu buffer=%lu\n",
            rate, (unsigned long)got_period, (unsigned long)got_buffer);

    unsigned long long written = 0;
    if (tone_ms > 0) {
        size_t total = (size_t)((long long)rate * tone_ms / 1000);
        uint8_t *buf = (uint8_t *)malloc(2048 * 4);
        size_t gen = 0;
        double phase = 0.0, inc = 2.0 * 3.14159265358979323846 * 440.0 / (double)rate;
        while (gen < total && !stop_flag) {
            size_t n = total - gen; if (n > 2048) n = 2048;
            int16_t *p = (int16_t *)buf;
            for (size_t i = 0; i < n; i++) {
                int16_t v = (int16_t)(sin(phase) * 12000.0);
                *p++ = v; *p++ = v;
                phase += inc; if (phase > 6.283185307179586) phase -= 6.283185307179586;
            }
            if (xwrite(pcm, buf, n, &written) < 0) break;
            maybe_report(written, rate);
            gen += n;
        }
        free(buf);
    } else {
        uint8_t inbuf[8192];
        for (;;) {
            ssize_t n = read(0, inbuf, sizeof(inbuf));
            if (n <= 0) {
                if (n < 0 && errno == EINTR && !stop_flag) continue;
                break;
            }
            if (n & 3) {
                /* manter alinhamento de frame (4 bytes): le o resto */
                size_t have = (size_t)n;
                while ((have & 3) && have < sizeof(inbuf)) {
                    ssize_t k = read(0, inbuf + have, sizeof(inbuf) - have);
                    if (k <= 0) break;
                    have += (size_t)k;
                }
                n = (ssize_t)have;
                if (n <= 0) break;
            }
            size_t frames = (size_t)n / 4;
            if (xwrite(pcm, inbuf, frames, &written) < 0) break;
            maybe_report(written, rate);
        }
    }
    fprintf(stderr, "DOOM_AUDIO_HELPER_EXIT frames_written=%llu\n", written);
    snd_pcm_drop(pcm);
    snd_pcm_close(pcm);
    return 0;
}
