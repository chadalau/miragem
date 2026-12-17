#!/usr/bin/env bash
# miragem_bootstrap.sh - bootstrap automatico do Miragem depois do root.
#
# Chamado por tools/auto_root.py depois do install_manager.sh (e por
# start_servers.sh/install_manager.sh com MIRAGEM_BOOTSTRAP=1 ou --bootstrap).
#
# Passos (idempotentes; log na TV em /tmp/miragem/bootstrap.log e no PC em
# ${MIRAGEM_BOOTSTRAP_LOG:-/tmp/opencode/miragem_bootstrap.log}):
#   a) espera root 2222/uid=0; valida alvo de kernels.json (build+kernel);
#   b) aplica superroot (manager apply/lock rapido, fallback races/direto)
#      usando /nvram/miragem/srpatch -> /tmp/srpatch; nunca escreve particao;
#   c) garante manager+helpers (install_manager.sh quando faltar), sincroniza
#      apps.sh/store/binarios, instala automaticamente o Miragem NDK num slot
#      seguro (multi-plugin, sem substituir apps) e reabilita os demais apps
#      do registro (/nvram/miragem/apps/*.meta) via apps.sh na TV;
#   d) sobe o miragemd 8090 se nao estiver de pe e imprime um resumo.
#
# Variaveis: ROKU_HOST (obrigatorio), MIRAGEM_REPO (auto), ROKU_TARGET
# (default h536x-15.0.4.5537), MIRAGEM_WAIT_ROOT (default 20 s).
# NAO grava flash/MTD/U-Boot; root/superroot/retag sao de sessao (RAM).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${MIRAGEM_REPO:-$(cd "$HERE/.." && pwd)}"
TV="${ROKU_HOST:-}"
if [ -z "$TV" ]; then
    echo "miragem_bootstrap: defina ROKU_HOST com o IP da TV" >&2
    exit 1
fi
export ROKU_HOST="$TV"
export MIRAGEM_REPO="$REPO"
export ROKU_TARGET="${ROKU_TARGET:-h536x-15.0.4.5537}"

exec python3 - "$REPO" "$@" <<'PYEOF'
import base64, hashlib, json, os, re, shlex, socket, subprocess, sys, time
import urllib.request, urllib.error

REPO = os.path.abspath(sys.argv[1])
HOST = os.environ.get("ROKU_HOST", "")
TARGET = os.environ.get("ROKU_TARGET", "h536x-15.0.4.5537")
WAIT_ROOT = int(os.environ.get("MIRAGEM_WAIT_ROOT", "20") or "20")
HERE = os.path.join(REPO, "tools")
TVCMD = os.path.join(HERE, "tvcmd.py")
TVPUT = os.path.join(HERE, "tvput.py")
install_mgr = os.path.join(HERE, "install_manager.sh")
apps_sh = os.path.join(HERE, "apps.sh")
self_sh = os.path.join(HERE, "miragem_bootstrap.sh")
TV_LOG = "/tmp/miragem/bootstrap.log"
LOG_LOCAL = os.environ.get("MIRAGEM_BOOTSTRAP_LOG", "/tmp/opencode/miragem_bootstrap.log")
TV_PLUGIN_POC = os.environ.get("MIRAGEM_PLUGIN_POC", "/home/teogabriel/roku-2/roku/analysis/plugin-poc")
TV_NATIVE_POC = os.environ.get("MIRAGEM_NATIVE_POC", "/home/teogabriel/roku-2/roku/analysis/native-poc")

_logbuf = []
_last_remote_log = 0.0

def log(msg):
    global _last_remote_log
    line = time.strftime("[%Y-%m-%d %H:%M:%S] ") + "[bootstrap] " + str(msg)
    try:
        os.makedirs(os.path.dirname(LOG_LOCAL), exist_ok=True)
        with open(LOG_LOCAL, "a") as f:
            f.write(line + "\n")
    except Exception:
        pass
    _logbuf.append(line)
    print(line, flush=True)

