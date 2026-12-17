#!/usr/bin/env python3
"""Empacota o app Doom NDK (canal dev) em doom_dev.zip."""
import hashlib
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "doom_dev.zip")

FILES = [
    ("manifest", "manifest", 0o644),
    ("source/main.brs", "source/main.brs", 0o644),
    ("components/DoomErrorScene.xml", "components/DoomErrorScene.xml", 0o644),
    ("components/DoomErrorScene.brs", "components/DoomErrorScene.brs", 0o644),
    ("bin/doom_ndk", "bin/doom_ndk", 0o755),
    ("bin/roku_input_helper", "bin/roku_input_helper", 0o755),
    ("bin/doom_audio_helper", "bin/doom_audio_helper", 0o755),
    ("bin/doom_display_helper", "bin/doom_display_helper", 0o755),
    ("assets/doom1.wad", "doom1.wad", 0o644),
    ("images/icon_focus_fhd.png", "images/icon_focus_fhd.png", 0o644),
    ("images/icon_focus_hd.png", "images/icon_focus_hd.png", 0o644),
    ("images/icon_focus_sd.png", "images/icon_focus_sd.png", 0o644),
    ("images/splash_fhd.png", "images/splash_fhd.png", 0o644),
    ("images/splash_hd.png", "images/splash_hd.png", 0o644),
]

def main():
    entries = list(FILES)
    for src, arc, mode in entries:
        full = os.path.join(HERE, src)
        if not os.path.isfile(full):
            print("faltando:", full, file=sys.stderr)
            sys.exit(1)
    libdfb = os.path.join(HERE, "libDfb")
    dfb_entries = []
    for root, dirs, files in os.walk(libdfb):
        dirs.sort(); files.sort()
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, HERE)
            dfb_entries.append((rel, rel, 0o755 if f.endswith(".so") or ".so." in f else 0o644))
    entries += dfb_entries
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for src, arc, mode in entries:
            full = os.path.join(HERE, src)
            data = open(full, "rb").read()
            zi = zipfile.ZipInfo(arc, date_time=(2026, 12, 17, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((0o100000 | mode) << 16)
            zf.writestr(zi, data)
    h = hashlib.md5(open(OUT, "rb").read()).hexdigest()
    print("ok", OUT, os.path.getsize(OUT), h, len(entries), "arquivos")

if __name__ == "__main__":
    main()
