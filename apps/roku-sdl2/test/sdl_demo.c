/*
 * sdl_demo.c - demo/teste da fundacao SDL2 Roku (offscreen GLES -> fb1 ->
 * DirectFB helper), audio ALSA e controle remoto pelo celular via Wi-Fi.
 *
 * Uso:
 *   sdl_demo [--size 640x480] [--max-fps 60] [--gl 2|3]
 *            [--tone-only --tone-ms 800]
 *
 * Desenha um quadrado arco-iris girando, um quadrado que segue o mouse/toque
 * (celular /slice) e teclas (WASD/estique do /pad), HUD com FPS e estado de
 * input. Toca um beep curto (sine 880 Hz via SDL_QueueAudio) em cliques/espaco.
 * ESC (ou botao BACK do celular) encerra.
 */
#include <SDL.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdarg.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <signal.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <time.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <sys/socket.h>

#include "font8x8.h"

/* ------------------------------------------------------------------ */
/* Logging                                                             */
/* ------------------------------------------------------------------ */

static double mono_sec(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static void demo_log(const char *fmt, ...)
{
    char line[1024];
    va_list ap;
    int n;
    const char *dir = getenv("ROKU_SDL_LOG_DIR");
    char path[512];
    int fd;
    if (!dir || !dir[0]) dir = "/tmp/miragem";
    va_start(ap, fmt);
    n = vsnprintf(line, sizeof(line), fmt, ap);
    va_end(ap);
    if (n < 0) return;
    if (n > (int)sizeof(line) - 1) n = (int)sizeof(line) - 1;
    fprintf(stderr, "[sdl-demo] %s", line);
    fflush(stderr);
    mkdir(dir, 0777);
    snprintf(path, sizeof(path), "%s/sdl_demo.log", dir);
    fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0666);
    if (fd < 0) {
        snprintf(path, sizeof(path), "/tmp/sdl_demo.log");
        fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0666);
    }
    if (fd >= 0) {
        ssize_t ignored = write(fd, line, (size_t)n);
        (void)ignored;
        close(fd);
    }
}

/* ------------------------------------------------------------------ */
/* GLES2 dynamic API                                                   */
/* ------------------------------------------------------------------ */

#define GL_COLOR_BUFFER_BIT 0x4000
#define GL_TRIANGLES 0x0004
#define GL_ARRAY_BUFFER 0x8892
#define GL_DYNAMIC_DRAW 0x88E8
#define GL_FLOAT 0x1406
#define GL_FALSE 0
#define GL_VERTEX_SHADER 0x8B31
#define GL_FRAGMENT_SHADER 0x8B30
#define GL_COMPILE_STATUS 0x8B81
#define GL_LINK_STATUS 0x8B82
#define GL_INFO_LOG_LENGTH 0x8B84
#define GL_TEXTURE_2D 0x0DE1
#define GL_TEXTURE0 0x84C0
#define GL_RGBA 0x1908
#define GL_UNSIGNED_BYTE 0x1401
#define GL_TEXTURE_MIN_FILTER 0x2801
#define GL_TEXTURE_MAG_FILTER 0x2800
#define GL_NEAREST 0x2600
#define GL_TEXTURE_WRAP_S 0x2802
#define GL_TEXTURE_WRAP_T 0x2803
#define GL_CLAMP_TO_EDGE 0x812F
#define GL_BLEND 0x0BE2
#define GL_SRC_ALPHA 0x0302
#define GL_ONE_MINUS_SRC_ALPHA 0x0303
#define GL_GL_RENDERER 0x1F01

typedef void (*PFN_glViewport)(int, int, int, int);
typedef void (*PFN_glClearColor)(float, float, float, float);
typedef void (*PFN_glClear)(unsigned int);
typedef void (*PFN_glEnable)(unsigned int);
typedef void (*PFN_glBlendFunc)(unsigned int, unsigned int);
typedef unsigned int (*PFN_glCreateShader)(unsigned int);
typedef void (*PFN_glShaderSource)(unsigned int, int, const char *const *, const int *);
typedef void (*PFN_glCompileShader)(unsigned int);
typedef void (*PFN_glGetShaderiv)(unsigned int, unsigned int, int *);
typedef void (*PFN_glGetShaderInfoLog)(unsigned int, int, int *, char *);
typedef unsigned int (*PFN_glCreateProgram)(void);
typedef void (*PFN_glAttachShader)(unsigned int, unsigned int);
typedef void (*PFN_glLinkProgram)(unsigned int);
typedef void (*PFN_glGetProgramiv)(unsigned int, unsigned int, int *);
typedef void (*PFN_glGetProgramInfoLog)(unsigned int, int, int *, char *);
typedef void (*PFN_glUseProgram)(unsigned int);
typedef int (*PFN_glGetAttribLocation)(unsigned int, const char *);
typedef int (*PFN_glGetUniformLocation)(unsigned int, const char *);
typedef void (*PFN_glVertexAttribPointer)(unsigned int, int, unsigned int, unsigned char, int, const void *);
typedef void (*PFN_glEnableVertexAttribArray)(unsigned int);
typedef void (*PFN_glDisableVertexAttribArray)(unsigned int);
typedef void (*PFN_glDrawArrays)(unsigned int, int, int);
typedef void (*PFN_glGenBuffers)(int, unsigned int *);
typedef void (*PFN_glBindBuffer)(unsigned int, unsigned int);
typedef void (*PFN_glBufferData)(unsigned int, long, const void *, unsigned int);
typedef void (*PFN_glGenTextures)(int, unsigned int *);
typedef void (*PFN_glBindTexture)(unsigned int, unsigned int);
typedef void (*PFN_glTexParameteri)(unsigned int, unsigned int, int);
typedef void (*PFN_glTexImage2D)(unsigned int, int, int, int, int, int, unsigned int, unsigned int, const void *);
typedef void (*PFN_glActiveTexture)(unsigned int);
typedef void (*PFN_glUniform1i)(int, int);
typedef void (*PFN_glUniform2f)(int, float, float);
typedef void (*PFN_glUniform4f)(int, float, float, float, float);
typedef const unsigned char *(*PFN_glGetString)(unsigned int);
typedef void (*PFN_glDeleteShader)(unsigned int);
typedef void (*PFN_glDeleteProgram)(unsigned int);