def flush_tv_log(force=True):
    global _last_remote_log
    if not _logbuf:
        return
    if not force and (time.time() - _last_remote_log) < 2.0:
        return
    data = "".join(x + "\n" for x in _logbuf)
    _logbuf.clear()
    b64 = base64.b64encode(data.encode()).decode()
    try:
        # quebra em blocos para nao estourar o buffer de linha do PTY da TV
        tv_run("mkdir -p /tmp/miragem; echo OK", timeout=8)
        i = 0
        while i < len(b64):
            rem = len(b64) - i
            if rem <= 1500:
                chunk = b64[i:]
            else:
                n = 1500 - (1500 % 4)
                chunk = b64[i:i + n]
            out, rc, _ = tv_run("printf '%%s' '%s' | base64 -d >> %s; echo OK" %
                                (chunk, TV_LOG), timeout=12)
            i += len(chunk)
        _last_remote_log = time.time()
    except Exception:
        # recoloca no buffer para tentar no fim
        _logbuf.extend(data.rstrip("\n").splitlines())
        _logbuf.append("[bootstrap] aviso: falha ao gravar log remoto")
        return

def port_open(port, host=HOST, timeout=1.0):
    s = socket.socket(); s.settimeout(timeout)
    try:
        return s.connect_ex((host, int(port))) == 0
    except Exception:
        return False
    finally:
        s.close()

def tv_run(cmd, timeout=60.0):
    try:
        s = socket.create_connection((HOST, 2222), timeout=6)
    except Exception as e:
        return None, 255, str(e)
    s.settimeout(1.0)
    try:
        try:
            s.recv(4096)
        except Exception:
            pass
        wire = ("printf '%s%s\\n' '__BOUT' 'BEG__'; ( " + cmd + " ); __rc=$?; "
                "printf '\\n%s%s=%s\\n' '__BOUT' 'END__' \"$__rc\"\n")
        s.sendall(wire.encode())
        buf = b""; t0 = time.time()
        while time.time() - t0 < timeout:
            try:
                d = s.recv(65536)
                if not d:
                    break
                buf += d
                if b"__BOUTEND__=" in buf:
                    break
            except socket.timeout:
                continue
            except Exception:
                break
        txt = buf.decode("utf-8", "replace")
        m = re.search(r"__BOUTBEG__\r?\n(.*?)\r?\n?__BOUTEND__=(\d+)", txt, re.S)
        if not m:
            return txt, 124, txt[-400:]
        return m.group(1), int(m.group(2)), ""
    finally:
        s.close()

def ensure_2323():
    if port_open(2323):
        return True
    tv_run("(/tmp/ra6 bind 2323 >/dev/null 2>&1 </dev/null &); sleep 1; echo ok", timeout=10)
    time.sleep(0.8)
    return port_open(2323)

def md5_bytes(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(65536), b""):
            h.update(b)
    return h.hexdigest()

def remote_md5(path):
    out, rc, _ = tv_run("md5sum %s 2>/dev/null | awk '{print $1}'" % shlex.quote(path), timeout=10)
    if rc != 0 or not out:
        return ""
    m = re.findall(r"\b[0-9a-f]{32}\b", out)
    return m[-1] if m else ""

def tv_put(remote, local):
    if not ensure_2323():
        return False
    env = dict(os.environ, ROKU_HOST=HOST, ROKU_PORT="2323")
    for _ in range(2):
        try:
            p = subprocess.run([sys.executable, TVPUT, remote, local],
                               env=env, capture_output=True, text=True, timeout=90)
            out = (p.stdout or "") + (p.stderr or "")
            if p.returncode == 0 and "put:" in out:
                return True
        except Exception:
            pass
        time.sleep(0.3)
    return False

