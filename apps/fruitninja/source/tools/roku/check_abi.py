#!/usr/bin/env python3
"""Verify Roku soft-float ABI / glibc 2.38 / symbol closure for Fruit Ninja ELFs.

Adapted from miragem-repo/apps/roku-sdl2/tools/check_abi.py and
ports/xash3d/check_abi.py. Fails (rc=1) if:
  - ELF32 ARM e_flags has EF_ARM_ABI_FLOAT_HARD (0x400) or lacks soft-float
    0x200 (Roku expects e_flags 0x5000200);
  - an executable's PT_INTERP is not /lib/ld-linux.so.3;
  - a versioned symbol needs GLIBC > 2.38, GLIBCXX > 3.4.33 or CXXABI > 1.3.15;
  - a needed version does not exist in the TV libs;
  - an undefined symbol is not provided by the TV libs + SDL2 Roku + libmali.

Usage: python3 tools/roku/check_abi.py <elf> [<elf> ...]
Env:
  TARGET_GLIBC_ROOT  default /tmp/opencode/glibc-arm
  ROKU_SDL2_LIB_DIR  default <repo>/../../miragem-repo/apps/roku-sdl2/lib
  ROKU_GL_LIB_DIR    default <repo>/../../gfx-dump
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(os.path.dirname(HERE))
target = os.environ.get("TARGET_GLIBC_ROOT", "/tmp/opencode/glibc-arm")
sdl2_lib_dir = os.environ.get(
    "ROKU_SDL2_LIB_DIR",
    os.path.join(PROJECT, "..", "..", "miragem-repo", "apps", "roku-sdl2", "lib"))
gl_lib_dir = os.environ.get(
    "ROKU_GL_LIB_DIR", os.path.join(PROJECT, "..", "..", "gfx-dump"))
READELF = os.environ.get("READELF", "readelf")
ENV = dict(os.environ)
ENV["LC_ALL"] = "C"


def run(args):
    return subprocess.run(args, capture_output=True, text=True, env=ENV).stdout


def parse_syms(path):
    out = run([READELF, "--wide", "-Ws", path])
    und = set()
    defined = set()
    for line in out.splitlines():
        parts = line.split()
        if "UND" in parts:
            i = parts.index("UND")
            if i + 1 < len(parts):
                und.add(parts[i + 1].split("@")[0])
        else:
            for tok in reversed(parts):
                if re.match(r"^[A-Za-z_.$][A-Za-z0-9_.$@]*$", tok):
                    defined.add(tok.split("@")[0])
                    break
    return und, defined


def parse_verneed(path):
    out = run([READELF, "-V", path])
    req = []
    in_need = False
    cur_file = None
    for line in out.splitlines():
        if "Version needs section" in line:
            in_need = True
            continue
        if in_need and line.startswith("Version definition section"):
            break
        if not in_need:
            continue
        m = re.search(r"File:\s*(\S+)", line)
        if m:
            cur_file = m.group(1)
            continue
        m = re.search(r"Name:\s*(\S+)", line)
        if m and cur_file:
            req.append((cur_file, m.group(1)))
    return req


def parse_verdef(path):
    out = run([READELF, "-V", path])
    names = set()
    for line in out.splitlines():
        if line.startswith("Version definition section"):
            continue
        m = re.search(r"Name:\s*(\S+)", line)
        if m:
            names.add(m.group(1))
    return names


def collect_libs():
    defined = set()
    versions = {}
    tv_dirs = [target + "/lib", target + "/usr/lib"]
    extra_dirs = [sdl2_lib_dir, gl_lib_dir]
    for d in tv_dirs:
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            p = os.path.join(d, f)
            if not os.path.isfile(p) or not (".so" in f or f.startswith("ld-")):
                continue
            if os.path.islink(p):
                continue
            try:
                _, dfn = parse_syms(p)
                defined |= dfn
                vd = parse_verdef(p)
                if vd:
                    versions.setdefault(f, set()).update(vd)
                    versions.setdefault(f.split(".so")[0] + ".so", set()).update(vd)
            except Exception:
                pass
    for d in extra_dirs:
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            p = os.path.join(d, f)
            if not os.path.isfile(p) or os.path.islink(p):
                continue
            if not (".so" in f or f.endswith(".a")):
                continue
            if f.startswith("libSDL2.so") or f == "libSDL2.a":
                pass  # symbols are still valid definitions
            try:
                _, dfn = parse_syms(p)
                defined |= dfn
            except Exception:
                pass
    return defined, versions


def check_elf(path, defs, vers_map):
    ok = True
    print("==", path)
    hdr = run([READELF, "-h", path])
    m = re.search(r"Flags:\s*(0x[0-9a-fA-F]+)", hdr)
    flags = int(m.group(1), 16) if m else 0
    soft_hard = (flags & 0x400) == 0
    soft_bit = (flags & 0x200) != 0
    print(" e_flags=0x%x (%s)" % (
        flags,
        "soft-float/softfp OK" if (soft_hard and soft_bit)
        else "HARD-FLOAT rejeitado pelo ld-linux do Roku" if not soft_hard
        else "soft-float flag 0x200 ausente"))
    if not soft_hard or not soft_bit:
        ok = False

    ph = run([READELF, "-l", path])
    mi = re.search(r"Requesting program interpreter:\s*([^\]]+)\]", ph)
    if mi:
        interp = mi.group(1).strip()
        print(" interpreter:", interp)
        if interp != "/lib/ld-linux.so.3":
            ok = False

    dyn = run([READELF, "-d", path])
    needed = re.findall(r"Shared library: \[([^\]]+)\]", dyn)
    print(" NEEDED:", ", ".join(needed) if needed else "(none)")
    rpaths = re.findall(r"(?:RPATH|RUNPATH).*\[([^\]]+)\]", dyn)
    if rpaths:
        print(" RPATH/RUNPATH:", ", ".join(rpaths))

    und, _ = parse_syms(path)
    req = parse_verneed(path)
    vers = sorted({v for _, v in req})
    print(" versions needed:", ", ".join(vers) if vers else "(none)")
    high = []
    for v in vers:
        mm = re.match(r"GLIBC_(\d+)\.(\d+)$", v)
        if mm and (int(mm.group(1)), int(mm.group(2))) > (2, 38):
            high.append(v)
        mm = re.match(r"GLIBCXX_(\d+)\.(\d+)\.(\d+)$", v)
        if mm and tuple(int(x) for x in mm.groups()) > (3, 4, 33):
            high.append(v)
        mm = re.match(r"CXXABI_(\d+)\.(\d+)\.(\d+)$", v)
        # TV libstdc++.so.6 (glibc-arm) defines CXXABI up to 1.3.15.
        if mm and tuple(int(x) for x in mm.groups()) > (1, 3, 15):
            high.append(v)
    missing_vers = []
    for f, v in req:
        cand = vers_map.get(f) or vers_map.get(f.split(".so")[0] + ".so")
        if cand is not None and v not in cand:
            missing_vers.append((f, v))
    weak_ignored = {
        "_ITM_deregisterTMCloneTable", "_ITM_registerTMCloneTable",
        "__gmon_start__", "_Jv_RegisterClasses",
    }
    missing_syms = sorted(s for s in und if s and s not in defs and s not in weak_ignored)
    print(" missing symbols:", missing_syms[:20], "count", len(missing_syms))
    print(" too-new versions:", sorted(set(high)), "missing versions:", missing_vers[:10])
    if high or missing_vers or missing_syms:
        ok = False
    return ok


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    defs, vers_map = collect_libs()
    all_ok = True
    for p in sys.argv[1:]:
        all_ok = check_elf(p, defs, vers_map) and all_ok
    print("ABI_CHECK", "OK" if all_ok else "FAIL")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