static PFN_glViewport glViewport;
static PFN_glClearColor glClearColor;
static PFN_glClear glClear;
static PFN_glEnable glEnable;
static PFN_glBlendFunc glBlendFunc;
static PFN_glCreateShader glCreateShader;
static PFN_glShaderSource glShaderSource;
static PFN_glCompileShader glCompileShader;
static PFN_glGetShaderiv glGetShaderiv;
static PFN_glGetShaderInfoLog glGetShaderInfoLog;
static PFN_glCreateProgram glCreateProgram;
static PFN_glAttachShader glAttachShader;
static PFN_glLinkProgram glLinkProgram;
static PFN_glGetProgramiv glGetProgramiv;
static PFN_glGetProgramInfoLog glGetProgramInfoLog;
static PFN_glUseProgram glUseProgram;
static PFN_glGetAttribLocation glGetAttribLocation;
static PFN_glGetUniformLocation glGetUniformLocation;
static PFN_glVertexAttribPointer glVertexAttribPointer;
static PFN_glEnableVertexAttribArray glEnableVertexAttribArray;
static PFN_glDisableVertexAttribArray glDisableVertexAttribArray;
static PFN_glDrawArrays glDrawArrays;
static PFN_glGenBuffers glGenBuffers;
static PFN_glBindBuffer glBindBuffer;
static PFN_glBufferData glBufferData;
static PFN_glGenTextures glGenTextures;
static PFN_glBindTexture glBindTexture;
static PFN_glTexParameteri glTexParameteri;
static PFN_glTexImage2D glTexImage2D;
static PFN_glActiveTexture glActiveTexture;
static PFN_glUniform1i glUniform1i;
static PFN_glUniform2f glUniform2f;
static PFN_glUniform4f glUniform4f;
static PFN_glGetString glGetString;
static PFN_glDeleteShader glDeleteShader;
static PFN_glDeleteProgram glDeleteProgram;

static int load_gl(void)
{
    int missing = 0;
#define LOAD_FN(name, type) do { name = (type)SDL_GL_GetProcAddress(#name); if (!name) { demo_log("GL_MISSING %s\n", #name); missing++; } } while (0)
    LOAD_FN(glViewport, PFN_glViewport);
    LOAD_FN(glClearColor, PFN_glClearColor);
    LOAD_FN(glClear, PFN_glClear);
    LOAD_FN(glEnable, PFN_glEnable);
    LOAD_FN(glBlendFunc, PFN_glBlendFunc);
    LOAD_FN(glCreateShader, PFN_glCreateShader);
    LOAD_FN(glShaderSource, PFN_glShaderSource);
    LOAD_FN(glCompileShader, PFN_glCompileShader);
    LOAD_FN(glGetShaderiv, PFN_glGetShaderiv);
    LOAD_FN(glGetShaderInfoLog, PFN_glGetShaderInfoLog);
    LOAD_FN(glCreateProgram, PFN_glCreateProgram);
    LOAD_FN(glAttachShader, PFN_glAttachShader);
    LOAD_FN(glLinkProgram, PFN_glLinkProgram);
    LOAD_FN(glGetProgramiv, PFN_glGetProgramiv);
    LOAD_FN(glGetProgramInfoLog, PFN_glGetProgramInfoLog);
    LOAD_FN(glUseProgram, PFN_glUseProgram);
    LOAD_FN(glGetAttribLocation, PFN_glGetAttribLocation);
    LOAD_FN(glGetUniformLocation, PFN_glGetUniformLocation);
    LOAD_FN(glVertexAttribPointer, PFN_glVertexAttribPointer);
    LOAD_FN(glEnableVertexAttribArray, PFN_glEnableVertexAttribArray);
    LOAD_FN(glDisableVertexAttribArray, PFN_glDisableVertexAttribArray);
    LOAD_FN(glDrawArrays, PFN_glDrawArrays);
    LOAD_FN(glGenBuffers, PFN_glGenBuffers);
    LOAD_FN(glBindBuffer, PFN_glBindBuffer);
    LOAD_FN(glBufferData, PFN_glBufferData);
    LOAD_FN(glGenTextures, PFN_glGenTextures);
    LOAD_FN(glBindTexture, PFN_glBindTexture);
    LOAD_FN(glTexParameteri, PFN_glTexParameteri);
    LOAD_FN(glTexImage2D, PFN_glTexImage2D);
    LOAD_FN(glActiveTexture, PFN_glActiveTexture);
    LOAD_FN(glUniform1i, PFN_glUniform1i);
    LOAD_FN(glUniform2f, PFN_glUniform2f);
    LOAD_FN(glUniform4f, PFN_glUniform4f);
    LOAD_FN(glGetString, PFN_glGetString);
    LOAD_FN(glDeleteShader, PFN_glDeleteShader);
    LOAD_FN(glDeleteProgram, PFN_glDeleteProgram);
#undef LOAD_FN
    return missing == 0;
}

static unsigned int compile_shader(unsigned int type, const char *src)
{
    unsigned int sh = glCreateShader(type);
    int ok = 0, len = 0;
    char log[512];
    glShaderSource(sh, 1, &src, NULL);
    glCompileShader(sh);
    glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        glGetShaderInfoLog(sh, sizeof(log), &len, log);
        demo_log("SHADER_COMPILE_ERR type=0x%x %s\n", type, log);
        glDeleteShader(sh);
        return 0;
    }
    return sh;
}

static unsigned int make_program(const char *vs_src, const char *fs_src)
{
    unsigned int vs = compile_shader(GL_VERTEX_SHADER, vs_src);
    unsigned int fs = compile_shader(GL_FRAGMENT_SHADER, fs_src);
    unsigned int prog;
    int ok = 0, len = 0;
    char log[512];
    if (!vs || !fs) return 0;
    prog = glCreateProgram();
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    glLinkProgram(prog);
    glGetProgramiv(prog, GL_LINK_STATUS, &ok);
    if (!ok) {
        glGetProgramInfoLog(prog, sizeof(log), &len, log);
        demo_log("PROGRAM_LINK_ERR %s\n", log);
        glDeleteProgram(prog);
        prog = 0;
    }
    glDeleteShader(vs);
    glDeleteShader(fs);
    return prog;
}

/* ------------------------------------------------------------------ */
/* Geometry / text renderer                                            */
/* ------------------------------------------------------------------ */

