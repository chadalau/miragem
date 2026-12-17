#!/usr/bin/env python3
"""Empacota o app Doom NDK (canal dev) em doom_dev.zip."""
import hashlib
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "doom_dev.zip")

FILES = [
    ("manifest", 0o644),
    ("source/main.brs", 0o644),
    ("components/DoomScene.xml", 0o644),
    ("components/DoomScene.brs", 0o644),
    ("components/DoomNdkTask.xml", 0o644),
    ("components/DoomNdkTask.brs", 0o644),
    ("bin/doom_ndk", 0o755),
    ("bin/roku_input_helper", 0o755),
    ("doom1.wad", 0o644),
]


def main():
    entries = list(FILES)
    # doom1.wad vem de assets/doom1.wad e vai para a raiz do pkg
    # (caminho /pkg_/doom1.wad no chroot NDK)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel, mode in entries:
            full = os.path.join(HERE, rel)
            if rel == "doom1.wad":
                full = os.path.join(HERE, "assets", "doom1.wad")
            if not os.path.exists(full):
                print("faltando:", full, file=sys.stderr)
                sys.exit(1)
            data = open(full, "rb").read()
            zi = zipfile.ZipInfo(rel, date_time=(2026, 12, 16, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((0o100000 | mode) << 16)
            zf.writestr(zi, data)
    data = open(OUT, "rb").read()
    print("zip", OUT, len(data), hashlib.md5(data).hexdigest())


if __name__ == "__main__":
    main()
