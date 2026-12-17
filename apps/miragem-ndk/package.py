#!/usr/bin/env python3
"""package.py - empacota o app Miragem NDK em dist/miragem-ndk.zip.

Inclui:
  - manifest, source/main.brs, components/MiragemErrorScene.* (deste app);
  - bin/miragem_ndk (precisa existir; rode native/build_native.sh);
  - bin/miragem_display_helper + bin/roku_input_helper (reaproveitados do
    apps/doom-ndk/bin; o display helper e' o mesmo DirectFB 1.4 system=roku);
  - libDfb/** (do apps/doom-ndk/libDfb, copiado do pacote Ginga desta TV);
  - images/* e config.json (reaproveitados de apps/miragem-roku).

Nao usa a TV nem baixa nada da rede. Uso: python3 package.py
"""
import hashlib
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
DOOM = os.path.join(REPO, "apps", "doom-ndk")
ROKU_APP = os.path.join(REPO, "apps", "miragem-roku")
OUT_DIR = os.path.join(HERE, "dist")
OUT = os.path.join(OUT_DIR, "miragem-ndk.zip")


def die(msg):
    print("ERRO: " + msg, file=sys.stderr)
    sys.exit(1)


def main():
    native_bin = os.path.join(HERE, "bin", "miragem_ndk")
    if not os.path.isfile(native_bin):
        die("bin/miragem_ndk ausente; rode: bash native/build_native.sh")
    display_helper = os.path.join(DOOM, "bin", "doom_display_helper")
    input_helper = os.path.join(DOOM, "bin", "roku_input_helper")
    libdfb = os.path.join(DOOM, "libDfb")
    if not os.path.isfile(display_helper):
        die("helper ausente: " + display_helper)
    if not os.path.isfile(input_helper):
        die("helper ausente: " + input_helper)
    if not os.path.isdir(libdfb):
        die("libDfb ausente: " + libdfb)

    # (arquivo_fonte, caminho_no_zip, modo)
    entries = [
        (os.path.join(HERE, "manifest"), "manifest", 0o644),
        (os.path.join(HERE, "source", "main.brs"), "source/main.brs", 0o644),
        (os.path.join(HERE, "components", "MiragemErrorScene.xml"),
         "components/MiragemErrorScene.xml", 0o644),
        (os.path.join(HERE, "components", "MiragemErrorScene.brs"),
         "components/MiragemErrorScene.brs", 0o644),
        (native_bin, "bin/miragem_ndk", 0o755),
        (display_helper, "bin/miragem_display_helper", 0o755),
        (input_helper, "bin/roku_input_helper", 0o755),
    ]

    for name in ("icon_focus_fhd.png", "icon_focus_hd.png", "icon_focus_sd.png",
                 "splash_fhd.png", "splash_hd.png"):
        src = os.path.join(ROKU_APP, "images", name)
        if os.path.isfile(src):
            entries.append((src, "images/" + name, 0o644))
    if not any(arc.startswith("images/") for _, arc, _ in entries):
        die("imagens ausentes em apps/miragem-roku/images")

    config = os.path.join(ROKU_APP, "config.json")
    if os.path.isfile(config):
        entries.append((config, "config.json", 0o644))

    for root, dirs, files in os.walk(libdfb):
        dirs.sort()
        files.sort()
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, DOOM)  # libDfb/...
            mode = 0o755 if (f.endswith(".so") or ".so." in f) else 0o644
            entries.append((full, rel, mode))

    for src, arc, _ in entries:
        if not os.path.isfile(src):
            die("arquivo ausente: %s (%s)" % (src, arc))

    os.makedirs(OUT_DIR, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for src, arc, mode in entries:
            data = open(src, "rb").read()
            zi = zipfile.ZipInfo(arc, date_time=(2026, 12, 17, 16, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((0o100000 | mode) << 16)
            zf.writestr(zi, data)

    size = os.path.getsize(OUT)
    md5 = hashlib.md5(open(OUT, "rb").read()).hexdigest()
    print("ok %s %d bytes md5=%s (%d arquivos)" % (OUT, size, md5, len(entries)))


if __name__ == "__main__":
    main()
