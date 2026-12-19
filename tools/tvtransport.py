#!/usr/bin/env python3
"""tvtransport.py - transporte PC <-> TV do Miragem.

Padrao: SSH/SCP no Dropbear da TV (porta 22, autenticacao por chave publica,
host key persistida em /nvram/miragem/ssh).
Fallback: protocolo legado (bindsh PTY 2222 + agente ra6 2323).

Variaveis:
  ROKU_HOST            IP da TV
  ROKU_TRANSPORT       auto (padrao) | ssh | raw
  ROKU_SSH_PORT        porta SSH (padrao 22)
  ROKU_SSH_KEY         chave privada do cliente (opcional; senao usa ssh padrao)
  ROKU_SSH_BIN         caminho do ssh/scp alternativo (opcional)
  ROKU_SSH_HOSTKEY     StrictHostKeyChecking (padrao accept-new)
  ROKU_SSH_KNOWN_HOSTS arquivo known_hosts alternativo (opcional)
  ROKU_RAW_PORT        porta do shell legado 2222 (fallback)
  ROKU_RAW_PUT_PORT    porta do agente legado 2323 (fallback)
  ROKU_PORT            compatibilidade: fixa a porta do transporte escolhido/raw
"""
import base64
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import time


def host():
    return os.environ.get("ROKU_HOST", "192.168.1.100")


def _mode():
    v = os.environ.get("ROKU_TRANSPORT", "auto").strip().lower()
    return v if v in ("auto", "ssh", "raw") else "auto"


def ssh_port():
    v = os.environ.get("ROKU_SSH_PORT")
    if v:
        return int(v)
    if _mode() == "ssh" and os.environ.get("ROKU_PORT"):
        return int(os.environ["ROKU_PORT"])
    return 22


def raw_shell_port():
    v = os.environ.get("ROKU_RAW_PORT") or os.environ.get("ROKU_PORT")
    return int(v) if v else 2222


def raw_put_port():
    v = os.environ.get("ROKU_RAW_PUT_PORT") or os.environ.get("ROKU_PORT")
    return int(v) if v else 2323


def _find_bin(name):
    envb = os.environ.get("ROKU_SSH_BIN") if name == "ssh" else os.environ.get("ROKU_SCP_BIN")
    if envb:
        return envb
    p = shutil.which(name)
    if p:
        return p
    if name == "ssh":
        p = shutil.which("ssh.exe")
        if p:
            return p
    win = r"C:\Windows\System32\OpenSSH\%s.exe" % name
    if os.path.isfile(win):
        return win
    return name


def _key_opts():
    opts = []
    key = os.environ.get("ROKU_SSH_KEY")
    if key:
        key = os.path.expanduser(key)
        opts += ["-i", key]
    return opts


def _ssh_opts(port, timeout, tty=False):
    args = [_find_bin("ssh")]
    if tty:
        args += ["-tt"]
    else:
        args += ["-T"]
    args += ["-p", str(port)]
    if not tty:
        args += ["-o", "BatchMode=yes"]
    args += [
        "-o", "StrictHostKeyChecking=" + os.environ.get("ROKU_SSH_HOSTKEY", "accept-new"),
        "-o", "ConnectTimeout=%d" % max(1, int(timeout)),
        "-o", "LogLevel=ERROR",
    ]
    kh = os.environ.get("ROKU_SSH_KNOWN_HOSTS")
    if kh:
        args += ["-o", "UserKnownHostsFile=" + os.path.expanduser(kh)]
    args += _key_opts()
    return args


def ssh_argv(cmd, hostname=None, port=None, timeout=5, tty=False):
    h = hostname or host()
    p = ssh_port() if port is None else int(port)
    args = _ssh_opts(p, timeout, tty=tty)
    args += ["root@" + h]
    if cmd is not None:
        args.append(cmd)
    return args


def _tcp_open(h, port, timeout=0.6):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        return s.connect_ex((h, int(port))) == 0
    except Exception:
        return False
    finally:
        try:
            s.close()
        except Exception:
            pass


_probe_cache = {}


