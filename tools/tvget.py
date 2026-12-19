#!/usr/bin/env python3
"""tvget.py - baixa arquivo da TV para o PC (SCP/SFTP por padrao; fallback 2323).

Uso: ROKU_HOST=192.168.1.100 python3 tools/tvget.py /tmp/remoto caminho_local
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import tvtransport


def main():
    if len(sys.argv) < 3:
        sys.stderr.write("uso: tvget.py <remoto> <local>\n")
        return 2
    remote, local = sys.argv[1], sys.argv[2]
    out, rc = tvtransport.get(remote, local)
    if out:
        sys.stdout.write(out if out.endswith("\n") else out + "\n")
    return rc


if __name__ == "__main__":
    sys.exit(main())
