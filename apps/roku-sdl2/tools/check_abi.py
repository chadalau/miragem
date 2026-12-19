#!/usr/bin/env python3
"""Verifica ABI soft-float / glibc 2.38 dos ELFs da SDL2 Roku.

Uso: python3 tools/check_abi.py <elf> [<elf> ...]
Env: TARGET_GLIBC_ROOT (default /tmp/opencode/glibc-arm)

Falha (rc=1) se:
  - o ELF ELF32 ARM tiver e_flags com EF_ARM_ABI_FLOAT_HARD (0x400);
  - algum simbolo versionado exigir GLIBC > 2.38 (ou GLIBCXX > 3.4.33/CXXABI > 1.3.9);
  - algum simbolo indefinido (UND) nao existir nas libs da TV;
  - alguma versao exigida (ex.: GLIBC_2.38) nao existir nas libs da TV.
"""
import os
import re
import subprocess
import sys

target = os.environ.get("TARGET_GLIBC_ROOT", "/tmp/opencode/glibc-arm")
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
            # Num: Value Size Type Bind Vis Ndx Name
            for tok in reversed(parts):
                if re.match(r"^[A-Za-z_.$][A-Za-z0-9_.$@]*$", tok):
                    defined.add(tok.split("@")[0])
                    break
    return und, defined


def parse_verneed(path):
    """Retorna ([(file, version)], {all version names required})."""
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


def collect_tv():
    defined = set()
    versions = {}  # soname-ish basename -> set of version names
    app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    dirs = [target + "/lib", target + "/usr/lib", app + "/lib", app + "/libDfb"]
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            p = os.path.join(d, f)
            if not os.path.isfile(p) or not (".so" in f or f.startswith("ld-")):
                continue
            if os.path.islink(p):
                continue
            if d in (app + "/lib", app + "/libDfb") and f.startswith("libSDL2.so"):
                continue
            try:
                _, dfn = parse_syms(p)
                if d in (app + "/lib", app + "/libDfb"):
                    defined |= dfn
                    continue
                defined |= dfn
                vd = parse_verdef(p)
                if vd:
                    versions.setdefault(f, set()).update(vd)
                    base = f.split(".so")[0] + ".so"
                    versions.setdefault(base, set()).update(vd)
            except Exception:
                pass
    return defined, versions


def check_elf(path, tv_defs, tv_vers):
    ok = True
    print("==", path)
    hdr = run([READELF, "-h", path])
    m = re.search(r"Flags:\s*(0x[0-9a-fA-F]+)", hdr)
    flags = int(m.group(1), 16) if m else 0
    soft = (flags & 0x400) == 0
    print(" e_flags=0x%x (%s)" % (flags, "soft-float/softfp OK" if soft else "HARD-FLOAT rejeitado pelo ld-linux do Roku"))
    if not soft:
        ok = False
    dyn = run([READELF, "-d", path])
    needed = re.findall(r"Shared library: \[([^\]]+)\]", dyn)
    print(" NEEDED:", ", ".join(needed) if needed else "(nenhum)")
    und, _ = parse_syms(path)
    req = parse_verneed(path)
    vers = sorted({v for _, v in req})
    print(" versions needed:", ", ".join(vers) if vers else "(nenhum)")
    high = []
    for v in vers:
        mm = re.match(r"GLIBC_(\d+)\.(\d+)$", v)
        if mm and (int(mm.group(1)), int(mm.group(2))) > (2, 38):
            high.append(v)
        mm = re.match(r"GLIBCXX_(\d+)\.(\d+)\.(\d+)$", v)
        if mm and tuple(int(x) for x in mm.groups()) > (3, 4, 33):
            high.append(v)
        mm = re.match(r"CXXABI_(\d+)\.(\d+)\.(\d+)$", v)
        if mm and tuple(int(x) for x in mm.groups()) > (1, 3, 9):
            high.append(v)
    missing_vers = []
    for f, v in req:
        cand = tv_vers.get(f) or tv_vers.get(f.split(".so")[0] + ".so")
        if cand is not None and v not in cand:
            missing_vers.append((f, v))
    weak_ignored = {"_ITM_deregisterTMCloneTable", "_ITM_registerTMCloneTable", "__gmon_start__", "_Jv_RegisterClasses"}
    missing_syms = sorted(s for s in und if s and s not in tv_defs and s not in weak_ignored)
    print(" missing symbols:", missing_syms[:20], "count", len(missing_syms))
    print(" too-new versions:", sorted(set(high)), "missing versions:", missing_vers[:10])
    if high or missing_vers or missing_syms:
        ok = False
    return ok


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    tv_defs, tv_vers = collect_tv()
    all_ok = True
    for p in sys.argv[1:]:
        all_ok = check_elf(p, tv_defs, tv_vers) and all_ok
    print("ABI_CHECK", "OK" if all_ok else "FAIL")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