def ssh_banner(hostname=None, port=None, timeout=1.0):
    """True se a porta responder com banner SSH (sem autenticar)."""
    h = hostname or host()
    p = ssh_port() if port is None else int(port)
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        if s.connect_ex((h, p)) != 0:
            return False
        d = s.recv(4)
        return d.startswith(b"SSH-")
    except Exception:
        return False
    finally:
        try:
            s.close()
        except Exception:
            pass


def ssh_probe(hostname=None, port=None, timeout=4):
    """True se o SSH da TV aceitar a chave do PC (comando remoto ':' ok)."""
    h = hostname or host()
    p = ssh_port() if port is None else int(port)
    key = (h, p, os.environ.get("ROKU_SSH_KEY", ""), os.environ.get("ROKU_SSH_HOSTKEY", ""))
    if _probe_cache.get(key):
        return True
    if not _tcp_open(h, p, 0.6):
        return False
    try:
        p_run = subprocess.run(ssh_argv(":", h, p, timeout=timeout),
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, timeout=max(2, timeout + 2))
        ok = (p_run.returncode == 0)
    except Exception:
        ok = False
    if ok:
        _probe_cache[key] = True
    return ok


def ssh_run(cmd, hostname=None, port=None, timeout=60):
    h = hostname or host()
    p = ssh_port() if port is None else int(port)
    try:
        proc = subprocess.run(ssh_argv(cmd, h, p, timeout=6),
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=timeout)
        return (proc.stdout or b"").decode("utf-8", "replace"), proc.returncode
    except subprocess.TimeoutExpired as e:
        out = e.output or b""
        if isinstance(out, str):
            out = out.encode()
        return out.decode("utf-8", "replace"), 124
    except Exception as e:
        return "ERRO ssh: %s" % e, 255


