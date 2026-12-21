#!/usr/bin/env python3
"""Gera as imagens do canal Miragem (fundo, logo, ícones e splash) com PIL.

Identidade atual do Miragem (mesma de assets/logo.png e do Studio):
- wordmark "miragem" na fonte Parisienne (assets/parisienne.woff2 -> fonts/Parisienne-Regular.ttf)
- tinta #4B3A55, rosa #A3505F, fundo em gradiente pastel (#F0D7D1 -> #E7D2D8 -> #CDC4DC -> #C7C6E0 -> #DDD6E6)
Sem esticar/recortar: o wordmark é medido pelo bbox real dos glifos e escalado
proporcionalmente (LANCZOS) para cada canvas.

Uso: python3 make_assets.py
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math, os

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(HERE, "images")
os.makedirs(OUT, exist_ok=True)

FONT_LOCAL = os.path.join(HERE, "fonts", "Parisienne-Regular.ttf")
FONT_WOFF2 = os.path.join(REPO, "assets", "parisienne.woff2")
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANS_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

INK = (75, 58, 85)
ROSE = (163, 80, 95)
SOFT = (111, 95, 120)
BG_STOPS = [
    (0.0, (240, 215, 209)),
    (0.26, (231, 210, 216)),
    (0.52, (205, 196, 220)),
    (0.72, (199, 198, 224)),
    (1.0, (221, 214, 230)),
]


def _font_path():
    if os.path.isfile(FONT_LOCAL):
        return FONT_LOCAL
    if os.path.isfile(FONT_WOFF2):
        try:
            from fontTools.ttLib import TTFont
            tmp = os.path.join(OUT, ".Parisienne-Regular.ttf")
            f = TTFont(FONT_WOFF2)
            f.flavor = None
            f.save(tmp)
            return tmp
        except Exception as e:
            print("aviso: nao converti parisienne.woff2 (%s); usando DejaVu Serif Italic" % e)
    return "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf"


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(w, h, stops=BG_STOPS, angle=158):
    img = Image.new("RGB", (w, h))
    px = img.load()
    ang = math.radians(angle)
    dx, dy = math.cos(ang), math.sin(ang)
    denom = abs(dx) * w + abs(dy) * h
    for y in range(h):
        for x in range(w):
            t = (x * dx + y * dy) / denom
            if t < 0.0:
                t = 0.0
            elif t > 1.0:
                t = 1.0
            for i in range(len(stops) - 1):
                t0, c0 = stops[i]
                t1, c1 = stops[i + 1]
                if t <= t1:
                    px[x, y] = lerp(c0, c1, (t - t0) / (t1 - t0) if t1 > t0 else 0)
                    break
            else:
                px[x, y] = stops[-1][1]
    return img.convert("RGBA")


def radial_blob(img, cx, cy, r, color, alpha=180):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    steps = 48
    for i in range(steps, 0, -1):
        rr = r * i / steps
        a = int(alpha * (1 - i / steps) ** 1.4)
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(*color, a))
    img.alpha_composite(layer)


def render_wordmark(max_w, max_h, ink=INK, shadow=True):
    """Renderiza 'miragem' em Parisienne proporcionalmente dentro de max_w x max_h."""
    font = ImageFont.truetype(_font_path(), 260)
    tmp = Image.new("RGBA", (1800, 800), (0, 0, 0, 0))
    d = ImageDraw.Draw(tmp)
    d.text((80, 80), "miragem", font=font, fill=(*ink, 255))
    bbox = tmp.getchannel("A").getbbox()
    if not bbox:
        raise RuntimeError("wordmark vazio")
    glyph = tmp.crop(bbox)
    ratio = min(max_w / glyph.width, max_h / glyph.height)
    gw = max(1, int(round(glyph.width * ratio)))
    gh = max(1, int(round(glyph.height * ratio)))
    glyph = glyph.resize((gw, gh), Image.LANCZOS)
    out = Image.new("RGBA", (gw + 12, gh + 12), (0, 0, 0, 0))
    ox, oy = 6, 6
    if shadow:
        sh = Image.new("RGBA", out.size, (0, 0, 0, 0))
        alpha = glyph.getchannel("A")
        white = Image.new("RGBA", glyph.size, (255, 255, 255, 255))
        white.putalpha(alpha.point(lambda a: int(a * 0.55)))
        sh.alpha_composite(white, (ox + 2, oy + 3))
        sh = sh.filter(ImageFilter.GaussianBlur(max(1.0, gh * 0.012)))
        out = Image.alpha_composite(out, sh)
    out.alpha_composite(glyph, (ox, oy))
    return out


def make_bg(w, h, name):
    img = gradient(w, h)
    # blobs proporcionais ao canvas (sem upscale/downscale de imagem pronta)
    radial_blob(img, w * 0.11, h * 0.11, w * 0.47, (255, 236, 228), 130)
    radial_blob(img, w * 0.93, h * 0.15, w * 0.43, (203, 193, 222), 110)
    img.convert("RGB").save(os.path.join(OUT, name), optimize=True)


def make_logo():
    # wordmark transparente para o cabecalho (292x90 no layout 1920x1080)
    w, h = 640, 200
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mark = render_wordmark(w - 64, h - 34)
    img.alpha_composite(mark, ((w - mark.width) // 2, (h - mark.height) // 2))
    img.save(os.path.join(OUT, "logo.png"), optimize=True)


def make_icon(w, h, name):
    img = gradient(w, h)
    radial_blob(img, w * 0.16, h * 0.12, w * 0.72, (255, 238, 230), 135)
    radial_blob(img, w * 0.92, h * 0.16, w * 0.66, (203, 193, 222), 115)
    # moldura interna discreta (identidade do icone quadrado do Miragem)
    d = ImageDraw.Draw(img)
    inset = int(min(w, h) * 0.055)
    radius = int(min(w, h) * 0.105)
    d.rounded_rectangle([inset, inset, w - inset - 1, h - inset - 1],
                        radius=radius, outline=(255, 255, 255, 170), width=max(2, w // 180))
    # tile translucido central
    pw = int(w * 0.84)
    ph = int(h * 0.78)
    px = (w - pw) // 2
    py = (h - ph) // 2
    panel = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rounded_rectangle([px, py, px + pw, py + ph], radius=int(min(w, h) * 0.085),
                         fill=(255, 255, 255, 46), outline=(255, 255, 255, 120), width=max(1, w // 300))
    img = Image.alpha_composite(img, panel)
    mark = render_wordmark(pw * 0.86, ph * 0.52)
    img.alpha_composite(mark, ((w - mark.width) // 2, (h - mark.height) // 2))
    # pequeno losango decorativo (rosa) abaixo do wordmark, sem texto extra
    dd = ImageDraw.Draw(img)
    cx = w // 2
    cy = int(py + ph * 0.80)
    r = max(3, int(min(w, h) * 0.022))
    dd.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=(*ROSE, 235))
    img.convert("RGB").save(os.path.join(OUT, name), optimize=True)


def make_splash(w, h, name):
    img = gradient(w, h)
    radial_blob(img, w * 0.12, h * 0.1, w * 0.66, (255, 238, 230), 140)
    radial_blob(img, w * 0.9, h * 0.15, w * 0.61, (203, 193, 222), 115)
    mark = render_wordmark(w * 0.58, h * 0.34)
    mx = (w - mark.width) // 2
    my = int(h * 0.40) - mark.height // 2
    img.alpha_composite(mark, (mx, my))
    d = ImageDraw.Draw(img)
    # losango + linha fina (identidade)
    cx = w // 2
    cy = int(my + mark.height + h * 0.055)
    r = max(4, int(h * 0.016))
    d.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=(*ROSE, 235))
    fs = ImageFont.truetype(SANS, int(h * 0.036))
    sub = "sua TV, outras possibilidades"
    sb = d.textbbox((0, 0), sub, font=fs)
    d.text(((w - (sb[2] - sb[0])) // 2 - sb[0], int(h * 0.70)), sub, font=fs, fill=(*SOFT, 240))
    img.convert("RGB").save(os.path.join(OUT, name), optimize=True)


if __name__ == "__main__":
    make_bg(1920, 1080, "bg_fhd.png")
    make_bg(1280, 720, "bg_hd.png")
    make_logo()
    make_icon(540, 405, "icon_focus_fhd.png")
    make_icon(290, 218, "icon_focus_hd.png")
    make_icon(214, 144, "icon_focus_sd.png")
    make_splash(1920, 1080, "splash_fhd.png")
    make_splash(1280, 720, "splash_hd.png")
    print("ok")