typedef struct { float x, y, r, g, b, a; } CVert;
typedef struct { float x, y, u, v; } TVert;

static const char *VS_COLOR =
    "attribute vec2 a_pos; attribute vec4 a_col; uniform vec2 u_res; varying vec4 v_col;\n"
    "void main(){ vec2 c = (a_pos / u_res) * 2.0 - 1.0; c.y = -c.y; gl_Position = vec4(c, 0.0, 1.0); v_col = a_col; }\n";
static const char *FS_COLOR =
    "precision mediump float; varying vec4 v_col; void main(){ gl_FragColor = v_col; }\n";
static const char *VS_TEX =
    "attribute vec2 a_pos; attribute vec2 a_uv; uniform vec2 u_res; varying vec2 v_uv;\n"
    "void main(){ vec2 c = (a_pos / u_res) * 2.0 - 1.0; c.y = -c.y; gl_Position = vec4(c, 0.0, 1.0); v_uv = a_uv; }\n";
static const char *FS_TEX =
    "precision mediump float; varying vec2 v_uv; uniform sampler2D u_tex; uniform vec4 u_col;\n"
    "void main(){ vec4 s = texture2D(u_tex, v_uv); gl_FragColor = vec4(u_col.rgb, u_col.a * s.a); }\n";

typedef struct
{
    unsigned int prog_color, prog_tex;
    int c_pos, c_col, c_res;
    int t_pos, t_uv, t_res, t_tex, t_col;
    unsigned int vbo_color, vbo_tex, font_tex;
    int w, h;
    int font_scale;
} Renderer;

