#!/usr/bin/env python3
"""miragem_cli.py - comandos do Miragem para Windows/Linux (usado por miragem.ps1).
Acoes: doom | mirror | status | stop
"""
import os, sys, time, socket, subprocess, urllib.request, shutil, signal

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
TV = os.environ.get("ROKU_HOST", "192.168.18.76")
ECP = "http://%s:8060" % TV
PY = sys.executable
TVCMD = os.path.join(HERE, "tvcmd.py")
TVPUT = os.path.join(HERE, "tvput.py")
TVSCREEN = os.path.join(HERE, "tvscreen.py")
FBIN = os.path.join(HERE, "fbserve.arm")
LINUX_HOST = os.environ.get("MIRAGEM_LINUX_HOST", "homelab")
LINUX_RUN = os.environ.get("MIRAGEM_LINUX_RUN", "/home/teogabriel/roku-2/miragem-repo/apps/doom-ndk/run.sh")
AUDIO_PORT = int(os.environ.get("SCREEN_AUDIO_PORT", "2390"))
SCREEN_PORT = int(os.environ.get("SCREEN_PORT", "2331"))

def port_open(host, port, timeout=1.0):
    s = socket.socket(); s.settimeout(timeout)
    try:
        return s.connect_ex((host, port)) == 0
    except Exception:
        return False
    finally:
        s.close()

def tvcmd(cmd, timeout=35, check=False):
    env = dict(os.environ, ROKU_HOST=TV)
    try:
        p = subprocess.run([PY, TVCMD, cmd], env=env, capture_output=True, text=True, timeout=timeout)
        out = (p.stdout or "") + (p.stderr or "")
    except Exception as e:
        out = "ERRO tvcmd: %s" % e
        if check:
            raise
        return out
    if check and p.returncode != 0:
        raise RuntimeError(out.strip())
    return out

def ensure_root():
    if not port_open(TV, 2222):
        print("ERRO: sem root na TV (%s:2222 fechada)." % TV)
        print("Reative o root na TV (Ginga/instalador) e rode de novo.")
        return False
    out = tvcmd("id")
    if "uid=0" not in out:
        print("ERRO: 2222 respondeu, mas nao como uid=0. Reative o root/superroot.")
        return False
    return True

def ensure_2323():
    if port_open(TV, 2323):
        return True
    tvcmd('(nohup /tmp/ra6 bind 2323 >/dev/null 2>&1 &); sleep 1')
    time.sleep(0.5)
    return port_open(TV, 2323)

def http_get(url, timeout=3):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.read().decode("utf-8", "replace").strip()
    except Exception as e:
        return "(offline: %s)" % e

def do_status():
    print("== Miragem / TV %s ==" % TV)
    print("root 2222:", "aberta" if port_open(TV, 2222) else "fechada",
          "| 2323:", "aberta" if port_open(TV, 2323) else "fechada",
          "| manager 8090:", "aberto" if port_open(TV, 8090) else "fechado")
    if port_open(TV, 8060):
        print("active-app:", http_get(ECP + "/query/active-app").replace("\n", " ")[:250])
        apps = http_get(ECP + "/query/apps")
        line = [l.strip() for l in apps.splitlines() if 'id="dev"' in l]
        print("canal dev:", line[0] if line else "(nao listado)")
    else:
        print("ECP 8060 offline")
    st = http_get("http://%s:45679/status" % TV) if port_open(TV, 45679) else "(Doom parado/porta 45679 fechada)"
    print("doom:", st[:420])
    if port_open(TV, 2222):
        o = tvcmd("echo F=$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null) L=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)")
        print("superroot:", o.strip().splitlines()[-1] if o.strip() else "?")

def do_doom():
    print("== abrindo Doom na TV (root/patch automatico) ==")
    if os.name == "nt":
        ssh = shutil.which("ssh") or r"C:\Windows\System32\OpenSSH\ssh.exe"
        cmd = [ssh, "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", LINUX_HOST,
               "ROKU_HOST=%s bash %s" % (TV, LINUX_RUN)]
        print("via Linux (%s): %s" % (LINUX_HOST, LINUX_RUN))
    else:
        cmd = ["bash", os.path.join(REPO, "apps", "doom-ndk", "run.sh")]
    env = dict(os.environ, ROKU_HOST=TV)
    try:
        p = subprocess.run(cmd, env=env, timeout=120)
        if p.returncode != 0:
            print("ERRO: run.sh retornou %d" % p.returncode)
            return False
    except Exception as e:
        print("ERRO ao abrir Doom: %s" % e)
        return False
    time.sleep(1.0)
    return True

def stop_tv_mirror(mounted_flag=None):
    try:
        tvcmd('P=$(cat /tmp/miragem_audio_listen.pid 2>/dev/null); [ -n "$P" ] && kill -INT "$P" 2>/dev/null; sleep 1; [ -n "$P" ] && kill -9 "$P" 2>/dev/null; rm -f /tmp/miragem_audio_listen.pid; for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = "fbserve" ] && kill ${p##*/} 2>/dev/null; done; echo STOPPED')
        tvcmd('if [ -f /tmp/miragem_audio_mounted ]; then umount /tmp/alp/dev 2>/dev/null; umount /tmp/alp 2>/dev/null; losetup -d /dev/loop30 2>/dev/null; rm -f /tmp/miragem_audio_mounted; fi; echo CLEAN')
    except Exception:
        pass

