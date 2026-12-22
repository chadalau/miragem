#!/usr/bin/env python3
"""build_privacy_app.py - wrapper de build do app Miragem Privacy.

Uso: python3 tools/build_privacy_app.py [--out ZIP] [--store]
Empacota apps/miragem-privacy/dist/miragem-privacy.zip com tools/privacy.sh
embutido em data/privacy.sh (sem rede/TV/build nativo).
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, "apps", "miragem-privacy"))
import package as priv_pkg  # noqa: E402

if __name__ == "__main__":
    priv_pkg.main()