def raw_run(cmd, hostname=None, port=None, timeout=30):
    """Comando pelo bindsh legado (PTY TCP) com marcador unico."""
    h = hostname or host()
    p = raw_shell_port() if port is None else int(port)
    uid = "%d_%d" % (os.getpid(), time.time_ns())
    start = "__TVS%s__" % uid
    end = "__TVE%s__" % uid
    sp = (start[:len(start)//2], start[len(start)//2:])
    ep = (end[:len(end)//2], end[len(end)//2:])
    b64 = base64.b64encode(cmd.encode("utf-8")).decode("ascii")
    # Tudo numa linha so (sem prompts/eco entre comandos): script via sh + base64.
    wire = ("printf '%s%s\\n' '" + sp[0] + "' '" + sp[1] + "'; "
            "printf '%s' '" + b64 + "' | base64 -d | sh; __tvrc=$?; "
            "printf '%s%s=%s\\n' '" + ep[0] + "' '" + ep[1] + "' \"$__tvrc\"\n")
    try:
        s = socket.create_connection((h, p), timeout=6)
    except Exception as e:
        return "ERRO raw: %s:%d: %s" % (h, p, e), 255
    s.settimeout(0.3)
    try:
        try:
            s.recv(4096)
        except Exception:
            pass
        s.sendall(wire.encode())
        buf = b""
        t0 = time.time()
        while time.time() - t0 < timeout:
            try:
                d = s.recv(65536)
                if not d:
                    break
                buf += d
                if end.encode() in buf:
                    break
            except socket.timeout:
                continue
            except Exception:
                break
        txt = buf.decode("utf-8", "replace")
        i = txt.find(start)
        if i < 0:
            return txt, 124
        j = txt.find("\n", i + len(start))
        if j < 0:
            return txt[i + len(start):], 124
        body_start = j + 1
        k = txt.find(end, body_start)
        if k < 0:
            return txt[body_start:], 124
        body = txt[body_start:k]
        m = re.search(r"=\s*(-?\d+)", txt[k + len(end):k + len(end) + 20])
        rc = int(m.group(1)) if m else 124
        body = body.replace("\r\n", "\n")
        return body, rc
    finally:
        try:
            s.close()
        except Exception:
            pass


def _raw_ensure_2323(h, port):
    if _tcp_open(h, port, 0.6):
        return True
    raw_run("(/tmp/ra6 bind %d >/dev/null 2>&1 </dev/null &); sleep 1" % port,
            hostname=h, timeout=10)
    time.sleep(0.5)
    return _tcp_open(h, port, 1.0)


def _raw_put_bytes(remote, data, h, p, timeout=90):
    if not _raw_ensure_2323(h, p):
        return "ERRO raw put: porta %d fechada na TV" % p, 255
    try:
        s = socket.create_connection((h, p), timeout=6)
    except Exception as e:
        return "ERRO raw put: %s" % e, 255
    s.settimeout(2.0)
    try:
        time.sleep(0.2)
        try:
            s.recv(4096)
        except Exception:
            pass
        s.sendall(("put %s %d\n" % (remote, len(data))).encode())
        time.sleep(0.05)
        s.sendall(data)
        out = b""
        t0 = time.time()
        while time.time() - t0 < timeout:
            try:
                d = s.recv(4096)
                if not d:
                    break
                out += d
                if b"put:" in out:
                    break
            except socket.timeout:
                continue
            except Exception:
                break
        txt = out.decode("utf-8", "replace")
        if "put:" in txt and "bytes to" in txt:
            return txt, 0
        return txt or "ERRO raw put: sem resposta", 1
    finally:
        try:
            s.close()
        except Exception:
            pass


def raw_put(remote, local, hostname=None, port=None, timeout=90):
    h = hostname or host()
    p = raw_put_port() if port is None else int(port)
    try:
        data = open(local, "rb").read()
    except Exception as e:
        return "ERRO put: %s" % e, 1
    out, rc = _raw_put_bytes(remote, data, h, p, timeout=timeout)
    if out == "" or (rc != 0 and _raw_ensure_2323(h, p)):
        # uma segunda tentativa (ex.: agente 2323 subiu agora)
        out, rc = _raw_put_bytes(remote, data, h, p, timeout=timeout)
    if rc != 0 and ("Text file busy" in out or "busy" in out.lower()):
        tmp = "%s.miragem_tmp.%d" % (remote, os.getpid())
        out2, rc2 = _raw_put_bytes(tmp, data, h, p, timeout=timeout)
        if rc2 == 0:
            out3, rc3 = raw_run("mv -f %s %s" % (shlex.quote(tmp), shlex.quote(remote)),
                                hostname=h, timeout=15)
            if rc3 == 0:
                return "put: %d bytes to %s" % (len(data), remote), 0
        return "ERRO raw put (arquivo em uso): %s" % out.strip(), 1
    return out, rc


def raw_get(remote, local, hostname=None, port=None, timeout=30):
    h = hostname or host()
    p = raw_put_port() if port is None else int(port)
    for attempt in (0, 1):
        if not _raw_ensure_2323(h, p):
            if attempt == 0:
                continue
            return "ERRO raw get: porta %d fechada na TV" % p, 255
        try:
            s = socket.create_connection((h, p), timeout=6)
        except Exception as e:
            if attempt == 0:
                continue
            return "ERRO raw get: %s" % e, 255
        s.settimeout(2.0)
        try:
            time.sleep(0.2)
            try:
                s.recv(4096)
            except Exception:
                pass
            s.sendall(("get %s\n" % remote).encode())
            buf = b""
            t0 = time.time()
            while time.time() - t0 < timeout:
                try:
                    d = s.recv(65536)
                    if not d:
                        break
                    buf += d
                    pos = buf.find(b"DATA ")
                    if pos >= 0:
                        nl = buf.find(b"\n", pos)
                        if nl >= 0:
                            try:
                                n = int(buf[pos + 5:nl])
                            except Exception:
                                n = -1
                            if n >= 0 and len(buf) >= nl + 1 + n:
                                data = buf[nl + 1:nl + 1 + n]
                                with open(local, "wb") as f:
                                    f.write(data)
                                return "saved %s %d" % (local, len(data)), 0
                except socket.timeout:
                    continue
                except Exception:
                    break
            if attempt == 0:
                continue
            return "FAILED %s" % buf[:200], 1
        finally:
            try:
                s.close()
            except Exception:
                pass


def _scp_base(port, timeout):
    args = [_find_bin("scp"), "-q", "-p", "-P", str(port),
            "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=" + os.environ.get("ROKU_SSH_HOSTKEY", "accept-new"),
            "-o", "ConnectTimeout=%d" % max(1, int(timeout)),
            "-o", "LogLevel=ERROR"]
    kh = os.environ.get("ROKU_SSH_KNOWN_HOSTS")
    if kh:
        args += ["-o", "UserKnownHostsFile=" + os.path.expanduser(kh)]
    args += _key_opts()
    return args


def _scp_call(src, dst, port, timeout):
    args = _scp_base(port, 6) + [src, dst]
    try:
        proc = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=timeout)
        return (proc.stdout or b"").decode("utf-8", "replace"), proc.returncode
    except subprocess.TimeoutExpired:
        return "ERRO scp timeout", 124
    except Exception as e:
        return "ERRO scp: %s" % e, 255


def ssh_put(remote, local, hostname=None, port=None, timeout=120):
    h = hostname or host()
    p = ssh_port() if port is None else int(port)
    try:
        size = os.path.getsize(local)
    except Exception as e:
        return "ERRO put: %s" % e, 1
    # Envia para um temporario no mesmo diretorio e troca com mv atomico:
    # funciona mesmo substituindo executaveis em uso (ETXTBSY) e evita
    # arquivo parcial se a conexao cair no meio.
    tmp = "%s.miragem_tmp.%d" % (remote, os.getpid())
    out, rc = _scp_call(local, "root@%s:%s" % (h, tmp), p, timeout)
    if rc != 0:
        ssh_run("rm -f %s" % shlex.quote(tmp), hostname=h, timeout=10)
        return out.strip() or ("ERRO scp rc=%d" % rc), rc
    out3, rc3 = ssh_run("mv -f %s %s" % (shlex.quote(tmp), shlex.quote(remote)),
                        hostname=h, timeout=15)
    if rc3 != 0:
        ssh_run("rm -f %s" % shlex.quote(tmp), hostname=h, timeout=10)
        return (out3.strip() or "ERRO mv remoto rc=%d" % rc3), rc3
    return "put: %d bytes to %s" % (size, remote), 0


def ssh_get(remote, local, hostname=None, port=None, timeout=120):
    h = hostname or host()
    p = ssh_port() if port is None else int(port)
    out, rc = _scp_call("root@%s:%s" % (h, remote), local, p, timeout)
    if rc == 0:
        try:
            n = os.path.getsize(local)
        except Exception:
            n = 0
        return "saved %s %d" % (local, n), 0
    return out.strip() or ("ERRO scp rc=%d" % rc), rc


def put(remote, local, hostname=None, transport=None):
    h = hostname or host()
    m = (transport or _mode()).lower()
    if m in ("auto", "ssh"):
        if m == "ssh" or ssh_probe(h):
            out, rc = ssh_put(remote, local, h)
            if rc == 0 or m == "ssh" or rc != 255 or not _tcp_open(h, raw_shell_port(), 0.5):
                return out, rc
        elif m == "ssh":
            return "ERRO ssh indisponivel em %s:%d" % (h, ssh_port()), 255
    return raw_put(remote, local, h)


def get(remote, local, hostname=None, transport=None):
    h = hostname or host()
    m = (transport or _mode()).lower()
    if m in ("auto", "ssh"):
        if m == "ssh" or ssh_probe(h):
            out, rc = ssh_get(remote, local, h)
            if rc == 0 or m == "ssh" or rc != 255 or not _tcp_open(h, raw_shell_port(), 0.5):
                return out, rc
        elif m == "ssh":
            return "ERRO ssh indisponivel em %s:%d" % (h, ssh_port()), 255
    return raw_get(remote, local, h)


def run(cmd, hostname=None, timeout=60, transport=None):
    h = hostname or host()
    m = (transport or _mode()).lower()
    if m == "ssh":
        return ssh_run(cmd, h, timeout=timeout)
    if m == "raw":
        return raw_run(cmd, h, timeout=timeout)
    if ssh_probe(h):
        return ssh_run(cmd, h, timeout=timeout)
    return raw_run(cmd, h, timeout=timeout)