def sync_file(local, remote_tmp, remote_persist=None, mode="755"):
    if not os.path.isfile(local):
        return False
    lm = md5_bytes(local)
    rm = remote_md5(remote_persist) if remote_persist else ""
    need = (lm != rm) if remote_persist else True
    if not need and remote_persist:
        test = "-x" if mode == "755" else "-f"
        out, rc, _ = tv_run("test %s %s && echo Y || echo N" % (test, shlex.quote(remote_tmp)), timeout=8)
        need = ("Y" not in (out or ""))
    if not need:
        return True
    if not tv_put(remote_tmp, local):
        return False
    cmds = ["cp -f %s %s 2>/dev/null || true" % (shlex.quote(remote_tmp), shlex.quote(remote_tmp)),
            "chmod %s %s 2>/dev/null || true" % (mode, shlex.quote(remote_tmp))]
    for dst in ([remote_persist] if remote_persist else []):
        cmds.append("cp -f %s %s 2>/dev/null || true" % (shlex.quote(remote_tmp), shlex.quote(dst)))
        cmds.append("chmod %s %s 2>/dev/null || true" % (mode, shlex.quote(dst)))
    tv_run(" && ".join(cmds) + "; echo OK", timeout=12)
    return True

def find_local_package(id_):
    envp = os.environ.get("MIRAGEM_APP_PACKAGE", "")
    if envp and os.path.isfile(envp):
        return os.path.abspath(envp)
    idx = os.path.join(REPO, "store", "index.json")
    base = ""
    try:
        data = json.load(open(idx))
        for a in data.get("apps", []):
            if a.get("id") == id_:
                base = os.path.basename(a.get("package") or "")
                if not base and a.get("url"):
                    base = os.path.basename(a["url"])
                break
    except Exception:
        pass
    cands = []
    if id_ == "miragem":
        cands += [
            os.path.join(REPO, "apps", "miragem-ndk", "dist", "miragem-ndk.zip"),
            os.path.join(REPO, "apps", "miragem-roku", "dist", "miragem-roku.zip"),
        ]
    if id_ in ("doom", "doom-ndk"):
        cands += [os.path.join(REPO, "apps", "doom-ndk", "doom_dev.zip")]
    if base:
        cands += [os.path.join(REPO, "store", "packages", base),
                  os.path.join(REPO, "store", base)]
    cands += [os.path.join(REPO, "store", "packages", id_ + ".zip")]
    for p in cands:
        if os.path.isfile(p):
            return os.path.abspath(p)
    # procura generica por manifest id
    try:
        import zipfile
        for root, dirs, files in os.walk(os.path.join(REPO, "apps")):
            depth = root.count(os.sep) - os.path.join(REPO, "apps").count(os.sep)
            if depth > 3:
                dirs[:] = []
                continue
            for f in files:
                if not f.endswith(".zip"):
                    continue
                p = os.path.join(root, f)
                try:
                    with zipfile.ZipFile(p) as z:
                        mf = z.read("manifest").decode("utf-8", "replace")
                    m = re.search(r"^id=(.+)$", mf, re.M)
                    if m and m.group(1).strip() == id_:
                        return p
                except Exception:
                    pass
    except Exception:
        pass
    return None

def load_targets():
    p = os.path.join(REPO, "kernels.json")
    try:
        data = json.load(open(p))
    except Exception as e:
        raise RuntimeError("nao consegui ler %s: %s" % (p, e))
    t = next((x for x in data.get("targets", []) if x.get("id") == TARGET), None)
    if not t:
        raise RuntimeError("alvo %s nao existe em kernels.json" % TARGET)
    sr = t.get("superroot") or {}
    if not sr or not sr.get("grsec_lock"):
        raise RuntimeError("alvo %s sem bloco superroot completo em kernels.json" % TARGET)
    return t, sr

