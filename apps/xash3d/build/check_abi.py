#!/usr/bin/env python3
"""Check ARM ELF files for missing versioned symbols against the Roku glibc 2.38 libs.

Usage: python3 check_abi.py <elf> [<elf> ...]
Env:   TARGET_GLIBC_ROOT (default: /tmp/opencode/glibc-arm)
"""
import os
import re
import subprocess
import sys

target = os.environ.get("TARGET_GLIBC_ROOT", "/tmp/opencode/glibc-arm")


def parse(path):
    out = subprocess.run(["readelf", "--wide", "-Ws", path], capture_output=True, text=True).stdout
    und = []
    defined = set()
    for line in out.splitlines():
        parts = line.split()
        if "UND" in parts:
            i = parts.index("UND")
            if i + 1 < len(parts):
                und.append(parts[i + 1])
        else:
            for tok in parts:
                if "@" in tok and not tok.startswith("@"):
                    defined.add(tok)
                    break
    return und, defined


defs = set()
for d in (target + "/lib", target + "/usr/lib"):
    if not os.path.isdir(d):
        continue
    for f in os.listdir(d):
        p = os.path.join(d, f)
        if os.path.isfile(p) and (".so" in f or f.startswith("ld-")):
            try:
                _, dfn = parse(p)
                defs |= dfn
            except Exception:
                pass
norm = set()
for s in defs:
    norm.add(s.replace("@@", "@"))
    if "@" in s:
        norm.add(s.split("@")[0])

rc = 0
for path in sys.argv[1:]:
    print("==", path)
    und, _ = parse(path)
    miss = []
    vers = set()
    for s in und:
        if "@" in s:
            name, v = s.split("@", 1)
            vers.add(v)
            if s not in norm and norm and name not in norm:
                miss.append(s)
    print(" versions used:", ", ".join(sorted(vers)))
    print(" missing:", miss, "count", len(miss))
    flag = []
    for s in und:
        if "@GLIBC_" in s:
            try:
                ver = tuple(int(x) for x in s.split("@GLIBC_")[1].split(".")[:2])
                if ver > (2, 38):
                    flag.append(s)
            except ValueError:
                pass
    print(" GLIBC>2.38:", flag)
    cxxver = sorted({s.split("@", 1)[1] for s in und if "@GLIBCXX_" in s or "@CXXABI_" in s})
    print(" CXX versions:", cxxver)
    if miss or flag:
        rc = 1
sys.exit(rc)
