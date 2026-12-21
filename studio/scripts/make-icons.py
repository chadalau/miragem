#!/usr/bin/env python3
"""Gera icones do Miragem Studio (PC + Android) a partir do logo oficial assets/logo.png.
Preserva o wordmark "miragem" em minusculas (sem recorte quadrado que corte a palavra e sem letra M gerada)."""
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
REPO = os.path.dirname(STUDIO)
OUT = os.path.join(STUDIO, "build")
os.makedirs(OUT, exist_ok=True)

OFFICIAL = os.path.join(REPO, "assets", "logo.png")
src = Image.open(OFFICIAL).convert("RGBA")
S = 512
icon = src.resize((S, S), Image.LANCZOS)
icon.save(os.path.join(OUT, "icon.png"))
print("icon.png", icon.size, "from", OFFICIAL)
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
icon.save(os.path.join(OUT, "icon.ico"), format="ICO", sizes=sizes)
print("icon.ico ok")
try:
    icon.save(os.path.join(OUT, "icon.icns"), format="ICNS")
    print("icon.icns ok")
except Exception as e:
    print("icns falhou:", e)

# ---- Android mipmaps + splash (se o projeto Android existir) ----
RES = os.path.join(STUDIO, "android", "app", "src", "main", "res")
if os.path.isdir(RES):
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for d, size in densities.items():
        mdir = os.path.join(RES, "mipmap-" + d)
        if not os.path.isdir(mdir):
            continue
        sq = src.resize((size, size), Image.LANCZOS)
        sq.save(os.path.join(mdir, "ic_launcher.png"))
        # round: mascara circular, mantendo o wordmark no centro
        round_im = sq.copy()
        m = Image.new("L", (size, size), 0)
        ImageDraw.Draw(m).ellipse([2, 2, size - 3, size - 3], fill=255)
        round_im.putalpha(m)
        round_im.save(os.path.join(mdir, "ic_launcher_round.png"))
        # adaptive foreground: logo proporcional centralizado em canvas transparente (108dp base)
        fg_size = int(round(size * 108 / 48)) if d == "mdpi" else size * 108 // 48
        fg = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
        inner = int(fg_size * 0.64)
        logo_in = src.resize((inner, inner), Image.LANCZOS)
        fg.alpha_composite(logo_in, ((fg_size - inner) // 2, (fg_size - inner) // 2))
        fg.save(os.path.join(mdir, "ic_launcher_foreground.png"))
    # cor de fundo adaptativa pastel do Miragem
    val_dir = os.path.join(RES, "values")
    if os.path.isdir(val_dir):
        bg_xml = os.path.join(val_dir, "ic_launcher_background.xml")
        with open(bg_xml, "w", encoding="utf-8") as f:
            f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#E7D2D8</color>\n</resources>\n')
    # splash: gradiente pastel + logo oficial proporcional centralizado
    def make_splash(path):
        try:
            old = Image.open(path)
            w, h = old.size
        except Exception:
            w, h = 1080, 1920
        base = Image.new("RGBA", (w, h), (231, 210, 216, 255))
        px = base.load()
        for y in range(h):
            for x in range(w):
                tt = (x / max(1, w - 1) + y / max(1, h - 1)) / 2
                r = int(240 + (199 - 240) * tt)
                g = int(215 + (198 - 215) * tt)
                b = int(209 + (224 - 209) * tt)
                px[x, y] = (r, g, b, 255)
        box = int(min(w, h) * 0.42)
        logo = src.resize((box, box), Image.LANCZOS)
        # sombra suave
        shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        sd = ImageDraw.Draw(shadow)
        lx, ly = (w - box) // 2, (h - box) // 2
        sd.rounded_rectangle([lx + 8, ly + 16, lx + box + 8, ly + box + 16], radius=max(8, box // 7), fill=(60, 40, 70, 60))
        shadow = shadow.filter(ImageFilter.GaussianBlur(max(4, box // 18)))
        base = Image.alpha_composite(base, shadow)
        base.alpha_composite(logo, (lx, ly))
        base.convert("RGB").save(path)
    for root, _, files in os.walk(RES):
        for fn in files:
            if fn == "splash.png":
                make_splash(os.path.join(root, fn))
    print("android mipmaps/splash atualizados a partir do logo oficial")
