#!/usr/bin/env python3
"""make_assets.py - gera icones/splash/logo do app Miragem Privacy (PIL).

Uso: python3 apps/miragem-privacy/make_assets.py
Saida: apps/miragem-privacy/images/*.png (deterministico, sem rede).
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "images")
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

INK = (14, 27, 36)
INK2 = (18, 53, 61)
MINT = (111, 227, 190)
MINT2 = (64, 180, 156)
ICE = (231, 248, 242)
MUTED = (160, 190, 196)


def font(size, bold=True):
    path = FONT_BOLD if bold else FONT_REG
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        return ImageFont.load_default()


def vgrad(w, h, top, bottom):
    im = Image.new("RGB", (w, h), top)
    px = im.load()
    for y in range(h):
        t = y / max(1, h - 1)
        # ease-in-out
        t = t * t * (3 - 2 * t)
        r = int(top[0] + (bottom[0] - top[0]) * t)
        g = int(top[1] + (bottom[1] - top[1]) * t)
        b = int(top[2] + (bottom[2] - top[2]) * t)
        for x in range(w):
            px[x, y] = (r, g, b)
    return im


def glow(im, cx, cy, radius, color, alpha_max=90):
    # brilho radial suave em RGBA
    w, h = im.size
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    steps = 48
    for i in range(steps, 0, -1):
        r = int(radius * i / steps)
        a = int(alpha_max * (1 - i / steps) ** 1.6)
        if a <= 0:
            continue
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=color + (a,))
    layer = layer.filter(ImageFilter.GaussianBlur(max(2, radius // 16)))
    im.alpha_composite(layer) if im.mode == "RGBA" else im.paste(layer, (0, 0), layer)


def shield_points(cx, cy, w, h):
    # escudo simetrico com ponta inferior
    pts = []
    n = 32
    top = cy - h / 2
    bottom = cy + h / 2
    for i in range(n + 1):
        t = i / n
        # arco superior
        a = math.pi * (1 - t)  # left -> right?
        x = cx + math.cos(a) * w / 2
        y = cy - h * 0.18 - math.sin(a) * h * 0.32
        pts.append((x, y))
    # lado direito desce ate a ponta
    pts.append((cx + w / 2, cy + h * 0.12))
    pts.append((cx + w * 0.28, bottom - h * 0.04))
    pts.append((cx, bottom))
    pts.append((cx - w * 0.28, bottom - h * 0.04))
    pts.append((cx - w / 2, cy + h * 0.12))
    return pts


def draw_shield(im, cx, cy, w, h, fill=MINT, lock=INK, alpha=255):
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    pts = shield_points(cx, cy, w, h)
    d.polygon(pts, fill=fill + (alpha,))
    # contorno interno
    inset = max(2, int(w * 0.045))
    inner = shield_points(cx, cy + h * 0.012, w - 2 * inset, h - 2 * inset)
    d.line(inner + [inner[0]], fill=(255, 255, 255, min(255, alpha)), width=max(2, int(w * 0.022)))
    # cadeado
    lw = w * 0.30
    lh = h * 0.24
    lx = cx - lw / 2
    ly = cy - lh * 0.10
    d.rounded_rectangle((lx, ly, lx + lw, ly + lh), radius=max(4, int(w * 0.05)), fill=lock + (alpha,))
    # arco do cadeado
    aw = lw * 0.62
    ah = lh * 0.85
    ax = cx - aw / 2
    ay = ly - ah * 0.72
    d.arc((ax, ay, ax + aw, ay + ah), start=180, end=360, fill=lock + (alpha,), width=max(3, int(w * 0.065)))
    # buraco da fechadura
    kr = max(3, int(w * 0.035))
    d.ellipse((cx - kr, ly + lh * 0.42 - kr, cx + kr, ly + lh * 0.42 + kr), fill=fill + (alpha,))
    im.alpha_composite(layer) if im.mode == "RGBA" else im.paste(layer, (0, 0), layer)


def make_bg(path, w, h):
    im = vgrad(w, h, INK, INK2).convert("RGBA")
    # brilhos discretos
    im2 = im.copy()
    glow(im2, int(w * 0.16), int(h * 0.18), int(w * 0.28), MINT2, 55)
    glow(im2, int(w * 0.88), int(h * 0.90), int(w * 0.26), (80, 110, 170), 55)
    # grade de pontos sutil
    d = ImageDraw.Draw(im2)
    step = max(28, w // 48)
    for y in range(0, h, step):
        for x in range(0, w, step):
            a = 18 + int(14 * (x / w) * (1 - y / h))
            d.ellipse((x, y, x + 2, y + 1), fill=(255, 255, 255, a))
    # escudo marca d'agua a direita
    draw_shield(im2, int(w * 0.82), int(h * 0.5), int(h * 0.56), int(h * 0.68), MINT, INK, alpha=14)
    # vinheta inferior
    vg = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vg)
    for y in range(h):
        t = y / h
        vd.line((0, y, w, y), fill=(0, 0, 0, int(70 * t * t)))
    vg = vg.filter(ImageFilter.GaussianBlur(8))
    im2.alpha_composite(vg)
    im2.convert("RGB").save(path, "PNG", optimize=True)


def rounded_mask(w, h, r):
    m = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=255)
    return m


def make_icon(path, w, h):
    im = vgrad(w, h, (13, 37, 45), (12, 68, 66)).convert("RGBA")
    # brilho superior
    glow(im, int(w * 0.5), int(h * 0.24), int(w * 0.55), MINT2, 90)
    # faixa diagonal sutil
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.polygon([(0, h * 0.72), (w, h * 0.28), (w, h), (0, h)], fill=(255, 255, 255, 10))
    im.alpha_composite(layer)
    sw = w * 0.48
    sh = h * 0.56
    draw_shield(im, w * 0.5, h * 0.46, sw, sh, MINT, INK)
    # texto MIRAGEM PRIVACY pequeno
    d = ImageDraw.Draw(im)
    fs = max(12, int(h * 0.085))
    f = font(fs, True)
    txt = "MIRAGEM PRIVACY"
    tw = d.textlength(txt, font=f)
    d.text(((w - tw) / 2, h * 0.80), txt, font=f, fill=(231, 248, 242, 235))
    # moldura
    d.rounded_rectangle((2, 2, w - 3, h - 3), radius=max(8, int(w * 0.035)), outline=(111, 227, 190, 95), width=max(2, int(w * 0.012)))
    # cantos arredondados (alpha)
    alpha = rounded_mask(w, h, max(8, int(w * 0.045)))
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(im, (0, 0), alpha)
    out.convert("RGB").save(path, "PNG", optimize=True)


def make_splash(path, w, h):
    im = vgrad(w, h, INK, INK2).convert("RGBA")
    glow(im, int(w * 0.5), int(h * 0.42), int(w * 0.34), MINT2, 80)
    draw_shield(im, int(w * 0.5), int(h * 0.38), int(h * 0.28), int(h * 0.34), MINT, INK)
    d = ImageDraw.Draw(im)
    f1 = font(int(h * 0.085), True)
    t1 = "Miragem Privacy"
    tw = d.textlength(t1, font=f1)
    d.text(((w - tw) / 2, int(h * 0.61)), t1, font=f1, fill=ICE)
    f2 = font(int(h * 0.032), False)
    t2 = "Dumb TV · sem ACR, telemetria ou updates automáticos"
    tw2 = d.textlength(t2, font=f2)
    d.text(((w - tw2) / 2, int(h * 0.73)), t2, font=f2, fill=MUTED)
    f3 = font(int(h * 0.022), True)
    t3 = "MIRAGEM"
    tw3 = d.textlength(t3, font=f3)
    d.text(((w - tw3) / 2, int(h * 0.86)), t3, font=f3, fill=(111, 227, 190))
    im.convert("RGB").save(path, "PNG", optimize=True)


def make_logo(path):
    w, h = 640, 200
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw_shield(im, 64, 100, 82, 104, MINT, INK)
    d = ImageDraw.Draw(im)
    f1 = font(70, True)
    f2 = font(40, True)
    d.text((128, 30), "miragem", font=f1, fill=ICE + (255,))
    d.text((132, 112), "p r i v a c y", font=f2, fill=MINT + (255,))
    im.save(path, "PNG", optimize=True)


def make_shield(path):
    w = h = 256
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw_shield(im, w / 2, h * 0.5, 208, 236, MINT, INK)
    im.save(path, "PNG", optimize=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    make_bg(os.path.join(OUT, "bg_fhd.png"), 1920, 1080)
    make_bg(os.path.join(OUT, "bg_hd.png"), 1280, 720)
    make_icon(os.path.join(OUT, "icon_focus_fhd.png"), 540, 405)
    make_icon(os.path.join(OUT, "icon_focus_hd.png"), 290, 218)
    make_icon(os.path.join(OUT, "icon_focus_sd.png"), 214, 144)
    make_splash(os.path.join(OUT, "splash_fhd.png"), 1920, 1080)
    make_splash(os.path.join(OUT, "splash_hd.png"), 1280, 720)
    make_logo(os.path.join(OUT, "logo.png"))
    make_shield(os.path.join(OUT, "shield.png"))
    for n in sorted(os.listdir(OUT)):
        p = os.path.join(OUT, n)
        print("%s %d" % (n, os.path.getsize(p)))


if __name__ == "__main__":
    main()