def start_tv_audio():
    cmd = (
        "M=/tmp/alp; LOOP=/dev/loop30; IMG=\"/media/RW/ext1:/alpine/alpine.img\"\n"
        "mkdir -p $M\n"
        "if grep -q \" $M \" /proc/mounts; then printf 'EXIST%s\\n' ED; else\n"
        "  [ -f \"$IMG\" ] || { printf 'NO%s\\n' IMG; exit 0; }\n"
        "  [ -b $LOOP ] || mknod $LOOP b 7 30 2>/dev/null\n"
        "  CUR=$(cat /sys/block/loop30/loop/backing_file 2>/dev/null || true)\n"
        "  [ -z \"$CUR\" ] && losetup $LOOP \"$IMG\" 2>/dev/null\n"
        "  if mount $LOOP $M 2>/dev/null; then touch /tmp/miragem_audio_mounted; printf 'MOUNT%s\\n' ED; else printf 'MOUNTFAIL\\n'; fi\n"
        "fi\n"
        "mkdir -p $M/dev $M/proc\n"
        "grep -q \" $M/dev \" /proc/mounts || mount --bind /dev $M/dev 2>/dev/null\n"
        "P=$(cat /tmp/miragem_audio_listen.pid 2>/dev/null); [ -n \"$P\" ] && kill -9 \"$P\" 2>/dev/null\n"
        "rm -f /tmp/miragem_audio_listen.pid\n"
        "chroot $M /usr/bin/ffmpeg -hide_banner -loglevel error -f alsa -i hw:0,1 -ac 2 -ar 48000 -f s16le \"tcp://0.0.0.0:__PORT__?listen=1\" </dev/null >/tmp/miragem_audio_listen.log 2>&1 &\n"
        "echo $! >/tmp/miragem_audio_listen.pid\n"
        "printf 'AUDIO_%s\\n' LISTEN_STARTED\n"
    )
    cmd = cmd.replace("__PORT__", str(AUDIO_PORT))
    out = tvcmd(cmd, timeout=30)
    # tokens sao montados com printf para nao aparecerem no echo do comando
    mounted = ("\nMOUNTED\n" in out or out.startswith("MOUNTED\n") or "MOUNTED\r" in out)
    if "AUDIO_LISTEN_STARTED" not in out:
        print("AVISO: nao consegui iniciar o audio na TV (chroot/ALSA). Seguindo so video.")
        print("  log:", out.strip()[-300:])
        return None
    return mounted

def do_mirror():
    if not ensure_root():
        return 1
    if not ensure_2323():
        print("ERRO: nao consegui abrir a 2323 (root/ra6).")
        return 1
    env = dict(os.environ, ROKU_HOST=TV)
    print("== enviando fbserve para a TV ==")
    p = subprocess.run([PY, os.path.join(HERE, "tvput.py"), "/tmp/fbserve", FBIN], env=env)
    if p.returncode != 0:
        print("ERRO no upload do fbserve")
        return 1
    print("== iniciando espelho na TV (LZ4 640x360 -> 1280x720, 30fps) ==")
    cmd = ("chmod 755 /tmp/fbserve; "
           "for p in /proc/[0-9]*; do [ \"$(cat $p/comm 2>/dev/null)\" = \"fbserve\" ] && kill ${p##*/} 2>/dev/null; done; "
           "rm -f /tmp/fbserve.log; "
           "nohup /tmp/fbserve -d /dev/fb1 -p %d -f 30 -16 -z -s 2 >/tmp/fbserve.log 2>&1 </dev/null & "
           "echo FB_STARTED" % SCREEN_PORT)
    out = tvcmd(cmd)
    if "FB_STARTED" not in out:
        print("AVISO: fbserve pode nao ter iniciado:", out[-200:])
    time.sleep(0.8)

    audio_proc = None
    rc = 0
    try:
        mounted = start_tv_audio()
        ffplay = shutil.which("ffplay")
        if mounted is not None:
            time.sleep(1.5)
            if ffplay:
                acmd = [ffplay, "-hide_banner", "-loglevel", "error", "-nodisp", "-autoexit",
                        "-f", "s16le", "-ar", "48000", "-ch_layout", "stereo",
                        "-i", "tcp://%s:%d" % (TV, AUDIO_PORT)]
                try:
                    audio_proc = subprocess.Popen(acmd, stdin=subprocess.DEVNULL,
                                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                except Exception as e:
                    print("AVISO: ffplay audio falhou:", e)
            else:
                print("AVISO: ffplay nao encontrado para tocar o audio.")
        vcmd = [PY, TVSCREEN, "--host", TV, "--port", str(SCREEN_PORT), "--scale", "2"]
        if os.environ.get("MIRAGEM_MIRROR_TEST") == "1":
            print("== modo teste: aguardando 2s e encerrando ==")
            time.sleep(2.0)
        else:
            print("== abrindo janela do espelho (feche a janela ou Ctrl-C para sair) ==")
            rc = subprocess.call(vcmd, env=env)
    except KeyboardInterrupt:
        rc = 0
    except Exception as e:
        print("ERRO no espelho:", e)
        rc = 1
    finally:
        if audio_proc is not None:
            try:
                audio_proc.terminate(); audio_proc.wait(timeout=2)
            except Exception:
                try: audio_proc.kill()
                except Exception: pass
        print("== encerrando espelho/audio ==")
        stop_tv_mirror()
    return rc

def main():
    act = (sys.argv[1] if len(sys.argv) > 1 else "status").lower()
    if act == "status":
        do_status()
    elif act == "doom":
        return 0 if do_doom() else 1
    elif act == "mirror":
        return do_mirror()
    elif act == "stop":
        stop_tv_mirror(True)
        print("espelho/audio encerrados na TV.")
    else:
        print("uso: miragem_cli.py {doom|mirror|status|stop}")
        return 2
    return 0

if __name__ == "__main__":
    sys.exit(main())