def ensure_srpatch(srpatch_local):
    out, rc, _ = tv_run("[ -x /tmp/srpatch ] && echo HAVE || echo NEED; "
                        "[ -r /nvram/miragem/srpatch ] && echo NVRAM || echo NONVRAM", timeout=10)
    out = out or ""
    if "NEED" in out:
        if "NVRAM" in out:
            tv_run("mkdir -p /tmp/miragem; cp -f /nvram/miragem/srpatch /tmp/srpatch && chmod 755 /tmp/srpatch && echo OK", timeout=12)
            log("srpatch restaurado de /nvram/miragem/srpatch -> /tmp/srpatch")
        elif os.path.isfile(srpatch_local):
            if tv_put("/tmp/srpatch", srpatch_local):
                tv_run("chmod 755 /tmp/srpatch; mkdir -p /nvram/miragem; cp -f /tmp/srpatch /nvram/miragem/srpatch; chmod 755 /nvram/miragem/srpatch; echo OK", timeout=10)
                log("srpatch enviado do PC (%s) e persistido em /nvram/miragem" % srpatch_local)
        else:
            raise RuntimeError("srpatch ausente na TV (/tmp e /nvram) e sem payload local")
    out, rc, _ = tv_run("[ -x /tmp/srpatch ] && echo Y || echo N", timeout=8)
    if "Y" not in (out or ""):
        raise RuntimeError("/tmp/srpatch nao ficou executavel")

def http_post(path, timeout=90):
    url = "http://%s:8090%s" % (HOST, path)
    req = urllib.request.Request(url, data=b"", method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))

def read_sysctl_pair():
    out, rc, _ = tv_run("printf 'F=%s\\n' \"$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null)\"; "
                        "printf 'L=%s\\n' \"$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)\"; "
                        "printf 'M=%s\\n' \"$(cat /proc/sys/kernel/grsecurity/chroot_deny_mount 2>/dev/null)\"", timeout=10)
    d = {"F": "?", "L": "?", "M": "?"}
    for line in (out or "").splitlines():
        line = line.strip()
        if len(line) >= 2 and line[1] == "=":
            d[line[0]] = line[2:].strip()
    return d

