#!/usr/bin/env python3
"""Host/fake-rootfs tests for the Miragem Privacy ELF.

Builds a host binary with -DPRIVACY_TEST_BUILD, creates a fake root with fake
busybox/linkdbedit/iptables/ip6tables and validates config/allowlist, status
JSON, LinkDB backup/restore, hosts/DNS and firewall degradation (15.0.4 vs
15.3.4) without touching the real TV or host system.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
ARM_ELF = REPO / "tools" / "miragem-privacy.arm"
HOST_BIN = Path("/tmp/opencode/miragem-privacy-host-test")

FAKE_BUSYBOX = r'''#!/usr/bin/env python3
import os, sys
root = os.environ["FAKE_ROOT"]
mi = os.path.join(root, "proc/self/mountinfo")
os.makedirs(os.path.dirname(mi), exist_ok=True)
args = sys.argv[1:]
if len(args) >= 3 and args[0] == "mount" and args[1] == "--bind":
    src, dst = args[2], args[3]
    if "nvram-real" in dst:
        ft, source = "yaffs", "/dev/mtdblock3"
    elif "/privacy/hosts" in src:
        ft, source = "tmpfs", src
    else:
        ft, source = "ext4", src
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if not os.path.isdir(dst):
        os.makedirs(dst, exist_ok=True)
    line = "10 1 0:1 / %s rw - %s %s rw\n" % (dst, ft, source)
    with open(mi, "a") as f:
        f.write(line)
    sys.exit(0)
if args and args[0] == "umount":
    dst = args[-1]
    lines = open(mi).read().splitlines() if os.path.exists(mi) else []
    out = []
    for ln in lines:
        tok = ln.split()
        if len(tok) > 4 and tok[4] == dst:
            continue
        out.append(ln)
    with open(mi, "w") as f:
        if out:
            f.write("\n".join(out) + "\n")
    sys.exit(0)
sys.exit(0)
'''

FAKE_LINKDB = r'''#!/usr/bin/env python3
import os, sys
path = sys.argv[1]
op = sys.argv[2]
key = sys.argv[3]
vals = {}
order = []
if os.path.exists(path):
    for ln in open(path).read().splitlines():
        if "=" in ln:
            k, v = ln.split("=", 1)
            vals[k] = v
            if k not in order:
                order.append(k)
if op == "-g":
    if key in vals:
        print(vals[key])
    sys.exit(0)
if op == "-s":
    val = sys.argv[4] if len(sys.argv) > 4 else ""
    if key not in vals:
        order.append(key)
    vals[key] = val
elif op == "-u":
    vals.pop(key, None)
    order = [k for k in order if k != key]
else:
    sys.exit(2)
with open(path, "w") as f:
    for k in order:
        if k in vals:
            f.write("%s=%s\n" % (k, vals[k]))
sys.exit(0)
'''

FAKE_IPT = r'''#!/usr/bin/env python3
import os, sys
root = os.environ["FAKE_ROOT"]
bname = os.path.basename(sys.argv[0])
st = os.path.join(root, "tmp", "fake-ipt", bname)
os.makedirs(os.path.join(st, "chains"), exist_ok=True)
chains = os.path.join(st, "chains")
jumps = os.path.join(st, "jumps")
if os.path.exists(os.path.join(st, "no_family")):
    sys.exit(1)
args = sys.argv[1:]
def cap(name):
    return os.path.exists(os.path.join(st, name))
def read_jumps():
    return open(jumps).read().splitlines() if os.path.exists(jumps) else []
def write_jumps(v):
    open(jumps, "w").write("\n".join(v) + ("\n" if v else ""))
if len(args) >= 3 and args[0] == "-t" and args[1] == "filter" and args[2] == "-L":
    sys.exit(0)
if not args:
    sys.exit(2)
op = args[0]
if op == "-N":
    ch = args[1]
    p = os.path.join(chains, ch)
    if not os.path.exists(p):
        open(p, "w").close()
    sys.exit(0)
if op == "-S":
    ch = args[1]
    p = os.path.join(chains, ch)
    if not os.path.exists(p):
        sys.exit(1)
    print("-N " + ch)
    for ln in open(p).read().splitlines():
        if ln:
            print("-A " + ch + " " + ln)
    sys.exit(0)
if op == "-F":
    open(os.path.join(chains, args[1]), "w").close()
    sys.exit(0)
if op == "-X":
    try:
        os.remove(os.path.join(chains, args[1]))
    except FileNotFoundError:
        pass
    sys.exit(0)
if op == "-A":
    ch = args[1]
    rest = args[2:]
    s = " ".join(rest)
    if "-m string" in s and not cap("cap_string"):
        sys.exit(1)
    if "REJECT" in s and not cap("cap_reject"):
        sys.exit(1)
    with open(os.path.join(chains, ch), "a") as f:
        f.write(s + "\n")
    sys.exit(0)
if op == "-C":
    # -C OUTPUT -j chain
    if args[1] == "OUTPUT" and len(args) >= 4 and args[2] == "-j":
        sys.exit(0 if args[3] in read_jumps() else 1)
    sys.exit(1)
if op == "-I":
    # -I OUTPUT 1 -j chain
    if args[1] == "OUTPUT" and len(args) >= 5 and args[2] == "1" and args[3] == "-j":
        j = read_jumps()
        if args[4] not in j:
            j.insert(0, args[4])
        write_jumps(j)
        sys.exit(0)
    sys.exit(1)
if op == "-D":
    if args[1] == "OUTPUT" and len(args) >= 4 and args[2] == "-j":
        j = read_jumps()
        if args[3] in j:
            j.remove(args[3])
            write_jumps(j)
            sys.exit(0)
        sys.exit(1)
    sys.exit(1)
if op == "-L":
    ch = args[1]
    p = os.path.join(chains, ch)
    if not os.path.exists(p):
        sys.exit(1)
    print("Chain %s (0 references)" % ch)
    print("pkts bytes target prot opt in out source destination")
    for ln in open(p).read().splitlines():
        tok = ln.split()
        tgt = ""
        dest = "0.0.0.0/0"
        for i, t in enumerate(tok):
            if t == "-j" and i + 1 < len(tok):
                tgt = tok[i + 1]
            if t == "-d" and i + 1 < len(tok):
                dest = tok[i + 1]
        print("0 0 %s all -- * * 0.0.0.0/0 %s" % (tgt, dest))
    sys.exit(0)
sys.exit(2)
'''

LINKDB_KEYS = [
    ("ACR/Enabled", "false"), ("ACR/Authorize", "false"),
    ("ACR/AutoSuggestEnabled", "false"), ("ACR/Backoff", "false"),
    ("ACR/DAI/Enabled", "false"), ("ACR/DAI/Authorize", "false"),
    ("AdIdTrackingDisabled", "true"), ("IsOptOutVoice", "true"),
    ("HbbTVDoNotTrack", "true"), ("Bluetooth/AutoUpdate", "false"),
    ("Bluetooth/AuxDataAutoUpdate", "false"),
]


class Env:
    def __init__(self, tmp):
        self.root = Path(tmp) / "root"
        self.root.mkdir()
        for d in ["bin", "nvram/miragem/bin", "nvram/miragem/apps",
                  "nvram/miragem/privacy/backup",
                  "proc/self", "proc/sys/kernel/grsecurity",
                  "proc/999999", "etc", "var/run/dnsmasq/etc",
                  "tmp/miragem/privacy", "tmp/fake-ipt", "bin", "tmp"]:
            (self.root / d).mkdir(parents=True, exist_ok=True)
        (self.root / "proc/999999/comm").write_text("dnsmasq\n")
        (self.root / "proc/sys/kernel/grsecurity/chroot_findtask").write_text("0\n")
        (self.root / "proc/sys/kernel/grsecurity/grsec_lock").write_text("0\n")
        (self.root / "proc/self/mountinfo").write_text("")
        self.write_exec("bin/busybox", FAKE_BUSYBOX)
        self.write_exec("bin/linkdbedit", FAKE_LINKDB)
        self.write_exec("bin/iptables", FAKE_IPT)
        self.write_exec("bin/ip6tables", FAKE_IPT)
        # real ARM ELF artifact as valid static binary
        if not ARM_ELF.exists():
            raise SystemExit("rode tools/privacy/build.sh antes (%s)" % ARM_ELF)
        shutil.copyfile(ARM_ELF, self.root / "nvram/miragem/bin/miragem-privacy")
        os.chmod(self.root / "nvram/miragem/bin/miragem-privacy", 0o755)
        # direct LinkDB real (no overlay)
        self.db = self.root / "nvram/system.conf.db"
        self.db.write_text("\n".join([
            "ACR/Enabled=", "ACR/Authorize=", "ACR/AutoSuggestEnabled=", "ACR/Backoff=",
            "ACR/DAI/Enabled=", "ACR/DAI/Authorize=", "AdIdTrackingDisabled=false",
            "IsOptOutVoice=", "HbbTVDoNotTrack=", "Bluetooth/AutoUpdate=true",
            "Bluetooth/AuxDataAutoUpdate=true"
        ]) + "\n")
        self.env = dict(os.environ)
        self.env["MIRAGEM_PRIVACY_TEST_ROOT"] = str(self.root)
        self.env["FAKE_ROOT"] = str(self.root)
        self.env["PATH"] = str(self.root / "bin") + ":/usr/bin:/bin"

    def write_exec(self, rel, content, mode=0o755):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        os.chmod(p, mode)

    def ipt_state(self, binname):
        st = self.root / "tmp/fake-ipt" / binname
        (st / "chains").mkdir(parents=True, exist_ok=True)
        return st

    def set_caps(self, binname, family=True, string=True, reject=True):
        st = self.ipt_state(binname)
        for name, ok in (("no_family", not family), ("cap_string", string), ("cap_reject", reject)):
            p = st / name
            if ok:
                p.write_text("1\n")
            elif p.exists():
                p.unlink()

    def run(self, *args, check=False):
        r = subprocess.run([str(HOST_BIN)] + list(args), env=self.env,
                           capture_output=True, text=True)
        if check and r.returncode != 0:
            raise AssertionError("rc=%s args=%s stderr=%s stdout=%s" % (r.returncode, args, r.stderr, r.stdout))
        return r

    def status(self):
        r = self.run("status", check=True)
        return json.loads(r.stdout)

    def set_config(self, text=None, mode=0o644):
        p = self.root / "nvram/miragem/autostart.conf"
        if text is None:
            if p.exists() or p.is_symlink():
                p.unlink()
            return p
        if p.is_symlink():
            p.unlink()
        p.write_text(text)
        os.chmod(p, mode)
        return p

    def mount_info(self):
        return (self.root / "proc/self/mountinfo").read_text()


def build_host():
    src = [str(HERE / "privacy_core.c"), str(HERE / "main.c")]
    cmd = ["gcc", "-std=c99", "-O2", "-Wall", "-Wextra", "-Wno-unused-parameter",
           "-DPRIVACY_TEST_BUILD", "-o", str(HOST_BIN)] + src
    subprocess.run(cmd, check=True)


def test_config(env: Env):
    valid = "# comment\nmiragemprivacy:/nvram/miragem/bin/miragem-privacy\n"
    # enabled
    env.set_config(valid)
    st = env.status()
    assert st["config"]["exists"] and st["config"]["valid"] and st["config"]["enabled"]
    assert st["config"]["binary_ok"] is True and st["boot_enabled"] is True and st["legacy"] is False
    assert st["implementation"] == "elf" and st["version"]
    # disabled (comment only)
    env.set_config("# disabled\n")
    st = env.status()
    assert st["config"]["exists"] and st["config"]["valid"] and not st["config"]["enabled"]
    assert st["boot_enabled"] is False and st["pref"] == "off"
    # absent config
    env.set_config(None)
    st = env.status()
    assert st["config"]["exists"] is False and not st["legacy"]
    # invalid lines / allowlist
    for bad in [
        "miragemprivacy:/bin/sh\n",
        "miragemprivacy:/nvram/miragem/bin/miragem-privacy; rm -rf /\n",
        "outro:/nvram/miragem/bin/miragem-privacy\n",
        "miragemprivacy:/nvram/miragem/bin/miragem-privacy\nmiragemprivacy:/nvram/miragem/bin/miragem-privacy\n",
        "miragemprivacy:../miragem-privacy\n",
    ]:
        env.set_config(bad)
        st = env.status()
        assert st["config"]["exists"] and not st["config"]["valid"] and not st["boot_enabled"], bad
        assert st["config"]["error"], bad
        assert not st["config"]["enabled"]
    # wrong mode
    env.set_config(valid, mode=0o666)
    st = env.status()
    assert not st["config"]["valid"] and "modo" in st["config"]["error"]
    # symlink config
    env.set_config(None)
    target = env.root / "nvram/miragem/real.conf"
    target.write_text(valid)
    os.chmod(target, 0o644)
    link = env.root / "nvram/miragem/autostart.conf"
    if link.exists():
        link.unlink()
    os.symlink(target, link)
    st = env.status()
    assert not st["config"]["valid"]
    link.unlink()
    # binary validation failures
    env.set_config(valid)
    bp = env.root / "nvram/miragem/bin/miragem-privacy"
    good = bp.read_bytes()
    os.chmod(bp, 0o777)
    st = env.status()
    assert not st["config"]["binary_ok"] and not st["boot_enabled"]
    os.chmod(bp, 0o755)
    bp.write_bytes(b"not an elf file" * 10)
    st = env.status()
    assert not st["config"]["binary_ok"] and not st["boot_enabled"]
    # dynamic ELF with PT_INTERP header
    hdr = bytearray(52 + 32)
    hdr[0:4] = b"\x7fELF"
    hdr[4] = 1; hdr[5] = 1; hdr[6] = 1
    hdr[16] = 2; hdr[17] = 0  # ET_EXEC
    hdr[18] = 40; hdr[19] = 0  # EM_ARM
    hdr[28] = 52  # phoff
    hdr[42] = 32; hdr[43] = 0
    hdr[44] = 1; hdr[45] = 0
    hdr[52] = 3  # PT_INTERP
    bp.write_bytes(bytes(hdr))
    os.chmod(bp, 0o755)
    st = env.status()
    assert not st["config"]["binary_ok"] and "dinamico" in st["config"]["error"]
    # restore real ARM binary
    bp.write_bytes(good); os.chmod(bp, 0o755)
    # legacy state: meta enabled + enabled=1, no config
    env.set_config(None)
    (env.root / "nvram/miragem/apps/privacy.meta").write_text("id=privacy\nenabled=1\n")
    (env.root / "nvram/miragem/privacy/enabled").write_text("1\n")
    st = env.status()
    assert st["config"]["exists"] is False and st["legacy"] is True and st["boot_enabled"] is True
    # config exists disabled -> config wins, legacy false
    env.set_config("# disabled\n")
    st = env.status()
    assert st["legacy"] is False and st["boot_enabled"] is False and st["pref"] == "off"
    # legacy meta disabled
    env.set_config(None)
    (env.root / "nvram/miragem/apps/privacy.meta").write_text("enabled=0\n")
    (env.root / "nvram/miragem/privacy/enabled").write_text("1\n")
    st = env.status()
    assert st["legacy"] is False and st["boot_enabled"] is False
    (env.root / "nvram/miragem/apps/privacy.meta").unlink()
    (env.root / "nvram/miragem/privacy/enabled").unlink()


def initial_db_lines(env):
    return env.db.read_text()

def db_norm(path):
    d = {}
    for ln in path.read_text().splitlines():
        if "=" in ln:
            k, v = ln.split("=", 1)
            if v != "":
                d[k] = v
    return d


def test_linkdb_and_firewall_1504(env: Env):
    env.set_caps("iptables", family=True, string=True, reject=True)
    env.set_caps("ip6tables", family=True, string=True, reject=True)
    env.set_config("miragemprivacy:/nvram/miragem/bin/miragem-privacy\n")
    orig = db_norm(env.db)
    r = env.run("apply", check=True)
    st = json.loads(r.stdout)
    assert st["applied"] is True and st["state"] == "active"
    assert st["limited"] is False and st["limitations"] == []
    assert st["firewall"]["v4"] and st["firewall"]["v6"]
    assert st["firewall"]["mode"] == "payload" and st["firewall"]["payload"] is True
    assert st["firewall"]["target"] == "reject"
    assert st["firewall"]["v4_supported"] and st["firewall"]["v6_supported"]
    # 38 v4 rules (1 sinkhole + 7 returns + 30 patterns) + 34 v6 (4 returns + 30) = 72
    assert st["firewall"]["rules"] == 72, st["firewall"]
    assert st["dns"]["system_hosts"] and st["dns"]["dnsmasq_hosts"] and st["dns"]["dnsmasq"]
    assert st["linkdb"]["ok"] and st["linkdb"]["matched"] == 11 and st["linkdb"]["total"] == 11
    assert st["linkdb"]["persisted"] and st["linkdb"]["real_access"]
    assert st["counts"] == {"domains": 16, "patterns": 10}
    assert len(st["domains"]) == 16
    # hosts content and chains content
    hosts = (env.root / "tmp/miragem/privacy/hosts").read_text()
    for d in st["domains"]:
        assert "127.0.0.2 " + d in hosts and "::1 " + d in hosts
    v4rules = (env.root / "tmp/fake-ipt/iptables/chains/MIRAGEM_PRIVACY").read_text()
    assert "REJECT" in v4rules and "-m string" in v4rules
    v6rules = (env.root / "tmp/fake-ipt/ip6tables/chains/MIRAGEM_PRIVACY6").read_text()
    assert "REJECT" in v6rules and "icmp6-port-unreachable" in v6rules
    # backup original values
    bp = env.root / "nvram/miragem/privacy/backup/linkdb.tsv"
    assert bp.exists()
    btxt = bp.read_text()
    assert "ACR/Enabled|" in btxt and "Bluetooth/AutoUpdate|true" in btxt
    bsum = btxt
    # LinkDB applied values
    db = env.db.read_text()
    for k, v in LINKDB_KEYS:
        assert "%s=%s" % (k, v) in db, k
    # idempotent
    r2 = env.run("apply", check=True)
    st2 = json.loads(r2.stdout)
    assert st2["firewall"]["rules"] == 72
    assert bp.read_text() == bsum
    # status does not leave alias/mounts
    st3 = env.status()
    assert "nvram-real" not in env.mount_info()
    # restore
    r = env.run("restore", check=True)
    st = json.loads(r.stdout)
    assert st["applied"] is False and st["state"] == "partial"  # config still enabled
    assert not st["firewall"]["v4"] and not st["firewall"]["v6"]
    assert not st["dns"]["system_hosts"] and not st["dns"]["dnsmasq_hosts"]
    assert not st["linkdb"]["ok"]
    assert db_norm(env.db) == orig
    assert not bp.exists()
    # restore idempotent (without backup)
    env.run("restore", check=True)
    # linkdb-apply/restore safe
    r = env.run("linkdb-apply", check=True)
    st = json.loads(r.stdout)
    assert st["linkdb"]["ok"] and st["linkdb"]["matched"] == 11
    env.run("linkdb-restore", check=True)
    assert db_norm(env.db) == orig
    # apply with invalid existing backup preserves it and does not alter DB
    bp.write_text("lixo\n")
    env.run("apply")
    assert bp.read_text() == "lixo\n"
    assert db_norm(env.db) == orig
    bp.unlink()


def test_firewall_1534(env: Env):
    env.set_caps("iptables", family=True, string=False, reject=False)
    env.set_caps("ip6tables", family=False, string=False, reject=False)
    env.set_config("miragemprivacy:/nvram/miragem/bin/miragem-privacy\n")
    r = env.run("apply", check=True)
    st = json.loads(r.stdout)
    assert st["applied"] is True and st["state"] == "active"
    assert st["limited"] is True
    assert set(st["limitations"]) == {"firewall_payload_unavailable", "ipv6_unavailable"}
    assert st["firewall"]["v4"] is True and st["firewall"]["v6"] is False
    assert st["firewall"]["mode"] == "sinkhole_only" and st["firewall"]["payload"] is False
    assert st["firewall"]["target"] == "drop"
    assert st["firewall"]["rules"] == 8, st["firewall"]
    assert st["firewall"]["v4_supported"] is True and st["firewall"]["v6_supported"] is False
    rules = (env.root / "tmp/fake-ipt/iptables/chains/MIRAGEM_PRIVACY").read_text()
    assert "127.0.0.2/32 -j DROP" in rules
    assert "-m string" not in rules and "REJECT" not in rules
    # no ip6 chain
    assert not (env.root / "tmp/fake-ipt/ip6tables/chains/MIRAGEM_PRIVACY6").exists()
    # disable via config + restore
    env.set_config("# disabled\n")
    r = env.run("restore", check=True)
    st = json.loads(r.stdout)
    assert st["state"] == "disabled" and not st["applied"]
    assert st["pref"] == "off"
    assert not st["firewall"]["v4"] and not st["firewall"]["v6"]


def test_linkdb_overlay(env: Env):
    # Simula overlay de sessao em /nvram/system.conf.db (mountinfo) + alias yaffs
    env.set_caps("iptables", family=True, string=False, reject=False)
    env.set_caps("ip6tables", family=False, string=False, reject=False)
    env.set_config("# disabled\n")
    linkdb = env.root / "nvram/system.conf.db"
    real = env.root / "nvram/real-system.conf.db"
    real.write_text("ACR/Enabled=\nAdIdTrackingDisabled=false\nBluetooth/AutoUpdate=true\n")
    overlay = env.root / "nvram/overlay-system.conf.db"
    linkdb.write_text("ACR/Enabled=\nAdIdTrackingDisabled=false\nBluetooth/AutoUpdate=true\n")
    # mountinfo: linkdb is mounted (overlay); mountpoint in test root is prefixed
    mi = env.root / "proc/self/mountinfo"
    mi.write_text("20 1 0:15 / %s rw - tmpfs tmpfs rw\n" % linkdb)
    # o alias privado enxerga o arquivo yaffs real (fake rootfs path)
    rmnt = env.root / "tmp/miragem/privacy/nvram-real"
    rmnt.mkdir(parents=True, exist_ok=True)
    (rmnt / "system.conf.db").write_text(real.read_text())
    r = env.run("linkdb-apply", check=True)
    st = json.loads(r.stdout)
    assert st["linkdb"]["ok"] is True and st["linkdb"]["matched"] == 11
    assert st["linkdb"]["overlay_ok"] and st["linkdb"]["real_ok"]
    assert st["linkdb"]["real_access"]
    mi_after = env.mount_info()
    assert "nvram-real" not in mi_after  # alias limpo
    assert str(linkdb) in mi_after  # overlay global intocado
    # overlay and real (alias = rmnt/system.conf.db) both applied
    for path in (linkdb, rmnt / "system.conf.db"):
        txt = path.read_text()
        assert "AdIdTrackingDisabled=true" in txt and "ACR/Enabled=false" in txt, (path, txt)
    # restore both
    env.run("linkdb-restore", check=True)
    for path in (linkdb, rmnt / "system.conf.db"):
        txt = path.read_text()
        assert "AdIdTrackingDisabled=false" in txt and "ACR/Enabled=false" not in txt, (path, txt)
    assert "nvram-real" not in env.mount_info()
    assert str(linkdb) in env.mount_info()


def main():
    build_host()
    with tempfile.TemporaryDirectory(prefix="miragem-privacy-test-") as td:
        for name, fn in [
            ("config", test_config),
            ("linkdb+fw1504", test_linkdb_and_firewall_1504),
            ("fw1534", test_firewall_1534),
            ("linkdb-overlay", test_linkdb_overlay),
        ]:
            sub = Path(td) / name
            sub.mkdir()
            env = Env(sub)
            fn(env)
            print("ok", name)
    print("OK: privacy host/fake-rootfs tests passed")


if __name__ == "__main__":
    main()
