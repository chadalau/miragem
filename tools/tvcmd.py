#!/usr/bin/env python3
"""tvcmd.py - roda um comando na TV (SSH por padrao; fallback legado 2222).

Uso: ROKU_HOST=192.168.1.100 python3 tools/tvcmd.py "id; uname -a"
     ROKU_TRANSPORT=ssh|raw  forca o transporte
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import tvtransport


def main():
    if len(sys.argv) < 2:
        sys.stderr.write("uso: tvcmd.py <comando>\n")
        return 2
    cmd = " ".join(sys.argv[1:]).rstrip("\r\n \t")
    timeout = float(os.environ.get("ROKU_CMD_TIMEOUT", "60") or 60)
    out, rc = tvtransport.run(cmd, timeout=timeout)
    sys.stdout.write(out)
    if out and not out.endswith("\n"):
        sys.stdout.write("\n")
    sys.stdout.flush()
    return rc


if __name__ == "__main__":
    sys.exit(main())