def superroot_apply(sr):
    flags = [x for x in (sr.get("apply") or []) if x and x not in ("chroot_caps", "chroot_deny_sysctl")]
    optional = ["chroot_deny_fchdir", "chroot_deny_pivot"]
    lock = str(sr.get("grsec_lock") or "")
    lock_opt = bool(sr.get("lock_optional"))
    flags_sh = " ".join(flags)
    opt_sh = " ".join(optional)

    # 1) manager apply/lock rapido
    mode = ""
    if port_open(8090) and lock_opt and lock:
        try:
            r = http_post("/api/superroot/apply/lock/%s" % lock, timeout=90)
            if r.get("ok"):
                log("superroot aplicado pelo manager (modo lock %s)" % lock)
                mode = "manager-lock"
            else:
                log("manager apply/lock retornou ok=false (%s); tentando fallback" % (r.get("msg") or r.get("mode")))
        except Exception as e:
            log("manager apply/lock indisponivel (%s); tentando fallback" % e)
    st = read_sysctl_pair()
    if st["F"] == "0":
        if not mode:
            mode = "manager-lock" if mode else "active"
            if not mode or mode == "active":
                log("superroot ja ativo (chroot_findtask=0)")
        return mode or "active-lock", st

    # 2) direto via srpatch (fast lock, fallback races)
    ensure_srpatch(os.path.join(REPO, "payload", TARGET, "srpatch"))
    if lock_opt and lock:
        cmd = (
            "S=/tmp/srpatch; get(){ cat /proc/sys/kernel/grsecurity/$1 2>/dev/null; }; "
            "if [ \"$(get grsec_lock)\" != 0 ]; then \"$S\" w %s 0 >/dev/null 2>&1; \"$S\" w %s 0 >/dev/null 2>&1; fi; "
            "i=0; while [ $i -lt 4 ] && [ \"$(get chroot_caps)\" != 0 ]; do \"$S\" step chroot_caps --no-prim >/dev/null 2>&1; i=$((i+1)); done; "
            "i=0; while [ $i -lt 4 ] && [ \"$(get chroot_deny_sysctl)\" != 0 ]; do \"$S\" step chroot_deny_sysctl --no-prim >/dev/null 2>&1; i=$((i+1)); done; "
            "for f in %s; do if [ \"$(get $f)\" != 0 ]; then echo 0 > /proc/sys/kernel/grsecurity/$f 2>/dev/null; sleep 0.05; fi; done; "
            "for f in %s; do echo 0 > /proc/sys/kernel/grsecurity/$f 2>/dev/null || true; done; "
            "echo B_FT=$(get chroot_findtask) B_LOCK=$(get grsec_lock)"
        ) % (shlex.quote(lock), shlex.quote(lock), flags_sh, opt_sh)
        out, rc, err = tv_run(cmd, timeout=90)
        m = re.search(r"B_FT=(\S+)", out or "")
        if m and m.group(1) == "0":
            log("superroot aplicado direto via srpatch (modo rapido/lock)")
            return "direct-lock", read_sysctl_pair()
        log("modo rapido srpatch nao confirmou findtask=0 (%s); tentando races" % ((out or err or "")[-160:]))

    # 3) fallback races: manager races se de pe, senao srpatch step por flag
    st = read_sysctl_pair()
    if st["F"] != "0" and port_open(8090):
        try:
            r = http_post("/api/superroot/apply/races", timeout=180)
            if r.get("ok"):
                log("superroot aplicado pelo manager (modo races)")
                return "manager-races", read_sysctl_pair()
            log("manager apply/races retornou ok=false (%s)" % (r.get("msg") or r.get("mode")))
        except Exception as e:
            log("manager apply/races indisponivel (%s)" % e)
    st = read_sysctl_pair()
    if st["F"] != "0":
        cmd = (
            "S=/tmp/srpatch; for f in %s; do i=0; while [ $i -lt 4 ] && [ \"$(cat /proc/sys/kernel/grsecurity/$f 2>/dev/null)\" != 0 ]; do "
            "\"$S\" step $f --no-prim >/dev/null 2>&1; i=$((i+1)); done; done; "
            "for f in %s; do i=0; while [ $i -lt 2 ] && [ \"$(cat /proc/sys/kernel/grsecurity/$f 2>/dev/null)\" != 0 ]; do "
            "\"$S\" step $f --no-prim >/dev/null 2>&1; i=$((i+1)); done; done; "
            "echo B_FT=$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null) B_LOCK=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)"
        ) % (flags_sh + " chroot_caps chroot_deny_sysctl", opt_sh)
        out, rc, err = tv_run(cmd, timeout=180)
        log("superroot races direto concluido (rc=%s)" % rc)
    st = read_sysctl_pair()
    if st["F"] != "0":
        raise RuntimeError("superroot falhou: chroot_findtask=%s lock=%s" % (st["F"], st["L"]))
    return "direct-races", st

