#!/usr/bin/env python3
"""package.py - empacota Quake 1 (TyrQuake + SDL2 Roku GLES2) para NDK.

Layout do ZIP (mesmo esquema do Xash3D/Doom NDK + SDL2 Roku):
  manifest, source/main.brs, components/QuakeErrorScene.{xml,brs},
  images/{icon_focus_*,splash_*}.png,
  bin/quake_launcher, bin/quake, bin/roku_display_helper,
  lib/libSDL2-2.0.so.0, libDfb/**,
  data/id1/{pak0.pak,autoexec.cfg}, data/ID-SHAREWARE-LICENSE/**,
  data/LICENSES/**, data/tyrquake-roku.patch.
Dados shareware id Software v1.06; licenças originais incluídas.
"""
import hashlib
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "dist")
OUT = os.path.join(OUT_DIR, "quake.zip")


def add_file(entries, seen, src_rel, arc, mode):
    full = os.path.join(HERE, src_rel)
    if not os.path.isfile(full):
        print("faltando:", full, file=sys.stderr)
        sys.exit(1)
    if arc in seen:
        return
    seen.add(arc)
    entries.append((full, arc, mode))


def add_tree(entries, seen, root_rel, mode_fn):
    root = os.path.join(HERE, root_rel)
    for cur, dirs, files in os.walk(root):
        dirs.sort()
        files.sort()
        for f in files:
            full = os.path.join(cur, f)
            rel = os.path.relpath(full, HERE).replace(os.sep, "/")
            add_file(entries, seen, rel, rel, mode_fn(rel, f))


def main():
    entries = []
    seen = set()
    add_file(entries, seen, "manifest", "manifest", 0o644)
    add_file(entries, seen, "source/main.brs", "source/main.brs", 0o644)
    add_file(entries, seen, "components/QuakeErrorScene.xml",
             "components/QuakeErrorScene.xml", 0o644)
    add_file(entries, seen, "components/QuakeErrorScene.brs",
             "components/QuakeErrorScene.brs", 0o644)
    add_file(entries, seen, "bin/quake_launcher", "bin/quake_launcher", 0o755)
    add_file(entries, seen, "bin/quake", "bin/quake", 0o755)
    add_file(entries, seen, "bin/roku_display_helper",
             "bin/roku_display_helper", 0o755)
    add_file(entries, seen, "lib/libSDL2-2.0.so.0",
             "lib/libSDL2-2.0.so.0", 0o755)
    for n in ("icon_focus_fhd.png", "icon_focus_hd.png", "icon_focus_sd.png",
              "splash_fhd.png", "splash_hd.png", "splash_sd.png"):
        add_file(entries, seen, "images/" + n, "images/" + n, 0o644)
    add_tree(entries, seen, "libDfb",
             lambda rel, f: 0o755 if (f.endswith(".so") or ".so." in f) else 0o644)
    add_tree(entries, seen, "data",
             lambda rel, f: 0o644)
    add_file(entries, seen, "LICENSES.md", "LICENSES.md", 0o644)

    os.makedirs(OUT_DIR, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for full, arc, mode in entries:
            zi = zipfile.ZipInfo(arc, date_time=(2026, 12, 19, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((0o100000 | mode) << 16)
            with open(full, "rb") as fi:
                zf.writestr(zi, fi.read())
    size = os.path.getsize(OUT)
    md5 = hashlib.md5(open(OUT, "rb").read()).hexdigest()
    print("ok", OUT, size, "bytes md5=" + md5, len(entries), "arquivos")


if __name__ == "__main__":
    main()
