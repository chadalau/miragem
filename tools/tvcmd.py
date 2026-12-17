#!/usr/bin/env python3
import os,socket,sys,time
HOST=os.environ.get('ROKU_HOST','192.168.1.100')
PORT=int(os.environ.get('ROKU_PORT','2222'))
cmd=' '.join(sys.argv[1:]).rstrip('\r\n \t')
s=socket.create_connection((HOST,PORT),timeout=6); s.settimeout(1.0)
time.sleep(0.9)
try: s.recv(4096)
except Exception: pass
mark='__M%d__'%int(time.time()*1000)
_mid=len(mark)//2
_p1=mark[:_mid]; _p2=mark[_mid:]
# O echo do terminal quebra linhas longas; montamos o marcador em duas partes
# para a linha digitada nao conter o marcador inteiro (so a saida contem).
s.sendall((cmd+"; printf '%s%s\\n' '"+_p1+"' '"+_p2+"'\n").encode())
out=b''; t0=time.time()
while time.time()-t0<25:
    try:
        d=s.recv(65536)
        if not d: break
        out+=d
        if mark.encode() in out: break
    except socket.timeout: continue
    except Exception: break
s.close()
txt=out.decode('utf-8','replace'); i=txt.rfind(mark)
print(txt[:i] if i>=0 else txt)
