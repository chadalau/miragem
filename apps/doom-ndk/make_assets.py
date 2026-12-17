#!/usr/bin/env python3
"""Gera o banner/ícone/splash do canal Doom NDK (arte própria simples)."""
import math
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "images")
os.makedirs(OUT, exist_ok=True)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_SERIF = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"


def font(path, size):
    return ImageFont.truetype(path, size)


def bg(w, h, bright=1.0):
    """Fundo hellish: preto/vermelho com brilho radial laranja embaixo."""
    im = Image.new("RGB", (w, h), (8, 3, 3))
    px = im.load()
    cx, cy = w * 0.5, h * 1.08
    radius = max(w, h) * 1.05
    for y in range(h):
        for x in range(w):
            dx = (x - cx) / radius
            dy = (y - cy) / (radius * 0.62)
            d = math.sqrt(dx * dx + dy * dy)
            t = max(0.0, 1.0 - d)
            t2 = t ** 2.2
            r = int(8 + 205 * t2 * bright + 35 * t * (y / h))
            g = int(4 + 62 * (t ** 3.4) * bright)
            b = int(3 + 16 * (t ** 4) * bright)
            px[x, y] = (min(255, r), min(255, g), min(255, b))
    # faíscas/riscos diagonais discretos
    d = ImageDraw.Draw(im, "RGBA")
    for i in range(-h, w, max(18, w // 70)):
        d.line([(i, 0), (i + h, h)], fill=(255, 120, 30, 14), width=2)
    return im


def render_logo(w, h, text_size, sub=None, sub_size=None, top=False):
    im = bg(w, h)
    scale = 2
    W, H = w * scale, h * scale
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    mask = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(mask)
    text = "DOOM"
    # auto-ajusta o tamanho para caber com margem (ícones e splash)
    fs_px = text_size * scale
    while fs_px > 8:
        f = font(FONT_SERIF, fs_px)
        bbox = d.textbbox((0, 0), text, font=f, stroke_width=0)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        if tw <= int(W * 0.86) and th <= int(H * (0.50 if sub else 0.72)):
            break
        fs_px = int(fs_px * 0.93)
    f = font(FONT_SERIF, fs_px)
    bbox = d.textbbox((0, 0), text, font=f, stroke_width=0)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = (W - tw) // 2 - bbox[0]
    y = int(H * (0.26 if sub else 0.30)) - bbox[1]
    # sombra/brasa
    sh = Image.new("L", (W, H), 0)
    ds = ImageDraw.Draw(sh)
    ds.text((x, y + int(text_size * scale * 0.08)), text, font=f, fill=255,
            stroke_width=max(2, int(text_size * scale * 0.075)), stroke_fill=255)
    glow = sh.filter(ImageFilter.GaussianBlur(int(text_size * scale * 0.16)))
    glow_col = Image.new("RGBA", (W, H), (255, 70, 0, 0))
    glow_col.putalpha(glow)
    layer = Image.alpha_composite(layer, glow_col)
    # contorno escuro
    outline = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    do = ImageDraw.Draw(outline)
    do.text((x, y), text, font=f, fill=(20, 4, 4, 255),
            stroke_width=max(2, int(text_size * scale * 0.055)),
            stroke_fill=(20, 4, 4, 255))
    layer = Image.alpha_composite(layer, outline)
    # preenchimento em gradiente amarelo->laranja->vermelho
    d.text((x, y), text, font=f, fill=255)
    grad = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gp = grad.load()
    y0, y1 = y + bbox[1], y + bbox[3]
    for yy in range(max(0, y0), min(H, y1 + 1)):
        t = max(0.0, min(1.0, (yy - y0) / max(1, (y1 - y0))))
        if t < 0.45:
            u = t / 0.45
            r, g, b = 255, int(235 - 45 * u), int(90 - 80 * u)
        else:
            u = (t - 0.45) / 0.55
            r, g, b = 255, int(190 - 170 * u), int(10 + 0 * u)
        for xx in range(max(0, bbox[0]), min(W, tw + abs(bbox[0]) + 10)):
            gp[xx, yy] = (r, g, b, mask.getpixel((xx, yy)))
    grad.putalpha(Image.composite(grad.getchannel("A"), Image.new("L", (W, H), 0), mask))
    # aplicar alpha da mask do texto
    alpha = mask
    grad.putalpha(alpha)
    layer = Image.alpha_composite(layer, grad)
    # realce superior (brilho metálico)
    hi = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dh = ImageDraw.Draw(hi)
    dh.text((x, y - int(text_size * scale * 0.012)), text, font=f, fill=(255, 245, 190, 120))
    hi.putalpha(Image.composite(hi.getchannel("A"), Image.new("L", (W, H), 0), mask))
    layer = Image.alpha_composite(layer, hi)
    if sub:
        fs = font(FONT_BOLD, (sub_size or text_size // 5) * scale)
        ds2 = ImageDraw.Draw(layer)
        sb = ds2.textbbox((0, 0), sub, font=fs)
        sw = sb[2] - sb[0]
        sx = (W - sw) // 2 - sb[0]
        sy = int(H * (0.74 if not top else 0.78)) - sb[1]
        ds2.text((sx, sy), sub, font=fs, fill=(255, 210, 140, 255),
                 stroke_width=max(1, scale * 2), stroke_fill=(30, 6, 4, 255))
    layer = layer.resize((w, h), Image.LANCZOS)
    return Image.alpha_composite(im.convert("RGBA"), layer).convert("RGB")


def main():
    render_logo(386, 290, 108, "NATIVE NDK", 26).save(os.path.join(OUT, "icon_focus_fhd.png"))
    render_logo(290, 218, 80, "NATIVE NDK", 20).save(os.path.join(OUT, "icon_focus_hd.png"))
    render_logo(214, 144, 56, "NDK", 15).save(os.path.join(OUT, "icon_focus_sd.png"))
    render_logo(1920, 1080, 470, "ROKU TV  ·  NATIVE NDK", 62).save(os.path.join(OUT, "splash_fhd.png"))
    render_logo(1280, 720, 315, "ROKU TV  ·  NATIVE NDK", 42).save(os.path.join(OUT, "splash_hd.png"))
    # splash SD opcional
    render_logo(720, 480, 176, "NDK", 28).save(os.path.join(OUT, "splash_sd.png"))
    print("assets:", os.listdir(OUT))


if __name__ == "__main__":
    main()