static int renderer_init(Renderer *r, int w, int h)
{
    unsigned char *pixels;
    int c, gy, gx;
    memset(r, 0, sizeof(*r));
    r->w = w; r->h = h;
    r->font_scale = w >= 1000 ? 2 : 1;
    r->prog_color = make_program(VS_COLOR, FS_COLOR);
    r->prog_tex = make_program(VS_TEX, FS_TEX);
    if (!r->prog_color || !r->prog_tex) return 0;
    r->c_pos = glGetAttribLocation(r->prog_color, "a_pos");
    r->c_col = glGetAttribLocation(r->prog_color, "a_col");
    r->c_res = glGetUniformLocation(r->prog_color, "u_res");
    r->t_pos = glGetAttribLocation(r->prog_tex, "a_pos");
    r->t_uv = glGetAttribLocation(r->prog_tex, "a_uv");
    r->t_res = glGetUniformLocation(r->prog_tex, "u_res");
    r->t_tex = glGetUniformLocation(r->prog_tex, "u_tex");
    r->t_col = glGetUniformLocation(r->prog_tex, "u_col");
    glGenBuffers(1, &r->vbo_color);
    glGenBuffers(1, &r->vbo_tex);

    /* atlas 512x32: 64 chars per row, 4 rows of 8x8 glyphs */
    pixels = (unsigned char *)calloc(512 * 32, 4);
    if (!pixels) return 0;
    for (c = 0; c < 256; c++) {
        int col = c & 63, row = c >> 6;
        for (gy = 0; gy < 8; gy++) {
            unsigned char bits = demo_font8x8[c * 8 + gy];
            for (gx = 0; gx < 8; gx++) {
                if (bits & (1u << gx)) {
                    size_t off = ((size_t)(row * 8 + gy) * 512u + (size_t)(col * 8 + gx)) * 4u;
                    pixels[off + 0] = 255; pixels[off + 1] = 255;
                    pixels[off + 2] = 255; pixels[off + 3] = 255;
                }
            }
        }
    }
    glGenTextures(1, &r->font_tex);
    glBindTexture(GL_TEXTURE_2D, r->font_tex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, 512, 32, 0, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
    free(pixels);
    return 1;
}

static void add_tri(CVert *v, int *n, float x0, float y0, float x1, float y1, float x2, float y2, float r, float g, float b, float a)
{
    CVert *p = &v[*n];
    p->x = x0; p->y = y0; p->r = r; p->g = g; p->b = b; p->a = a; (*n)++;
    p = &v[*n];
    p->x = x1; p->y = y1; p->r = r; p->g = g; p->b = b; p->a = a; (*n)++;
    p = &v[*n];
    p->x = x2; p->y = y2; p->r = r; p->g = g; p->b = b; p->a = a; (*n)++;
}

static void add_rect(CVert *v, int *n, float x0, float y0, float x1, float y1, float r, float g, float b, float a)
{
    add_tri(v, n, x0, y0, x1, y0, x1, y1, r, g, b, a);
    add_tri(v, n, x0, y0, x1, y1, x0, y1, r, g, b, a);
}

static void add_tex_char(TVert *tv, int *nt, float x, float y, float scale, unsigned char ch, float col[4])
{
    int col_i = ch & 63, row_i = ch >> 6;
    float u0 = (float)(col_i * 8) / 512.0f;
    float v0 = (float)(row_i * 8) / 32.0f;
    float u1 = (float)((col_i + 1) * 8) / 512.0f;
    float v1 = (float)((row_i + 1) * 8) / 32.0f;
    float x1 = x + 8.0f * scale, y1 = y + 8.0f * scale;
    TVert *p;
    (void)col;
    p = &tv[(*nt)++]; p->x = x;  p->y = y;  p->u = u0; p->v = v0;
    p = &tv[(*nt)++]; p->x = x1; p->y = y;  p->u = u1; p->v = v0;
    p = &tv[(*nt)++]; p->x = x1; p->y = y1; p->u = u1; p->v = v1;
    p = &tv[(*nt)++]; p->x = x;  p->y = y;  p->u = u0; p->v = v0;
    p = &tv[(*nt)++]; p->x = x1; p->y = y1; p->u = u1; p->v = v1;
    p = &tv[(*nt)++]; p->x = x;  p->y = y1; p->u = u0; p->v = v1;
}

static void render_frame(Renderer *r, float t, float player_x, float player_y, int mouse_down,
                         int has_mouse, int mouse_x, int mouse_y, const char *hud_lines, int hud_count)
{
    static CVert cv[256];
    static TVert tv[6 * 1400];
    int nc = 0, nt = 0;
    int i;
    float w = (float)r->w, h = (float)r->h;

    /* background gradient */
    {
        CVert *p = &cv[nc];
        p = &cv[nc++]; p->x = 0; p->y = 0; p->r = 0.05f; p->g = 0.08f; p->b = 0.18f; p->a = 1;
        p = &cv[nc++]; p->x = w; p->y = 0; p->r = 0.12f; p->g = 0.05f; p->b = 0.20f; p->a = 1;
        p = &cv[nc++]; p->x = w; p->y = h; p->r = 0.03f; p->g = 0.05f; p->b = 0.11f; p->a = 1;
        p = &cv[nc++]; p->x = 0; p->y = 0; p->r = 0.05f; p->g = 0.08f; p->b = 0.18f; p->a = 1;
        p = &cv[nc++]; p->x = w; p->y = h; p->r = 0.03f; p->g = 0.05f; p->b = 0.11f; p->a = 1;
        p = &cv[nc++]; p->x = 0; p->y = h; p->r = 0.06f; p->g = 0.10f; p->b = 0.18f; p->a = 1;
    }

    /* spinning rainbow quad in the middle */
    {
        float cx = w * 0.5f, cy = h * 0.48f;
        float s = (w < h ? w : h) * 0.17f;
        float ang = t * 1.6f;
        float cs = cosf(ang), sn = sinf(ang);
        float lx[4] = { -s, s, s, -s };
        float ly[4] = { -s, -s, s, s };
        float xs[4], ys[4];
        float cols[4][3] = {
            { 1.00f, 0.30f, 0.30f }, { 1.00f, 0.85f, 0.25f },
            { 0.25f, 1.00f, 0.55f }, { 0.35f, 0.55f, 1.00f }
        };
        int k;
        for (k = 0; k < 4; k++) {
            xs[k] = cx + lx[k] * cs - ly[k] * sn;
            ys[k] = cy + lx[k] * sn + ly[k] * cs;
        }
        {
            int idx[6] = { 0, 1, 2, 0, 2, 3 };
            for (k = 0; k < 6; k++) {
                int j = idx[k];
                CVert *p = &cv[nc++];
                p->x = xs[j]; p->y = ys[j];
                p->r = cols[j][0]; p->g = cols[j][1]; p->b = cols[j][2]; p->a = 1.0f;
            }
        }
    }

    /* player square: follows mouse/touch/WASD */
    {
        float s = (w < h ? w : h) * 0.075f;
        float x0 = player_x - s, y0 = player_y - s, x1 = player_x + s, y1 = player_y + s;
        if (x0 < 0) { x1 -= x0; x0 = 0; }
        if (y0 < 0) { y1 -= y0; y0 = 0; }
        if (x1 > w) { x0 -= (x1 - w); x1 = w; }
        if (y1 > h) { y0 -= (y1 - h); y1 = h; }
        if (mouse_down) add_rect(cv, &nc, x0, y0, x1, y1, 1.0f, 0.25f, 0.65f, 1.0f);
        else add_rect(cv, &nc, x0, y0, x1, y1, 0.25f, 0.92f, 1.0f, 1.0f);
        add_rect(cv, &nc, x0 + 4, y0 + 4, x1 - 4, y1 - 4, 0.04f, 0.07f, 0.14f, 0.85f);
        add_rect(cv, &nc, x0 + 8, y0 + 8, x1 - 8, y1 - 8,
                 mouse_down ? 1.0f : 0.4f, mouse_down ? 0.6f : 1.0f, 1.0f, 1.0f);
    }

    /* crosshair at last mouse position */
    if (has_mouse) {
        float mx = (float)mouse_x, my = (float)mouse_y;
        add_rect(cv, &nc, mx - 9, my - 1, mx + 9, my + 1, 1, 1, 1, 0.9f);
        add_rect(cv, &nc, mx - 1, my - 9, mx + 1, my + 9, 1, 1, 1, 0.9f);
    }

    /* HUD panel + text */
    {
        float fs = (float)r->font_scale;
        float lh = 10.0f * fs;
        float panel_h = 12.0f + (float)hud_count * lh;
        float x = 10.0f, y = 10.0f;
        float col[4] = { 0.9f, 0.96f, 1.0f, 1.0f };
        if (panel_h > h - 12.0f) panel_h = h - 12.0f;
        add_rect(cv, &nc, 6, 6, (w < 620.0f ? w - 6 : 620.0f), 6 + panel_h, 0.01f, 0.02f, 0.05f, 0.68f);
        for (i = 0; i < hud_count; i++) {
            const unsigned char *s = (const unsigned char *)hud_lines + i * 128;
            size_t k;
            float cx = x;
            for (k = 0; k < 96 && s[k]; k++) {
                if (s[k] >= 32 && s[k] < 256) add_tex_char(tv, &nt, cx, y, fs, s[k], col);
                cx += 8.0f * fs;
                if (cx > w - 16.0f) break;
            }
            y += lh;
        }
    }

    glViewport(0, 0, r->w, r->h);
    glClearColor(0.02f, 0.03f, 0.06f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT);
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);

    /* color geometry */
    glUseProgram(r->prog_color);
    glBindBuffer(GL_ARRAY_BUFFER, r->vbo_color);
    glBufferData(GL_ARRAY_BUFFER, (long)((size_t)nc * sizeof(CVert)), cv, GL_DYNAMIC_DRAW);
    glEnableVertexAttribArray((unsigned)r->c_pos);
    glEnableVertexAttribArray((unsigned)r->c_col);
    glVertexAttribPointer((unsigned)r->c_pos, 2, GL_FLOAT, GL_FALSE, (int)sizeof(CVert), (const void *)0);
    glVertexAttribPointer((unsigned)r->c_col, 4, GL_FLOAT, GL_FALSE, (int)sizeof(CVert), (const void *)(2 * sizeof(float)));
    glUniform2f(r->c_res, (float)r->w, (float)r->h);
    glDrawArrays(GL_TRIANGLES, 0, nc);
    glDisableVertexAttribArray((unsigned)r->c_pos);
    glDisableVertexAttribArray((unsigned)r->c_col);

    /* text geometry */
    if (nt > 0) {
        glUseProgram(r->prog_tex);
        glBindBuffer(GL_ARRAY_BUFFER, r->vbo_tex);
        glBufferData(GL_ARRAY_BUFFER, (long)((size_t)nt * sizeof(TVert)), tv, GL_DYNAMIC_DRAW);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, r->font_tex);
        glUniform1i(r->t_tex, 0);
        glUniform2f(r->t_res, (float)r->w, (float)r->h);
        glUniform4f(r->t_col, 0.90f, 0.96f, 1.0f, 1.0f);
        glEnableVertexAttribArray((unsigned)r->t_pos);
        glEnableVertexAttribArray((unsigned)r->t_uv);
        glVertexAttribPointer((unsigned)r->t_pos, 2, GL_FLOAT, GL_FALSE, (int)sizeof(TVert), (const void *)0);
        glVertexAttribPointer((unsigned)r->t_uv, 2, GL_FLOAT, GL_FALSE, (int)sizeof(TVert), (const void *)(2 * sizeof(float)));
        glDrawArrays(GL_TRIANGLES, 0, nt);
        glDisableVertexAttribArray((unsigned)r->t_pos);
        glDisableVertexAttribArray((unsigned)r->t_uv);
    }
}

