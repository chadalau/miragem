#!/usr/bin/env python3
"""Testa a logica shell de privacy_boot_autostart dos after_root (novo+legacy)
em rootfs fake: config allowlist, fail-closed, migracao legado e staging.
O ELF ARM e copiado de tools/miragem-privacy.arm; a execucao e substituida por
um stub no teste (a execucao real e validada na TV)."""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
ARM_ELF = REPO / "tools" / "miragem-privacy.arm"


def extract_block(path):
    s = path.read_text()
    a = s.index("# --- Miragem Privacy ELF")
    b = s.index("privacy_boot_autostart || true", a)
    return s[a:b]


def run_shell(td, block, script):
    root = Path(td) / "root"
    for d in ["nvram/miragem/bin", "nvram/miragem/apps", "nvram/miragem/privacy",
              "tmp/appx", "tmp/miragem/privacy", "proc/sys/kernel/grsecurity"]:
        (root / d).mkdir(parents=True, exist_ok=True)
    # substitui caminhos absolutos para o rootfs fake e owner esperado pelo uid do teste
    test_block = block
    for p in ["/nvram/", "/tmp/", "/proc/"]:
        test_block = test_block.replace(p, "@ROOT@" + p)
    test_block = test_block.replace("@ROOT@", str(root))
    # a linha canonica da allowlist permanece /nvram/... dentro do arquivo
    test_block = test_block.replace("miragemprivacy:" + str(root) + "/nvram/", "miragemprivacy:/nvram/")
    uid = os.getuid()
    gid = os.getgid()
    test_block = test_block.replace("stat -c '%u:%g:%a'", "stat -c '%u:%g:%a'")  # keep
    # Ajusta apenas a comparacao de owner esperado (host nao e root)
    test_block = test_block.replace('" = "0:0:755"', '" = "%d:%d:755"' % (uid, gid))
    test_block = test_block.replace('" = "0:0:644"', '" = "%d:%d:644"' % (uid, gid))
    # chown/chmod 0:0 falhariam como usuario comum: ignora no harness
    test_block = test_block.replace("chown 0:0 ", "true ")
    full = """#!/bin/sh
set -u
APPX=%s
LOG=%s
log() { printf '%%s\\n' "$*" >> "$LOG"; }
%s
privacy_run_elf() { privacy_log "WOULD_RUN mode=$1"; return 0; }
%s
""" % (root / "tmp/appx", root / "tmp/log.txt", test_block, script)
    p = Path(td) / "test.sh"
    p.write_text(full)
    r = subprocess.run(["sh", str(p)], capture_output=True, text=True)
    log = (root / "tmp/log.txt").read_text() if (root / "tmp/log.txt").exists() else ""
    return r, root, log


def main():
    block_new = extract_block(REPO / "tools/roku_after_root.sh")
    block_legacy = extract_block(REPO / "tools/legacy_h536x/roku_after_root.sh")
    assert "privacy_boot_autostart" in block_new and "privacy_boot_autostart" in block_legacy
    # both blocks functional equivalence (same privacy core, SR_OK check)
    for name, block in [("new", block_new), ("legacy", block_legacy)]:
        if name == "new":
            assert '${SR_OK:-0}' in block
        with tempfile.TemporaryDirectory(prefix="privboot-") as td:
            r, root, log = run_shell(td, block, "SR_OK=1; privacy_boot_autostart; echo DONE")
            assert r.returncode == 0 and "DONE" in r.stdout, (name, r.stderr)
            # sem binario: skip sem executar
            assert "WOULD_RUN" not in log
            # stage ELF valido e config valido -> WOULD_RUN mode=config
            shutil.copyfile(ARM_ELF, root / "tmp/appx/miragem-privacy")
            os.chmod(root / "tmp/appx/miragem-privacy", 0o755)
            conf = root / "nvram/miragem/autostart.conf"
            conf.write_text("# c\nmiragemprivacy:/nvram/miragem/bin/miragem-privacy\n")
            os.chmod(conf, 0o644)
            (root / "tmp/log.txt").write_text("")
            r, root, log = run_shell(td, block, "SR_OK=1; privacy_boot_autostart; echo DONE")
            assert r.returncode == 0, (name, r.stderr)
            assert "WOULD_RUN mode=config" in log, (name, log)
            assert (root / "nvram/miragem/bin/miragem-privacy").exists()
            # config invalida -> fail-closed mesmo com binario valido
            conf.write_text("miragemprivacy:/bin/sh\n")
            (root / "tmp/log.txt").write_text("")
            r, root, log = run_shell(td, block, "SR_OK=1; privacy_boot_autostart; echo DONE")
            assert "WOULD_RUN" not in log and "fail-closed" in log, (name, log)
            # config ausente + legado habilitado -> WOULD_RUN mode=legacy
            conf.unlink()
            (root / "nvram/miragem/apps/privacy.meta").write_text("enabled=1\n")
            (root / "nvram/miragem/privacy/enabled").write_text("1\n")
            (root / "tmp/log.txt").write_text("")
            r, root, log = run_shell(td, block, "SR_OK=1; privacy_boot_autostart; echo DONE")
            assert "WOULD_RUN mode=legacy" in log, (name, log)
            # config existente desabilitada vence legado
            conf.write_text("# disabled\n")
            (root / "tmp/log.txt").write_text("")
            r, root, log = run_shell(td, block, "SR_OK=1; privacy_boot_autostart; echo DONE")
            assert "WOULD_RUN" not in log, (name, log)
            # SR_OK=0 -> nunca executa
            conf.write_text("miragemprivacy:/nvram/miragem/bin/miragem-privacy\n")
            (root / "tmp/log.txt").write_text("")
            r, root, log = run_shell(td, block, "SR_OK=0; privacy_boot_autostart; echo DONE")
            assert "WOULD_RUN" not in log, (name, log)
        print("ok boot", name)
    print("OK: privacy boot shell logic tests passed")


if __name__ == "__main__":
    main()
