#!/usr/bin/env python3
"""Gera icones do Miragem Studio (build/icon.png, icon.ico, icon.icns) a partir de assets/logo.png."""
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
REPO = os.path.dirname(STUDIO)
OUT = os.path.join(STUDIO, "build")
os.makedirs(OUT, exist_ok=True)

S = 512
# fundo: gradiente roxo escuro -> preto com brilho
bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
px = bg.load()
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * S)
        r = int(22 + 42 * (1 - t) + 26 * (1 - abs(x / S - 0.5) * 2))
        g = int(13 + 16 * (1 - t))
        b = int(34 + 74 * (1 - t) + 20 * (1 - abs(y / S - 0.4) * 2))
        px[x, y] = (min(r, 110), min(g, 60), min(b, 180), 255)

# mascara arredondada
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([8, 8, S - 8, S - 8], radius=112, fill=255)
bg.putalpha(mask)

# brilho radial
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([-120, -180, 420, 320], fill=(168, 85, 247, 90))
glow = glow.filter(ImageFilter.GaussianBlur(70))
glow.putalpha(Image.composite(glow.getchannel("A"), Image.new("L", (S, S), 0), mask))
bg = Image.alpha_composite(bg, glow)

# logo
logo_path = os.path.join(REPO, "apps", "miragem-roku", "images", "logo.png")
if not os.path.exists(logo_path):
    logo_path = os.path.join(REPO, "assets", "logo.png")
logo = Image.open(logo_path).convert("RGBA")
# recorta para quadrado (logo wide tem texto; usa o centro/esquerda com simbolo)
w, h = logo.size
if w > h:
    # simbolo do logo fica na parte esquerda; usa zoom no terço esquerdo
    side = h
    logo = logo.crop((0, 0, min(w, side), h))
logo.thumbnail((430, 430), Image.LANCZOS)
# clareia para contraste
r, g, b, a = logo.split()
r = r.point(lambda v: min(255, int(v * 1.25 + 30)))
g = g.point(lambda v: min(255, int(v * 1.15 + 22)))
b = b.point(lambda v: min(255, int(v * 1.05 + 26)))
logo = Image.merge("RGBA", (r, g, b, a))
lx = (S - logo.width) // 2
ly = (S - logo.height) // 2
bg.alpha_composite(logo, (lx, ly))

# moldura sutil
frame = Image.new("RGBA", (S, S), (0, 0, 0, 0))
fd = ImageDraw.Draw(frame)
fd.rounded_rectangle([10, 10, S - 11, S - 11], radius=110, outline=(168, 85, 247, 150), width=3)
bg = Image.alpha_composite(bg, frame)

bg.save(os.path.join(OUT, "icon.png"))
print("icon.png", bg.size)
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
bg.save(os.path.join(OUT, "icon.ico"), format="ICO", sizes=sizes)
print("icon.ico ok")
try:
    bg.save(os.path.join(OUT, "icon.icns"), format="ICNS")
    print("icon.icns ok")
except Exception as e:
    print("icns nao suportado pelo Pillow:", e)
    # fallback: copia png (electron-builder no mac aceita icon.png se configurado)
    bg.save(os.path.join(OUT, "icon-mac.png"))