/* ------------------------------------------------------------------ */
/* Audio                                                               */
/* ------------------------------------------------------------------ */

static SDL_AudioDeviceID open_audio(SDL_AudioSpec *obtained)
{
    SDL_AudioSpec want;
    SDL_AudioDeviceID dev;
    SDL_zero(want);
    want.freq = 44100;
    want.format = AUDIO_S16SYS;
    want.channels = 2;
    want.samples = 2048;
    want.callback = NULL;
    dev = SDL_OpenAudioDevice(NULL, 0, &want, obtained, 0);
    if (!dev) {
        demo_log("AUDIO_OPEN_RETRY_2048 err=%s ; tentando 1024\n", SDL_GetError());
        want.samples = 1024;
        dev = SDL_OpenAudioDevice(NULL, 0, &want, obtained, 0);
    }
    if (!dev) {
        demo_log("AUDIO_OPEN_FAIL err=%s\n", SDL_GetError());
        return 0;
    }
    demo_log("AUDIO_OPENED driver=%s dev=%u freq=%d fmt=0x%x ch=%d samples=%d\n",
             SDL_GetCurrentAudioDriver() ? SDL_GetCurrentAudioDriver() : "?",
             (unsigned)dev, obtained->freq, (unsigned)obtained->format,
             obtained->channels, obtained->samples);
    SDL_PauseAudioDevice(dev, 0);
    return dev;
}

static void *make_tone(int freq, int ms, int *out_bytes)
{
    int rate = 44100;
    int frames = (rate * ms) / 1000;
    int i;
    int16_t *buf = (int16_t *)malloc((size_t)frames * 4u);
    double phase = 0.0;
    double inc = 2.0 * 3.14159265358979323846 * (double)freq / (double)rate;
    if (!buf) return NULL;
    for (i = 0; i < frames; i++) {
        int16_t v = (int16_t)(sin(phase) * 9000.0);
        buf[i * 2] = v; buf[i * 2 + 1] = v;
        phase += inc;
        if (phase > 6.283185307179586) phase -= 6.283185307179586;
    }
    *out_bytes = frames * 4;
    return buf;
}

static SDL_AudioDeviceID g_audio = 0;
static void *g_beep_buf = NULL;
static int g_beep_len = 0;
static Uint64 g_last_beep_ms = 0;

