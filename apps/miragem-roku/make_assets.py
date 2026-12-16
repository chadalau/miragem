#!/usr/bin/env python3
"""Gera as imagens do canal Miragem (fundo, logo, ícones e splash) com PIL."""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math, os
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "images")
os.makedirs(OUT, exist_ok=True)
SERIF_IT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANS_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

def lerp(a, b, t): return tuple(int(a[i] + (b[i]-a[i])*t) for i in range(3))

def gradient(w, h, stops, angle=158):
    # stops: [(t, (r,g,b)), ...]
    img = Image.new("RGB", (w, h))
    px = img.load()
    ang = math.radians(angle)
    dx, dy = math.cos(ang), math.sin(ang)
    denom = abs(dx)*w + abs(dy)*h
    for y in range(h):
        for x in range(w):
            t = ((x*dx + y*dy) / denom)
            t = max(0.0, min(1.0, t))
            for i in range(len(stops)-1):
                t0, c0 = stops[i]; t1, c1 = stops[i+1]
                if t <= t1:
                    px[x, y] = lerp(c0, c1, (t-t0)/(t1-t0) if t1 > t0 else 0)
                    break
            else:
                px[x, y] = stops[-1][1]
    return img.convert("RGBA")

def radial_blob(img, cx, cy, r, color, alpha=180):
    layer = Image.new("RGBA", img.size, (0,0,0,0))
    d = ImageDraw.Draw(layer)
    steps = 40
    for i in range(steps, 0, -1):
        rr = r * i / steps
        a = int(alpha * (1 - i/steps)**1.4)
        d.ellipse([cx-rr, cy-rr, cx+rr, cy+rr], fill=(*color, a))
    img.alpha_composite(layer)

def make_bg():
    w, h = 1920, 1080
    img = gradient(w, h, [(0.0,(240,215,209)),(0.26,(231,210,216)),(0.52,(205,196,220)),(0.72,(199,198,224)),(1.0,(221,214,230))], 158)
    radial_blob(img, 220, 120, 900, (255,236,228), 140)
    radial_blob(img, 1780, 160, 820, (203,193,222), 120)
    img = img.filter(ImageFilter.GaussianBlur(0.5))
    img.convert("RGB").save(os.path.join(OUT, "bg_fhd.png"), optimize=True)
    img.resize((1280, 720), Image.LANCZOS).convert("RGB").save(os.path.join(OUT, "bg_hd.png"), optimize=True)

def make_logo():
    # wordmark "miragem" em serifa itálica, transparente
    w, h = 640, 200
    img = Image.new("RGBA", (w, h), (0,0,0,0))
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(SERIF_IT, 150)
    text = "miragem"
    bbox = d.textbbox((0,0), text, font=f)
    tw, th = bbox[2]-bbox[0], bbox[3]-bbox[1]
    x = (w - tw)//2 - bbox[0]
    y = (h - th)//2 - bbox[1] - 8
    # sombra suave
    sh = Image.new("RGBA", (w, h), (0,0,0,0))
    ImageDraw.Draw(sh).text((x, y+2), text, font=f, fill=(255,255,255,140))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(2)))
    d.text((x, y), text, font=f, fill=(75,58,85,255))
    # pequena estrela/diamante
    sx, sy, r = w-58, 50, 10
    d.polygon([(sx, sy-r),(sx+r, sy),(sx, sy+r),(sx-r, sy)], fill=(163,80,95,230))
    img.save(os.path.join(OUT, "logo.png"), optimize=True)

def make_icon(w, h, name):
    img = gradient(w, h, [(0.0,(240,215,209)),(0.45,(205,196,220)),(1.0,(170,160,200))], 158)
    radial_blob(img, w*0.18, h*0.12, w*0.7, (255,238,230), 130)
    radial_blob(img, w*0.92, h*0.18, w*0.65, (203,193,222), 110)
    d = ImageDraw.Draw(img)
    # moldura arredondada
    m = int(w*0.07)
    d.rounded_rectangle([m, m, w-m, h-m], radius=int(w*0.08), outline=(255,255,255,190), width=max(2, w//180))
    # tile central com M/miragem
    f = ImageFont.truetype(SERIF_IT, int(h*0.34))
    text = "miragem"
    bbox = d.textbbox((0,0), text, font=f)
    tw, th = bbox[2]-bbox[0], bbox[3]-bbox[1]
    x = (w-tw)//2 - bbox[0]
    y = int(h*0.33) - bbox[1]
    # sombra
    d.text((x+2, y+2), text, font=f, fill=(255,255,255,130))
    d.text((x, y), text, font=f, fill=(75,58,85,255))
    fs = ImageFont.truetype(SANS_B, int(h*0.075))
    sub = "TV  ·  TWEAKS  ·  SISTEMA"
    sb = d.textbbox((0,0), sub, font=fs)
    d.text(((w-(sb[2]-sb[0]))//2 - sb[0], int(h*0.66)), sub, font=fs, fill=(111,95,120,235))
    # diamante
    cx, cy, r = w//2, int(h*0.57), max(4, int(h*0.028))
    d.polygon([(cx, cy-r),(cx+r, cy),(cx, cy+r),(cx-r, cy)], fill=(163,80,95,230))
    img.convert("RGB").save(os.path.join(OUT, name), optimize=True)

def make_splash(w, h, name):
    img = gradient(w, h, [(0.0,(240,215,209)),(0.35,(220,205,220)),(0.7,(199,198,224)),(1.0,(221,214,230))], 158)
    radial_blob(img, w*0.12, h*0.1, w*0.65, (255,238,230), 150)
    radial_blob(img, w*0.9, h*0.15, w*0.6, (203,193,222), 120)
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(SERIF_IT, int(h*0.34))
    text = "miragem"
    bbox = d.textbbox((0,0), text, font=f)
    tw, th = bbox[2]-bbox[0], bbox[3]-bbox[1]
    x = (w-tw)//2 - bbox[0]; y = (h-th)//2 - bbox[1] - int(h*0.05)
    d.text((x+3, y+4), text, font=f, fill=(255,255,255,130))
    d.text((x, y), text, font=f, fill=(75,58,85,255))
    fs = ImageFont.truetype(SANS, int(h*0.038))
    sub = "sua TV, outras possibilidades"
    sb = d.textbbox((0,0), sub, font=fs)
    d.text(((w-(sb[2]-sb[0]))//2 - sb[0], int(h*0.68)), sub, font=fs, fill=(111,95,120,240))
    img.convert("RGB").save(os.path.join(OUT, name), optimize=True)

make_bg(); make_logo()
make_icon(540, 405, "icon_focus_fhd.png")
make_icon(290, 218, "icon_focus_hd.png")
make_icon(214, 144, "icon_focus_sd.png")
make_splash(1920, 1080, "splash_fhd.png")
make_splash(1280, 720, "splash_hd.png")
make_splash(540, 405, "splash_icon.png")
print("ok")
