#!/usr/bin/env python3
"""Gera SDL_roku_remote_html.h (array C da pagina web/index.html) para o SDL2 Roku."""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
SRC = os.path.join(APP, "web", "index.html")
DST = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    APP, "..", "..", "..", "ports", "SDL", "src", "video", "offscreen", "SDL_roku_remote_html.h")

data = open(SRC, "rb").read()
lines = []
lines.append("/* Gerado automaticamente por apps/roku-sdl2/tools/gen_html.py a partir de web/index.html. */\n")
lines.append("/* Nao editar a mao. */\n")
lines.append("static const unsigned char roku_remote_html[] = {\n")
for i in range(0, len(data), 16):
    chunk = data[i:i + 16]
    lines.append("  " + ",".join("0x%02x" % b for b in chunk) + ("," if i + 16 < len(data) else "") + "\n")
lines.append("};\n")
lines.append("static const unsigned int roku_remote_html_len = %d;\n" % len(data))
out = "".join(lines)
os.makedirs(os.path.dirname(os.path.abspath(DST)), exist_ok=True)
old = None
if os.path.isfile(DST):
    old = open(DST).read()
if old == out:
    print("gen_html: %s (%d bytes) -> %s (inalterado)" % (SRC, len(data), DST))
else:
    with open(DST, "w") as f:
        f.write(out)
    print("gen_html: %s (%d bytes) -> %s" % (SRC, len(data), DST))
