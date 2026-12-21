#!/bin/sh
# Move rootagent + GhostLock helper processes out of the app plugin cgroup.
echo "START uid=$(id -u) pid=$$ mnt_self=$(readlink /proc/self/ns/mnt 2>/dev/null)"
moved_gx=0; fail_gx=0; firstgx=""
for p in /proc/[0-9]*; do
  pid=${p#/proc/}
  comm=$(/bin/busybox cat "$p/comm" 2>/dev/null)
  if [ "$comm" = "gx_bind_soft" ]; then
    [ -z "$firstgx" ] && firstgx=$pid
    echo "$pid" > /dev/cgroup/memory/tasks 2>/dev/null
    rc=$?
    if [ $rc -eq 0 ]; then moved_gx=$((moved_gx+1)); else fail_gx=$((fail_gx+1)); echo "MOVEFAIL gx $pid rc=$rc"; fi
  fi
done
echo "GX moved=$moved_gx fail=$fail_gx first=$firstgx"
if [ -n "$firstgx" ] && [ -d "/proc/$firstgx" ]; then
  echo "GXINFO $firstgx root=$(readlink /proc/$firstgx/root) cwd=$(readlink /proc/$firstgx/cwd) cg=$(/bin/busybox tr '\n' ';' < /proc/$firstgx/cgroup) fds=$(/bin/busybox ls /proc/$firstgx/fd 2>/dev/null | /bin/busybox tr '\n' ' ')"
  for fd in /proc/$firstgx/fd/*; do echo "  FD $fd -> $(readlink $fd 2>/dev/null)"; done
fi
for p in /proc/[0-9]*; do
  pid=${p#/proc/}
  comm=$(/bin/busybox cat "$p/comm" 2>/dev/null)
  [ "$comm" = "ra6" ] || continue
  cmd=$(/bin/busybox tr '\0' ' ' < "$p/cmdline" 2>/dev/null)
  case "$cmd" in
    *"bindsh 2222"*|*"bind 2323"*)
      echo "$pid" > /dev/cgroup/memory/tasks 2>/dev/null
      echo "RA6 $pid rc=$? cg=$(/bin/busybox tr '\n' ';' < /proc/$pid/cgroup 2>/dev/null) root=$(readlink /proc/$pid/root 2>/dev/null) cwd=$(readlink /proc/$pid/cwd 2>/dev/null) ppid=$(/bin/busybox awk '/^PPid:/{print $2}' /proc/$pid/status 2>/dev/null) fds=$(/bin/busybox ls /proc/$pid/fd 2>/dev/null | /bin/busybox tr '\n' ' ')"
      ;;
  esac
done
echo "END"