static void play_beep(const char *reason)
{
    Uint64 now = SDL_GetTicks64();
    if (!g_audio || !g_beep_buf) return;
    if (now - g_last_beep_ms < 70) return;
    g_last_beep_ms = now;
    SDL_QueueAudio(g_audio, g_beep_buf, (Uint32)g_beep_len);
    demo_log("BEEP reason=%s ms=%d queued_bytes=%u\n", reason, (int)(g_beep_len / 4 * 1000 / 44100),
             (unsigned)SDL_GetQueuedAudioSize(g_audio));
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

static volatile sig_atomic_t g_quit_sig = 0;
static void on_sig(int s) { (void)s; g_quit_sig = 1; }

static int get_tv_ip(char *out, size_t outsz)
{
    struct ifaddrs *ifa = NULL, *p;
    int pass;
    int found = 0;
    out[0] = 0;
    if (getifaddrs(&ifa) != 0) return 0;
    /* Prefer the real LAN interface (eth0/wlan0); the Roku also exposes
       p2p/ap/tunnel interfaces with private addresses that a phone cannot
       reach. Pass 0: eth0/wlan0; pass 1: any up+running non-virtual iface. */
    for (pass = 0; pass < 2 && !found; pass++) {
        for (p = ifa; p; p = p->ifa_next) {
            const char *n = p->ifa_name ? p->ifa_name : "";
            struct sockaddr_in *sin;
            uint32_t a;
            if (!p->ifa_addr || p->ifa_addr->sa_family != AF_INET) continue;
            if (!(p->ifa_flags & IFF_UP) || !(p->ifa_flags & IFF_RUNNING)) continue;
            if (strncmp(n, "p2p", 3) == 0 || strcmp(n, "ap0") == 0 || strstr(n, "tunl") ||
                strstr(n, "gre") || strstr(n, "sit") || strstr(n, "ip6") || strstr(n, "dummy")) continue;
            sin = (struct sockaddr_in *)p->ifa_addr;
            a = ntohl(sin->sin_addr.s_addr);
            if ((a >> 24) == 127 || a == 0) continue;
            if (pass == 0 && strcmp(n, "eth0") != 0 && strncmp(n, "wlan", 4) != 0 && strncmp(n, "wl", 2) != 0) continue;
            inet_ntop(AF_INET, &sin->sin_addr, out, (socklen_t)outsz);
            found = 1;
            break;
        }
    }
    freeifaddrs(ifa);
    return found;
}

static void append_active_keys(char *out, size_t outsz, const Uint8 *ks)
{
    static const struct { SDL_Scancode sc; const char *name; } keys[] = {
        { SDL_SCANCODE_W, "W" }, { SDL_SCANCODE_A, "A" }, { SDL_SCANCODE_S, "S" }, { SDL_SCANCODE_D, "D" },
        { SDL_SCANCODE_SPACE, "SPACE" }, { SDL_SCANCODE_LCTRL, "CTRL" }, { SDL_SCANCODE_R, "R" },
        { SDL_SCANCODE_E, "E" }, { SDL_SCANCODE_Q, "Q" }, { SDL_SCANCODE_F, "F" },
        { SDL_SCANCODE_TAB, "TAB" }, { SDL_SCANCODE_ESCAPE, "ESC" }
    };
    size_t i, len = 0;
    out[0] = 0;
    for (i = 0; i < sizeof(keys) / sizeof(keys[0]); i++) {
        if (ks[keys[i].sc]) {
            size_t n = strlen(keys[i].name);
            if (len + n + 2 >= outsz) break;
            if (len) { out[len++] = ' '; out[len] = 0; }
            memcpy(out + len, keys[i].name, n);
            len += n; out[len] = 0;
        }
    }
    if (!len && outsz > 2) { out[0] = '-'; out[1] = 0; }
}

static int parse_size(const char *s, int *w, int *h)
{
    int a = 0, b = 0;
    if (sscanf(s, "%dx%d", &a, &b) == 2 && a >= 64 && b >= 64 && a <= 1280 && b <= 720) {
        *w = a; *h = b; return 1;
    }
    return 0;
}

/* ------------------------------------------------------------------ */
/* Tone-only audio test mode                                           */
/* ------------------------------------------------------------------ */

static int run_tone_only(int tone_ms)
{
    SDL_AudioSpec have;
    SDL_AudioDeviceID dev;
    void *buf;
    int bytes = 0;
    Uint64 t0, deadline;
    if (SDL_Init(SDL_INIT_AUDIO | SDL_INIT_TIMER) != 0) {
        demo_log("TONE_INIT_FAIL %s\n", SDL_GetError());
        return 2;
    }
    demo_log("TONE_MODE driver=%s ms=%d\n", SDL_GetCurrentAudioDriver() ? SDL_GetCurrentAudioDriver() : "?", tone_ms);
    dev = open_audio(&have);
    if (!dev) { SDL_Quit(); return 1; }
    buf = make_tone(880, tone_ms, &bytes);
    if (!buf) { SDL_CloseAudioDevice(dev); SDL_Quit(); return 1; }
    SDL_ClearQueuedAudio(dev);
    if (SDL_QueueAudio(dev, buf, (Uint32)bytes) != 0) {
        demo_log("TONE_QUEUE_FAIL %s\n", SDL_GetError());
    }
    demo_log("TONE_QUEUED bytes=%d queued=%u status=%d\n", bytes, (unsigned)SDL_GetQueuedAudioSize(dev),
             (int)SDL_GetAudioDeviceStatus(dev));
    t0 = SDL_GetTicks64();
    deadline = t0 + (Uint64)tone_ms + 700;
    while (SDL_GetTicks64() < deadline) {
        SDL_Delay(25);
        if (SDL_GetQueuedAudioSize(dev) == 0 && SDL_GetTicks64() > t0 + 100) break;
    }
    demo_log("TONE_DONE elapsed_ms=%llu remaining=%u status=%d\n",
             (unsigned long long)(SDL_GetTicks64() - t0), (unsigned)SDL_GetQueuedAudioSize(dev),
             (int)SDL_GetAudioDeviceStatus(dev));
    free(buf);
    SDL_CloseAudioDevice(dev);
    SDL_Quit();
    return 0;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

int main(int argc, char **argv)
{
    int win_w = 640, win_h = 480;
    int max_fps = 60;
    int gl_major = 2;
    int tone_only = 0;
    int tone_ms = 800;
    int i;
    SDL_Window *window = NULL;
    SDL_GLContext glctx = NULL;
    SDL_AudioSpec have;
    Renderer renderer;
    const char *video_driver;
    const char *gl_version = "?", *gl_renderer = "?", *gl_vendor = "?";
    char ip[64] = "IP-DA-TV";
    char hud[8][128];
    int hud_count = 0;
    float player_x = 320.0f, player_y = 240.0f;
    int mouse_down = 0;
    int has_mouse = 0;
    int mouse_x = 0, mouse_y = 0;
    char last_event[64] = "nenhum";
    char last_key[32] = "-";
    char active_keys[64] = "-";
    int quit = 0;
    int exit_code = 0;
    double now;
    char reason[32] = "window";
    double start_time, last_fps_time, last_log_time, last_motion_log = 0.0;
    unsigned long long frames = 0, fps_frames = 0;
    double fps = 0.0;
    float player_speed;
    Uint64 next_frame_ms = 0;
    Uint64 frame_ms = max_fps > 0 ? (Uint64)(1000 / max_fps) : 0;
    char size_env[32];
    const char *env;

    signal(SIGINT, on_sig);
    signal(SIGTERM, on_sig);
    signal(SIGHUP, on_sig);
    signal(SIGPIPE, SIG_IGN);

    env = getenv("DEMO_SIZE");
    if (env && parse_size(env, &win_w, &win_h)) { }
    env = getenv("DEMO_MAX_FPS");
    if (env) max_fps = atoi(env);
    env = getenv("DEMO_GL");
    if (env) gl_major = atoi(env) >= 3 ? 3 : 2;

    for (i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--size") == 0 && i + 1 < argc) {
            if (!parse_size(argv[++i], &win_w, &win_h)) { fprintf(stderr, "tamanho invalido\n"); return 2; }
        } else if (strcmp(argv[i], "--max-fps") == 0 && i + 1 < argc) {
            max_fps = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--gl") == 0 && i + 1 < argc) {
            gl_major = atoi(argv[++i]) >= 3 ? 3 : 2;
        } else if (strcmp(argv[i], "--tone-only") == 0) {
            tone_only = 1;
        } else if (strcmp(argv[i], "--tone-ms") == 0 && i + 1 < argc) {
            tone_ms = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--help") == 0) {
            printf("uso: %s [--size 640x480] [--max-fps 60] [--gl 2|3] [--tone-only --tone-ms 800]\n", argv[0]);
            return 0;
        }
    }
    snprintf(size_env, sizeof(size_env), "%dx%d", win_w, win_h);
    demo_log("START argv_size=%s max_fps=%d gl=%d pid=%d\n", size_env, max_fps, gl_major, (int)getpid());

    if (tone_only) {
        return run_tone_only(tone_ms);
    }

    if (get_tv_ip(ip, sizeof(ip))) {
        demo_log("TV_IP %s\n", ip);
    }

    if (SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO | SDL_INIT_TIMER) != 0) {
        demo_log("SDL_INIT_FAIL %s\n", SDL_GetError());
        return 1;
    }
    video_driver = SDL_GetCurrentVideoDriver();
    demo_log("SDL_VIDEO_DRIVER %s\n", video_driver ? video_driver : "?");
    if (SDL_GetNumVideoDisplays() <= 0) {
        demo_log("NO_VIDEO_DISPLAYS\n");
        SDL_Quit();
        return 1;
    }

    /* audio */
    g_audio = open_audio(&have);
    if (g_audio) {
        g_beep_buf = make_tone(880, 140, &g_beep_len);
        if (!g_beep_buf) demo_log("BEEP_ALLOC_FAIL\n");
    }

    /* GLES 2/3 window (EGL pbuffer via offscreen driver) */
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, gl_major);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
    SDL_GL_SetAttribute(SDL_GL_RED_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_GREEN_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_BLUE_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_ALPHA_SIZE, 8);
    window = SDL_CreateWindow("Miragem SDL2", SDL_WINDOWPOS_UNDEFINED, SDL_WINDOWPOS_UNDEFINED,
                              win_w, win_h, SDL_WINDOW_OPENGL | SDL_WINDOW_SHOWN);
    if (!window) {
        demo_log("CREATE_WINDOW_FAIL %s\n", SDL_GetError());
        if (g_audio) SDL_CloseAudioDevice(g_audio);
        SDL_Quit();
        return 1;
    }
    glctx = SDL_GL_CreateContext(window);
    if (!glctx) {
        demo_log("GL_CONTEXT_FAIL %s\n", SDL_GetError());
        SDL_DestroyWindow(window);
        if (g_audio) SDL_CloseAudioDevice(g_audio);
        SDL_Quit();
        return 1;
    }
    SDL_GL_MakeCurrent(window, glctx);
    SDL_GL_SetSwapInterval(0);
    if (!load_gl()) {
        demo_log("GL_LOAD_FAIL\n");
        SDL_GL_DeleteContext(glctx);
        SDL_DestroyWindow(window);
        if (g_audio) SDL_CloseAudioDevice(g_audio);
        SDL_Quit();
        return 1;
    }
    if (glGetString) {
        const unsigned char *s;
        s = glGetString(0x1F00); if (s) gl_vendor = (const char *)s;
        s = glGetString(0x1F01); if (s) gl_renderer = (const char *)s;
        s = glGetString(0x1F02); if (s) gl_version = (const char *)s;
    }
    demo_log("GL_INFO vendor=%s renderer=%s version=%s\n", gl_vendor, gl_renderer, gl_version);
    demo_log("WINDOW logical=%dx%d\n", win_w, win_h);
    if (!renderer_init(&renderer, win_w, win_h)) {
        demo_log("RENDERER_INIT_FAIL\n");
        SDL_GL_DeleteContext(glctx);
        SDL_DestroyWindow(window);
        if (g_audio) SDL_CloseAudioDevice(g_audio);
        SDL_Quit();
        return 1;
    }
    demo_log("REMOTE_HINT http://%s:8123/  /pad  /slice  (ws /ws, status /status)\n", ip);
    player_x = win_w * 0.5f;
    player_y = win_h * 0.5f;
    player_speed = (win_w < win_h ? win_w : win_h) * 0.55f;
    start_time = mono_sec();
    last_fps_time = start_time;
    last_log_time = start_time;
    next_frame_ms = SDL_GetTicks64();

    while (!quit && !g_quit_sig) {
        SDL_Event ev;
        double dt;
        static Uint64 last_tick = 0;
        Uint64 tick = SDL_GetTicks64();
        const Uint8 *ks;

        while (SDL_PollEvent(&ev)) {
            switch (ev.type) {
            case SDL_QUIT:
                quit = 1;
                snprintf(reason, sizeof(reason), "quit");
                break;
            case SDL_KEYDOWN:
            case SDL_KEYUP: {
                const char *sn = SDL_GetScancodeName(ev.key.keysym.scancode);
                const char *kn = SDL_GetKeyName(ev.key.keysym.sym);
                snprintf(last_event, sizeof(last_event), "%s %s", ev.type == SDL_KEYDOWN ? "KEYDOWN" : "KEYUP",
                         sn ? sn : "?");
                snprintf(last_key, sizeof(last_key), "%s", sn ? sn : "?");
                demo_log("%s scancode=%d(%s) sym=%d(%s) repeat=%d mod=0x%x\n",
                         ev.type == SDL_KEYDOWN ? "KEYDOWN" : "KEYUP",
                         (int)ev.key.keysym.scancode, sn ? sn : "?",
                         (int)ev.key.keysym.sym, kn ? kn : "?",
                         (int)ev.key.repeat, (unsigned)ev.key.keysym.mod);
                if (ev.type == SDL_KEYDOWN && ev.key.repeat == 0 && ev.key.keysym.scancode == SDL_SCANCODE_SPACE) {
                    play_beep("space");
                }
                if (ev.type == SDL_KEYDOWN && ev.key.repeat == 0 && ev.key.keysym.scancode == SDL_SCANCODE_ESCAPE) {
                    quit = 1;
                    snprintf(reason, sizeof(reason), "escape");
                }
                break;
            }
            case SDL_MOUSEMOTION: {
                double tnow = mono_sec();
                player_x = (float)ev.motion.x;
                player_y = (float)ev.motion.y;
                mouse_x = ev.motion.x; mouse_y = ev.motion.y; has_mouse = 1;
                if (tnow - last_motion_log > 0.15) {
                    last_motion_log = tnow;
                    demo_log("MOUSEMOTION x=%d y=%d xrel=%d yrel=%d state=0x%x which=%u\n",
                             ev.motion.x, ev.motion.y, ev.motion.xrel, ev.motion.yrel,
                             (unsigned)ev.motion.state, (unsigned)ev.motion.which);
                }
                snprintf(last_event, sizeof(last_event), "MOTION %d,%d", ev.motion.x, ev.motion.y);
                break;
            }
            case SDL_MOUSEBUTTONDOWN:
            case SDL_MOUSEBUTTONUP:
                mouse_down = ev.type == SDL_MOUSEBUTTONDOWN ? 1 : 0;
                mouse_x = ev.button.x; mouse_y = ev.button.y; has_mouse = 1;
                player_x = (float)mouse_x; player_y = (float)mouse_y;
                demo_log("%s button=%u x=%d y=%d clicks=%u\n",
                         ev.type == SDL_MOUSEBUTTONDOWN ? "MOUSEBUTTONDOWN" : "MOUSEBUTTONUP",
                         (unsigned)ev.button.button, ev.button.x, ev.button.y, (unsigned)ev.button.clicks);
                snprintf(last_event, sizeof(last_event), "%s btn=%u",
                         ev.type == SDL_MOUSEBUTTONDOWN ? "MOUSEDOWN" : "MOUSEUP", (unsigned)ev.button.button);
                if (ev.type == SDL_MOUSEBUTTONDOWN) {
                    if (ev.button.button == SDL_BUTTON_LEFT) play_beep("mouse_left");
                    else if (ev.button.button == SDL_BUTTON_RIGHT) play_beep("mouse_right");
                }
                break;
            case SDL_JOYAXISMOTION:
                demo_log("JOYAXIS which=%d axis=%d value=%d\n", (int)ev.jaxis.which, (int)ev.jaxis.axis, (int)ev.jaxis.value);
                break;
            case SDL_JOYBUTTONDOWN:
            case SDL_JOYBUTTONUP:
                demo_log("JOYBUTTON which=%d button=%d down=%d\n", (int)ev.jbutton.which, (int)ev.jbutton.button,
                         ev.type == SDL_JOYBUTTONDOWN ? 1 : 0);
                break;
            case SDL_WINDOWEVENT:
                demo_log("WINDOWEVENT %d\n", (int)ev.window.event);
                break;
            default:
                break;
            }
        }

        now = mono_sec();
        dt = last_tick ? (double)(tick - last_tick) / 1000.0 : 0.016;
        last_tick = tick;
        if (dt < 0.0) dt = 0.0;
        if (dt > 0.1) dt = 0.1;

        /* keyboard moves the player square too (WASD/arrows, pad left stick) */
        ks = SDL_GetKeyboardState(NULL);
        {
            float vx = 0.0f, vy = 0.0f;
            if (ks[SDL_SCANCODE_A] || ks[SDL_SCANCODE_LEFT]) vx -= 1.0f;
            if (ks[SDL_SCANCODE_D] || ks[SDL_SCANCODE_RIGHT]) vx += 1.0f;
            if (ks[SDL_SCANCODE_W] || ks[SDL_SCANCODE_UP]) vy -= 1.0f;
            if (ks[SDL_SCANCODE_S] || ks[SDL_SCANCODE_DOWN]) vy += 1.0f;
            if (vx != 0.0f || vy != 0.0f) {
                float len = sqrtf(vx * vx + vy * vy);
                player_x += (vx / len) * player_speed * (float)dt;
                player_y += (vy / len) * player_speed * (float)dt;
                has_mouse = 1;
                mouse_x = (int)player_x; mouse_y = (int)player_y;
            }
            {
                float s = (win_w < win_h ? win_w : win_h) * 0.075f;
                if (player_x < s) player_x = s; if (player_x > win_w - s) player_x = (float)win_w - s;
                if (player_y < s) player_y = s; if (player_y > win_h - s) player_y = (float)win_h - s;
            }
        }
        append_active_keys(active_keys, sizeof(active_keys), ks);

        /* build HUD */
        {
            int ms_frac = (int)(40 + 60 * (0.5 + 0.5 * sin((float)(now - start_time) * 3.0)));
            hud_count = 0;
            snprintf(hud[hud_count++], sizeof(hud[0]), "MIRAGEM SDL2 DEMO  FPS %.1f  FRAME %llu", fps, frames);
            snprintf(hud[hud_count++], sizeof(hud[0]), "LOG %dx%d  GL%d  %s", win_w, win_h, gl_major, gl_version);
            snprintf(hud[hud_count++], sizeof(hud[0]), "MOUSE %d,%d BTN %s  KEYS %s",
                     mouse_x, mouse_y, mouse_down ? "DOWN" : "UP", active_keys);
            snprintf(hud[hud_count++], sizeof(hud[0]), "LAST %s  KEY %s", last_event, last_key);
            snprintf(hud[hud_count++], sizeof(hud[0]), "CELULAR http://%s:8123/  /pad /slice", ip);
            snprintf(hud[hud_count++], sizeof(hud[0]), "AUDIO %s  Q %u  SINE %dms",
                     g_audio ? "ON" : "OFF", g_audio ? (unsigned)SDL_GetQueuedAudioSize(g_audio) : 0u, ms_frac);
        }

        render_frame(&renderer, (float)(now - start_time), player_x, player_y, mouse_down,
                     has_mouse, mouse_x, mouse_y, (const char *)hud, hud_count);
        SDL_GL_SwapWindow(window);
        frames++;
        fps_frames++;

        if (now - last_fps_time >= 0.5) {
            fps = (double)fps_frames / (now - last_fps_time);
            fps_frames = 0;
            last_fps_time = now;
        }
        if (now - last_log_time >= 5.0) {
            demo_log("STATS fps=%.1f frames=%llu logical=%dx%d max_fps=%d driver=%s player=%.0f,%.0f mouse_down=%d\n",
                     (double)frames / (now - start_time), frames, win_w, win_h, max_fps,
                     video_driver ? video_driver : "?", player_x, player_y, mouse_down);
            last_log_time = now;
        }
        if (max_fps > 0) {
            Uint64 target = next_frame_ms + frame_ms;
            Uint64 t = SDL_GetTicks64();
            if (t < target) {
                Uint32 d = (Uint32)(target - t);
                if (d > 2) SDL_Delay(d - 1);
                while (SDL_GetTicks64() < target) { }
            }
            next_frame_ms = target;
            if (SDL_GetTicks64() > next_frame_ms + 100) next_frame_ms = SDL_GetTicks64();
        }
        if (g_quit_sig) snprintf(reason, sizeof(reason), "signal");
    }

    now = mono_sec();
    demo_log("EXIT reason=%s frames=%llu elapsed=%.2f avg_fps=%.1f\n",
             reason, frames, now - start_time, (now - start_time) > 0 ? (double)frames / (now - start_time) : 0.0);
    free(g_beep_buf);
    if (g_audio) {
        SDL_CloseAudioDevice(g_audio);
        g_audio = 0;
    }
    if (glctx) SDL_GL_DeleteContext(glctx);
    if (window) SDL_DestroyWindow(window);
    SDL_Quit();
    demo_log("CLEAN_EXIT code=%d\n", exit_code);
    return exit_code;
}
