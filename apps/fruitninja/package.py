#!/usr/bin/env python3
"""package.py - deterministic NDK zip for Fruit Ninja (Bada port + SDL2 Roku).

Layout mirrors the validated Xash3D/Quake/Doom NDK + SDL2 Roku scheme:
  manifest, source/main.brs, components/FruitNinjaErrorScene.{xml,brs},
  images/{icon_focus_*,splash_*}.png,
  bin/fruitninja_launcher, bin/fruit-ninja, bin/roku_display_helper,
  lib/libSDL2-2.0.so.0, libDfb/**.
Game data is NOT bundled: it stays on the USB drive at
/media/RW/ext1:/fruitninja/Data (bind-mounted into the NDK chroot by
fruitninja_mount_watch.sh; user-supplied Bada v1.6.1 raw Data/staging).
"""
import hashlib
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "dist")
OUT = os.path.join(OUT_DIR, "fruitninja.zip")


def add_file(entries, seen, src_rel, arc=None, mode=0o644):
    full = os.path.join(HERE, src_rel)
    if not os.path.isfile(full):
        print("faltando:", full, file=sys.stderr)
        sys.exit(1)
    arc = arc or src_rel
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
    add_file(entries, seen, "manifest")
    add_file(entries, seen, "source/main.brs")
    add_file(entries, seen, "components/FruitNinjaErrorScene.xml")
    add_file(entries, seen, "components/FruitNinjaErrorScene.brs")
    add_file(entries, seen, "bin/fruitninja_launcher", mode=0o755)
    add_file(entries, seen, "bin/fruit-ninja", mode=0o755)
    add_file(entries, seen, "bin/roku_display_helper", mode=0o755)
    add_file(entries, seen, "lib/libSDL2-2.0.so.0", mode=0o755)
    for n in ("icon_focus_fhd.png", "icon_focus_hd.png", "icon_focus_sd.png",
              "splash_fhd.png", "splash_hd.png", "splash_sd.png"):
        add_file(entries, seen, "images/" + n)
    add_tree(entries, seen, "libDfb",
             lambda rel, f: 0o755 if (f.endswith(".so") or ".so." in f) else 0o644)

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
