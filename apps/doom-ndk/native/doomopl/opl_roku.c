/*
 * opl_roku.c - backend single-thread do OPL (Nuked OPL3 emulator) para o
 * Doom NDK, alimentado pelo roku_audio_pump (sound_roku.c).
 * Baseado na API do Chocolate Doom (opl.h/opl_queue/OPL3).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "opl.h"
#include "opl3.h"
#include "opl_queue.h"
#include <stdio.h>

FILE *M_fopen(const char *path, const char *mode) { return fopen(path, mode); }
void *I_Realloc(void *ptr, size_t size) { return realloc(ptr, size); }

static opl3_chip s_chip;
static int s_chip_ready = 0;
static int s_paused = 0;
static uint64_t s_now = 0;       /* us */
static uint64_t s_pause_off = 0; /* us */
static opl_callback_queue_t *s_q = NULL;
static unsigned int s_rate = 44100;
unsigned int opl_sample_rate = 44100;
unsigned long long roku_music_frames = 0;
unsigned long long roku_music_notes = 0;
int roku_opl_ready = 0;
unsigned int roku_music_peak = 0;

static void write_reg(unsigned int reg, unsigned int value)
{
    if (reg == OPL_REG_NEW) {
        OPL3_WriteRegBuffered(&s_chip, (uint16_t)reg, (uint8_t)value);
        return;
    }
    if (reg == OPL_REG_TIMER1 || reg == OPL_REG_TIMER2 ||
        reg == OPL_REG_TIMER_CTRL)
        return;
    OPL3_WriteRegBuffered(&s_chip, (uint16_t)reg, (uint8_t)value);
}

opl_init_result_t OPL_Init(unsigned int port_base)
{
    (void)port_base;
    if (!s_q) s_q = OPL_Queue_Create();
    if (!s_q) return OPL_INIT_NONE;
    OPL_Queue_Clear(s_q);
    OPL3_Reset(&s_chip, s_rate);
    s_chip_ready = 1;
    roku_opl_ready = 1;
    s_paused = 0;
    s_now = 0;
    s_pause_off = 0;
    fprintf(stdout, "ROKU_OPL_INIT emu=nuked rate=%u\n", s_rate);
    fflush(stdout);
    return OPL_INIT_OPL2;
}

void OPL_Shutdown(void)
{
    s_chip_ready = 0;
    if (s_q) { OPL_Queue_Clear(s_q); }
}

void OPL_SetSampleRate(unsigned int rate)
{
    (void)rate;
    s_rate = 44100; /* o pump gera 44.1 kHz */
    opl_sample_rate = s_rate;
}

void OPL_WritePort(opl_port_t port, unsigned int value)
{
    (void)port; (void)value;
}
unsigned int OPL_ReadPort(opl_port_t port) { (void)port; return 0; }
unsigned int OPL_ReadStatus(void) { return 0; }
opl_init_result_t OPL_Detect(void) { return OPL_INIT_OPL2; }

void OPL_WriteRegister(int reg, int value)
{
    if (!s_chip_ready) return;
    write_reg((unsigned int)reg, (unsigned int)value);
}

void OPL_InitRegisters(int opl3)
{
    int r;
    for (r = OPL_REGS_LEVEL; r <= OPL_REGS_LEVEL + OPL_NUM_OPERATORS; ++r)
        OPL_WriteRegister(r, 0x3f);
    for (r = OPL_REGS_ATTACK; r <= OPL_REGS_WAVEFORM + OPL_NUM_OPERATORS; ++r)
        OPL_WriteRegister(r, 0x00);
    for (r = 1; r < OPL_REGS_LEVEL; ++r)
        OPL_WriteRegister(r, 0x00);
    OPL_WriteRegister(OPL_REG_TIMER_CTRL, 0x60);
    OPL_WriteRegister(OPL_REG_TIMER_CTRL, 0x80);
    OPL_WriteRegister(OPL_REG_WAVEFORM_ENABLE, 0x20);
    if (opl3) OPL_WriteRegister(OPL_REG_NEW, 0x01);
    OPL_WriteRegister(OPL_REG_FM_MODE, 0x40);
    if (opl3) OPL_WriteRegister(OPL_REG_NEW, 0x01);
}

void OPL_SetCallback(uint64_t us, opl_callback_t callback, void *data)
{
    if (!s_q || !callback) return;
    OPL_Queue_Push(s_q, callback, data, s_now - s_pause_off + us);
}
void OPL_ClearCallbacks(void)
{
    if (s_q) OPL_Queue_Clear(s_q);
}
void OPL_Lock(void) {}
void OPL_Unlock(void) {}
void OPL_SetPaused(int paused) { s_paused = paused ? 1 : 0; }
void OPL_AdjustCallbacks(float factor)
{
    if (s_q) OPL_Queue_AdjustCallbacks(s_q, s_now, factor);
}
void OPL_Delay(uint64_t us)
{
    /* single-thread: apenas avanca o relogio logico */
    s_now += us;
}

static void advance_time(unsigned int nsamples)
{
    uint64_t us = ((uint64_t)nsamples * OPL_SECOND) / (uint64_t)s_rate;
    s_now += us;
    if (s_paused) {
        s_pause_off += us;
        return;
    }
    opl_callback_t cb;
    void *data;
    int guard = 0;
    while (s_q && !OPL_Queue_IsEmpty(s_q) &&
           s_now >= OPL_Queue_Peek(s_q) + s_pause_off && guard++ < 512) {
        if (!OPL_Queue_Pop(s_q, &cb, &data)) break;
        if (cb) cb(data);
    }
}

void opl_roku_render(int32_t *accL, int32_t *accR, int n)
{
    if (!s_chip_ready || n <= 0) return;
    int16_t tmp[1024 * 2];
    int done = 0;
    while (done < n) {
        int chunk = n - done;
        if (chunk > 1024) chunk = 1024;
        if (!s_paused && s_q && !OPL_Queue_IsEmpty(s_q)) {
            uint64_t next = OPL_Queue_Peek(s_q) + s_pause_off;
            if (next <= s_now) {
                advance_time(0);
                if (!s_q || OPL_Queue_IsEmpty(s_q)) continue;
                next = OPL_Queue_Peek(s_q) + s_pause_off;
            }
            if (next > s_now) {
                uint64_t until = next - s_now;
                uint64_t samples = (until * (uint64_t)s_rate + OPL_SECOND - 1) / OPL_SECOND;
                if (samples < 1) samples = 1;
                if (samples < (uint64_t)chunk) chunk = (int)samples;
            }
        }
        if (chunk > 1024) chunk = 1024;
        OPL3_GenerateStream(&s_chip, tmp, (uint32_t)chunk);
        for (int i = 0; i < chunk * 2; i++) {
            int v = tmp[i] < 0 ? -(int)tmp[i] : (int)tmp[i];
            if ((unsigned int)v > roku_music_peak) roku_music_peak = (unsigned int)v;
        }
        if (!s_paused) {
            for (int i = 0; i < chunk; i++) {
                accL[done + i] += ((int32_t)tmp[i * 2 + 0]) << 7;
                accR[done + i] += ((int32_t)tmp[i * 2 + 1]) << 7;
            }
        }
        advance_time((unsigned int)chunk);
        done += chunk;
    }
    roku_music_frames += (unsigned long long)n;
}
