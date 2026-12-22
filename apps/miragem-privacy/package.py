#!/usr/bin/env python3
"""package.py - empacota o app Miragem Privacy (BrightScript/SceneGraph) em
dist/miragem-privacy.zip, com o agente root tools/privacy.sh embutido em
data/privacy.sh.

Uso:
  python3 apps/miragem-privacy/package.py [--out ZIP] [--store]

Sem rede, sem TV, sem binarios nativos: o app chama o manager local
(/api/tweaks/run) que executa data/privacy.sh como root.
"""
import argparse
import hashlib
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
DEFAULT_OUT = os.path.join(HERE, "dist", "miragem-privacy.zip")
STORE_PKG = os.path.join(REPO, "store", "packages", "miragem-privacy.zip")
ROOT_SCRIPT = os.path.join(REPO, "tools", "privacy.sh")


def collect():
    entries = []
    entries.append((os.path.join(HERE, "manifest"), "manifest", 0o644))
    entries.append((os.path.join(HERE, "source", "main.brs"), "source/main.brs", 0o644))
    for n in ("PrivacyScene.xml", "PrivacyScene.brs", "PrivacyTask.xml", "PrivacyTask.brs"):
        entries.append((os.path.join(HERE, "components", n), "components/" + n, 0o644))
    imgs = os.path.join(HERE, "images")
    for n in sorted(os.listdir(imgs)):
        if n.endswith(".png"):
            entries.append((os.path.join(imgs, n), "images/" + n, 0o644))
    entries.append((ROOT_SCRIPT, "data/privacy.sh", 0o644))
    for src, arc, _ in entries:
        if not os.path.isfile(src):
            raise SystemExit("arquivo ausente: %s (%s)" % (src, arc))
    return entries


def build(out, store_copy=False):
    entries = collect()
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for src, arc, mode in entries:
            data = open(src, "rb").read()
            zi = zipfile.ZipInfo(arc, date_time=(2026, 12, 22, 18, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((0o100000 | mode) << 16)
            zf.writestr(zi, data)
    raw = open(out, "rb").read()
    md5 = hashlib.md5(raw).hexdigest()
    sha = hashlib.sha256(raw).hexdigest()
    print("ok %s %d bytes md5=%s sha256=%s (%d arquivos)" % (out, len(raw), md5, sha, len(entries)))
    if store_copy:
        os.makedirs(os.path.dirname(STORE_PKG), exist_ok=True)
        with open(STORE_PKG, "wb") as f:
            f.write(raw)
        print("store %s %d bytes md5=%s" % (STORE_PKG, len(raw), md5))
    return md5, sha, len(raw)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--store", action="store_true", help="copia tambem para store/packages/miragem-privacy.zip")
    a = ap.parse_args()
    build(a.out, a.store)


if __name__ == "__main__":
    main()