def main():
    log("inicio host=%s target=%s" % (HOST, TARGET))
    # a) espera root + valida alvo
    deadline = time.time() + WAIT_ROOT
    root_ok = False
    while time.time() < deadline:
        if port_open(2222):
            out, rc, _ = tv_run("id", timeout=8)
            if out and "uid=0" in out:
                root_ok = True
                break
        time.sleep(1)
    if not root_ok:
        raise RuntimeError("root nao disponivel em %s:2222 (uid=0)" % HOST)
    log("root ok (2222/uid=0)")

    tinfo, sr = load_targets()
    build = str(tinfo.get("build") or "")
    kernel = str(tinfo.get("kernel") or "")
    out, rc, _ = tv_run("cat /etc/build-info 2>/dev/null; echo; head -1 /proc/version 2>/dev/null", timeout=12)
    tv_info = out or ""
    suffix = build.rsplit(".", 1)[-1] if build else ""
    if not suffix or suffix not in tv_info:
        raise RuntimeError("build da TV nao confere com alvo %s (esperado sufixo %s)" % (TARGET, suffix))
    if not kernel or kernel not in tv_info:
        raise RuntimeError("kernel da TV nao confere com alvo %s (esperado %s)" % (TARGET, kernel))
    log("alvo ok: %s build=%s kernel=%s" % (TARGET, build, kernel))

    # b) superroot
    st = read_sysctl_pair()
    if st["F"] == "0":
        # mantem /tmp/srpatch disponivel (restaura do /nvram se preciso), sem falhar
        out, rc, _ = tv_run("[ -x /tmp/srpatch ] && echo HAVE || { [ -r /nvram/miragem/srpatch ] && "
                            "cp -f /nvram/miragem/srpatch /tmp/srpatch && chmod 755 /tmp/srpatch && echo RESTORED; }", timeout=10)
        if "RESTORED" in (out or ""):
            log("srpatch restaurado de /nvram/miragem/srpatch -> /tmp/srpatch")
        log("superroot ja ativo (chroot_findtask=0 lock=%s)" % st["L"])
        sr_mode = "already"
    else:
        sr_mode, st = superroot_apply(sr)
        log("superroot ativo: findtask=%s lock=%s modo=%s" % (st["F"], st["L"], sr_mode))

    # c) manager/helpers + apps
    missing = []
    out, rc, _ = tv_run(
        "for f in /tmp/miragem/miragemd /tmp/miragem/www/index.html /tmp/miragem/apps.sh "
        "/tmp/miragem/target.env /tmp/miragem/kernels.json /tmp/miragem/mqfd /tmp/miragem/ecp "
        "/tmp/miragem/fbserve /tmp/miragem/zipapp_apply.sh /tmp/miragem/dlna_apply.sh; do "
        "[ -e \"$f\" ] || echo MISS:$f; done; echo DONE", timeout=12)
    for line in (out or "").splitlines():
        if line.strip().startswith("MISS:"):
            missing.append(line.strip().split(":", 1)[1])
    mg_local = os.path.join(REPO, "tools", "miragemd.arm")
    if os.path.isfile(mg_local):
        if remote_md5("/tmp/miragem/miragemd") != md5_bytes(mg_local):
            missing.append("/tmp/miragem/miragemd (versao antiga)")
    if missing:
        log("manager/helpers ausentes (%s); rodando install_manager.sh" % ", ".join(missing[:3]))
        env = dict(os.environ, ROKU_HOST=HOST, MIRAGEM_REPO=REPO, ROKU_TARGET=TARGET,
                   MIRAGEM_NO_BOOTSTRAP="1")
        try:
            p = subprocess.run(["bash", install_mgr], env=env, capture_output=True, text=True, timeout=240)
            log("install_manager rc=%d %s" % (p.returncode, (p.stderr or p.stdout or "")[-240:].replace("\n", " ")))
        except Exception as e:
            log("install_manager falhou: %r" % (e,))
    else:
        log("manager/helpers presentes (/tmp/miragem)")

    # sincroniza nossos arquivos/helpers/indice/pacotes (idempotente)
    tv_run("mkdir -p /tmp/miragem /tmp/miragem/store/packages /tmp/miragem/apps /tmp/miragem/bin "
           "/nvram/miragem /nvram/miragem/bin /nvram/miragem/store/packages "
           "/nvram/miragem/apps/packages /nvram/miragem/apps/backups && echo OK", timeout=12)
    if os.path.isfile(apps_sh):
        sync_file(apps_sh, "/tmp/miragem/apps.sh", "/nvram/miragem/apps.sh", "755")
    if os.path.isfile(self_sh):
        sync_file(self_sh, "/tmp/miragem/miragem_bootstrap.sh", "/nvram/miragem/miragem_bootstrap.sh", "755")
    idx = os.path.join(REPO, "store", "index.json")
    if os.path.isfile(idx):
        sync_file(idx, "/tmp/miragem/store/index.json", "/nvram/miragem/store/index.json", "644")
    helpers = [
        (TV_PLUGIN_POC, ["patchtool", "pluglist", "attrdump"]),
        (os.path.join(TV_NATIVE_POC, "tools"), ["procwrite", "ptraceput"]),
    ]
    for d, names in helpers:
        for n in names:
            lp = os.path.join(d, n)
            if os.path.isfile(lp):
                sync_file(lp, "/tmp/%s" % n, "/nvram/miragem/bin/%s" % n, "755")
    # restaura helpers de /nvram/miragem/bin para /tmp (apps.sh tambem faz)
    tv_run("for n in patchtool pluglist attrdump procwrite ptraceput; do "
           "if [ ! -x /tmp/$n ] && [ -f /nvram/miragem/bin/$n ]; then "
           "cp -f /nvram/miragem/bin/$n /tmp/$n && chmod 755 /tmp/$n; fi; done; echo OK", timeout=12)
    # pacotes locais conhecidos (store/packages + dists) -> store/packages na TV
    pkgs = []
    spdir = os.path.join(REPO, "store", "packages")
    if os.path.isdir(spdir):
        for f in sorted(os.listdir(spdir)):
            if f.endswith(".zip"):
                pkgs.append((os.path.join(spdir, f), f))
    for local, base in [
        (os.path.join(REPO, "apps", "miragem-ndk", "dist", "miragem-ndk.zip"), "miragem-ndk.zip"),
        (os.path.join(REPO, "apps", "miragem-roku", "dist", "miragem-roku.zip"), "miragem-roku.zip"),
        (os.path.join(REPO, "apps", "doom-ndk", "doom_dev.zip"), "doom_dev.zip"),
    ]:
        if os.path.isfile(local) and not any(b == base for _, b in pkgs):
            pkgs.append((local, base))
    for local, base in pkgs:
        tvp = "/tmp/miragem/store/packages/%s" % base
        pers = "/nvram/miragem/store/packages/%s" % base
        if remote_md5(pers) != md5_bytes(local):
            if sync_file(local, tvp, pers, "644"):
                log("pacote sincronizado na TV: %s" % base)
            else:
                log("aviso: falha ao sincronizar pacote %s" % base)

    # habilita apps do registro (miragem primeiro)
    out, rc, _ = tv_run("for f in /nvram/miragem/apps/*.meta; do [ -f \"$f\" ] || continue; "
                        "id=$(sed -n 's/^id=//p' \"$f\" | head -1); "
                        "slot=$(sed -n 's/^slot=//p' \"$f\" | head -1); "
                        "en=$(sed -n 's/^enabled=//p' \"$f\" | head -1); "
                        "printf 'META|%s|%s|%s\\n' \"$id\" \"$slot\" \"$en\"; done; echo METADONE", timeout=15)
    metas = []
    for line in (out or "").splitlines():
        line = line.strip()
        if line.startswith("META|"):
            parts = line.split("|")
            if len(parts) >= 4 and parts[1]:
                metas.append((parts[1], parts[2], parts[3]))
    if not any(m[0] == "miragem" for m in metas):
        metas.append(("miragem", "", "1"))
        log("app miragem (NDK) sera instalado automaticamente (slot seguro/multi-plugin)")
    metas.sort(key=lambda x: (0 if x[0] == "miragem" else 1, x[0]))
    apps_ok = 0; apps_fail = 0
    for aid, slot, en in metas:
        if en == "0":
            log("app %s desabilitado no registro; pulando" % aid)
            continue
        # garante pacote na TV se persistente/estore faltarem
        out, rc, _ = tv_run("test -f /nvram/miragem/apps/packages/%s.zip && echo Y || echo N" % shlex.quote(aid), timeout=8)
        has_pkg = ("Y" in (out or ""))
        pkg_env = ""
        if not has_pkg:
            lp = find_local_package(aid)
            if lp:
                base = os.path.basename(lp)
                tvp = "/tmp/miragem/store/packages/%s" % base
                if remote_md5(tvp) != md5_bytes(lp):
                    if not tv_put(tvp, lp):
                        log("aviso: falha ao enviar pacote local de %s" % aid)
                tv_run("chmod 644 %s 2>/dev/null || true" % shlex.quote(tvp), timeout=8)
                pkg_env = "MIRAGEM_APP_PACKAGE=%s " % shlex.quote(tvp)
            else:
                # pode estar no store/packages persistente (index)
                pass
        cmd = "cd /tmp/miragem && %ssh /tmp/miragem/apps.sh install %s %s; echo __APPS_RC=$?" % (
            pkg_env, shlex.quote(aid), shlex.quote(slot) if slot else "")
        out, rc, err = tv_run(cmd, timeout=95)
        txt = (out or "").strip()
        m = re.search(r"__APPS_RC=(\d+)", txt)
        arc = int(m.group(1)) if m else rc
        body = txt[:m.start()].strip() if m else txt
        try:
            j = json.loads(body[body.find("{"):]) if "{" in body else {}
        except Exception:
            j = {}
        ok = (arc == 0 and j.get("ok") is not False)
        if ok:
            apps_ok += 1
            log("app %s habilitado slot=%s runtime=%s%s" % (
                aid, slot or "?", j.get("runtime_id") or "?",
                " (already)" if j.get("already") else ""))
        else:
            apps_fail += 1
            log("app %s FALHOU (rc=%s): %s" % (aid, arc, (j.get("error") or j.get("msg") or body or (err or ""))[:220]))

    # d) garante manager 8090
    mgr_ok = port_open(8090)
    if not mgr_ok:
        out, rc, _ = tv_run("if [ -x /tmp/miragem/miragemd ]; then "
                            "mkdir -p /tmp/miragem/www; "
                            "nohup /tmp/miragem/miragemd -a 0.0.0.0 -p 8090 -d /tmp/miragem/www "
                            ">/tmp/miragem/miragemd.log 2>&1 </dev/null & echo STARTED; else echo NOBIN; fi", timeout=12)
        for _ in range(12):
            if port_open(8090):
                mgr_ok = True
                break
            time.sleep(0.5)
        if not mgr_ok and "NOBIN" in (out or "") and os.path.isfile(install_mgr):
            log("miragemd ausente; rodando install_manager.sh para subir o manager")
            env = dict(os.environ, ROKU_HOST=HOST, MIRAGEM_REPO=REPO, ROKU_TARGET=TARGET,
                       MIRAGEM_NO_BOOTSTRAP="1")
            try:
                subprocess.run(["bash", install_mgr], env=env, capture_output=True, text=True, timeout=240)
            except Exception:
                pass
            for _ in range(10):
                if port_open(8090):
                    mgr_ok = True; break
                time.sleep(0.5)
    log("manager 8090: %s" % ("up" if mgr_ok else "OFFLINE"))

    if not mgr_ok:
        raise RuntimeError("manager 8090 nao ficou de pe")
    log("resumo: root=ok target=%s superroot=ok(%s findtask=%s lock=%s) manager=up apps_ok=%d apps_fail=%d" % (
        TARGET, sr_mode, st["F"], st["L"], apps_ok, apps_fail))
    return 0

rc = 0
try:
    rc = main()
except SystemExit as e:
    rc = int(e.code or 0)
except Exception as e:
    log("ERRO FATAL: %s" % e)
    rc = 1
finally:
    try:
        flush_tv_log(force=True)
    except Exception:
        pass
sys.exit(rc if isinstance(rc, int) else 1)
PYEOF
