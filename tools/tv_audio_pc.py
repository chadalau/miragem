#!/usr/bin/env python3
"""tv_audio_pc.py - recebe o PCM da TV (TCP) e toca no PC (pw-play/ffplay).
Usado por tools/screen_audio.sh para o espelho ao vivo com audio."""
import argparse, os, shutil, signal, socket, subprocess, sys, threading, time

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=2390)
    ap.add_argument("--save", default=None, help="opcional: salvar PCM cru recebido")
    args = ap.parse_args()
    if shutil.which("pw-play"):
        player = ["pw-play", "-a", "--format=s16", "--rate=48000", "--channels=2", "--latency=100ms", "-"]
    elif shutil.which("ffplay"):
        player = ["ffplay", "-hide_banner", "-loglevel", "error", "-nodisp", "-autoexit",
                  "-f", "s16le", "-ar", "48000", "-ch_layout", "stereo", "-i", "pipe:0"]
    else:
        player = None
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("0.0.0.0", args.port)); srv.listen(4)
    print("tv_audio_pc: listening 0.0.0.0:%d player=%s" % (args.port, player[0] if player else "none"), flush=True)
    proc = subprocess.Popen(player, stdin=subprocess.PIPE) if player else None
    savef = open(args.save, "wb") if args.save else None
    stop = {"v": False}
    def on_sig(sig, frame):
        stop["v"] = True
        try: srv.close()
        except Exception: pass
    signal.signal(signal.SIGTERM, on_sig); signal.signal(signal.SIGINT, on_sig)
    srv.settimeout(0.5)
    try:
        while not stop["v"]:
            try:
                c, a = srv.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            print("tv_audio_pc: conexao de %s:%d" % (a[0], a[1]), flush=True)
            c.settimeout(1.0)
            while not stop["v"]:
                try:
                    d = c.recv(32768)
                except socket.timeout:
                    continue
                except OSError:
                    break
                if not d:
                    break
                if savef:
                    savef.write(d); savef.flush()
                if proc and proc.stdin:
                    try:
                        proc.stdin.write(d); proc.stdin.flush()
                    except Exception:
                        pass
            try: c.close()
            except Exception: pass
    finally:
        try: srv.close()
        except Exception: pass
        if savef:
            try: savef.close()
            except Exception: pass
        if proc:
            try: proc.stdin.close()
            except Exception: pass
            try: proc.wait(timeout=2)
            except Exception:
                try: proc.terminate()
                except Exception: pass
if __name__ == "__main__":
    main()
