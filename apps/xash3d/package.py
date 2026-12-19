#!/usr/bin/env python3
"""package.py - empacota Half-Life / Xash3D FWGS NDK em dist/xash3d.zip.

Inclui:
  - manifest, source/main.brs, components/XashErrorScene.*;
  - bin/xash3d_launcher (wrapper C softfp), bin/xash3d + libxash.so,
    libref_gles3compat.so, libmenu.so, filesystem_stdio.so;
  - bin/roku_display_helper (SDL2 Roku);
  - lib/libSDL2-2.0.so.0 (SDL2 Roku softfp, SONAME);
  - libDfb/** (DirectFB 1.4 system=roku, copiado do doom-ndk);
  - valve/cl_dlls/client_armv7l.so, valve/dlls/hl_armv7l.so, valve/extras.pk3;
  - images/*, LICENSE-hlsdk.txt.
Dados pesados do Half-Life ficam no pendrive (/media/RW/ext1:/hl/valve).
"""
import hashlib, os, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "dist")
OUT = os.path.join(OUT_DIR, "xash3d.zip")

def main():
    entries = [
        ("manifest", "manifest", 0o644),
        ("source/main.brs", "source/main.brs", 0o644),
        ("components/XashErrorScene.xml", "components/XashErrorScene.xml", 0o644),
        ("components/XashErrorScene.brs", "components/XashErrorScene.brs", 0o644),
        ("bin/xash3d_launcher", "bin/xash3d_launcher", 0o755),
        ("bin/xash3d", "bin/xash3d", 0o755),
        ("bin/libxash.so", "bin/libxash.so", 0o755),
        ("bin/libref_gles3compat.so", "bin/libref_gles3compat.so", 0o755),
        ("bin/libmenu.so", "bin/libmenu.so", 0o755),
        ("bin/filesystem_stdio.so", "bin/filesystem_stdio.so", 0o755),
        ("bin/roku_display_helper", "bin/roku_display_helper", 0o755),
        ("lib/libSDL2-2.0.so.0", "lib/libSDL2-2.0.so.0", 0o755),
        ("valve/cl_dlls/client_armv7l.so", "valve/cl_dlls/client_armv7l.so", 0o755),
        ("valve/dlls/hl_armv7l.so", "valve/dlls/hl_armv7l.so", 0o755),
        ("valve/extras.pk3", "valve/extras.pk3", 0o644),
        ("LICENSE-hlsdk.txt", "LICENSE-hlsdk.txt", 0o644),
    ]
    for n in ("icon_focus_fhd.png", "icon_focus_hd.png", "icon_focus_sd.png",
              "splash_fhd.png", "splash_hd.png"):
        entries.append(("images/" + n, "images/" + n, 0o644))
    for root, dirs, files in os.walk(os.path.join(HERE, "libDfb")):
        dirs.sort(); files.sort()
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, HERE).replace(os.sep, "/")
            mode = 0o755 if (f.endswith(".so") or ".so." in f) else 0o644
            entries.append((rel, rel, mode))
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for src, arc, mode in entries:
            full = os.path.join(HERE, src)
            if not os.path.isfile(full):
                print("faltando:", full, file=sys.stderr); sys.exit(1)
            zi = zipfile.ZipInfo(arc, date_time=(2026, 12, 18, 21, 30, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((0o100000 | mode) << 16)
            zf.writestr(zi, open(full, "rb").read())
    size = os.path.getsize(OUT)
    md5 = hashlib.md5(open(OUT, "rb").read()).hexdigest()
    print("ok", OUT, size, "bytes md5=" + md5, len(entries), "arquivos")

if __name__ == "__main__":
    main()
