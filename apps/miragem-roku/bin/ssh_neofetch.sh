#!/bin/sh
# neofetch.sh - mini neofetch POSIX (BusyBox ash) para o SSH da TV Roku.
# Instalado em /nvram/miragem/ssh/neofetch; restaurado por start.sh em
# /tmp/miragem/ssh/home/neofetch (e /tmp/miragem/ssh/bin/neofetch).
# Sem dependencias de bash: usa /proc, uname, ifconfig, awk e df do BusyBox.
ESC=$(printf '\033')
RESET="${ESC}[0m"
BLUE="${ESC}[1;34m"
PURPLE="${ESC}[1;35m"
CYAN="${ESC}[1;36m"
GRAY="${ESC}[1;30m"
NC="${ESC}[0m"

H=$(hostname 2>/dev/null || cat /proc/sys/kernel/hostname 2>/dev/null || echo roku)
[ -n "$H" ] || H=roku
ARCH=$(uname -m 2>/dev/null || echo "?")
KERNEL=$(uname -r 2>/dev/null || echo "?")
SOC=$(tr -d '\0' < /proc/device-tree/model 2>/dev/null | tr -d '\r\n')
[ -n "$SOC" ] || SOC="Roku TV"

OSVER=""; BUILD=""
if [ -r /tmp/miragem/target.env ]; then
    OSVER=$(sed -n 's/^os=//p' /tmp/miragem/target.env 2>/dev/null | head -1)
    BUILD=$(sed -n 's/^build=//p' /tmp/miragem/target.env 2>/dev/null | head -1)
fi
if [ -z "$BUILD" ] && [ -r /etc/build-info ]; then
    BUILD=$(head -1 /etc/build-info 2>/dev/null | sed 's/_@.*//')
fi
[ -n "$OSVER" ] || OSVER="15.0.4"
[ -n "$BUILD" ] || BUILD="?"

UP=$(awk '{s=int($1); d=int(s/86400); h=int((s%86400)/3600); m=int((s%3600)/60); if(d>0) printf "%dd %dh %dm",d,h,m; else if(h>0) printf "%dh %dm",h,m; else printf "%dm",m}' /proc/uptime 2>/dev/null)
[ -n "$UP" ] || UP="?"

NCPU=$(grep -c '^processor' /proc/cpuinfo 2>/dev/null)
[ -n "$NCPU" ] || NCPU=1
PART=$(awk -F: '/CPU part/{gsub(/[ \t]+/,"",$2); print $2; exit}' /proc/cpuinfo 2>/dev/null)
case "$PART" in
    0xd05) CORE="Cortex-A55" ;;
    0xd03) CORE="Cortex-A53" ;;
    0xd08) CORE="Cortex-A72" ;;
    *) CORE=$(awk -F: '/model name/{gsub(/^[ \t]+/,"",$2); print $2; exit}' /proc/cpuinfo 2>/dev/null) ;;
esac
[ -n "$CORE" ] || CORE="ARMv7"

MEMLINE=$(awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{if(t>0){u=t-a; printf "%d MiB / %d MiB (%d%%)", u/1024, t/1024, (u*100)/t}}' /proc/meminfo 2>/dev/null)
[ -n "$MEMLINE" ] || MEMLINE="?"

TMPLINE=$(df -k /tmp 2>/dev/null | awk 'NR==2{t=$2; f=$4; printf "%d MiB livres / %d MiB", f/1024, t/1024}')
[ -n "$TMPLINE" ] || TMPLINE="?"

IP=$(ifconfig eth0 2>/dev/null | sed -n 's/.*inet addr:\([0-9.]*\).*/\1/p' | head -1)
[ -n "$IP" ] || IP="?"

FT=$(cat /proc/sys/kernel/grsecurity/chroot_findtask 2>/dev/null)
LK=$(cat /proc/sys/kernel/grsecurity/grsec_lock 2>/dev/null)
MT=$(cat /proc/sys/kernel/grsecurity/chroot_deny_mount 2>/dev/null)
UIDN=$(id -u 2>/dev/null || echo "?")
if [ "$UIDN" = 0 ]; then ROOTST="root"; else ROOTST="uid $UIDN"; fi
if [ "$FT" = 0 ] && [ "$LK" = 0 ]; then
    ROOTST="$ROOTST + superroot (F=0 L=0 M=${MT:-?})"
elif [ "$FT" = 0 ]; then
    ROOTST="$ROOTST (F=0, superroot parcial L=${LK:-?} M=${MT:-?})"
else
    ROOTST="$ROOTST (sem superroot)"
fi

APPS=0
for mf in /nvram/miragem/apps/*.meta; do
    [ -f "$mf" ] && APPS=$((APPS + 1))
done

BBV=$(busybox 2>&1 | head -1 | awk '{print $2}' 2>/dev/null)
[ -n "$BBV" ] || BBV="?"

IL() { # $1=label $2=valor -> string formatada com cor
    printf '%s%-9s%s %s' "$BLUE" "$1" "$NC" "$2"
}

I_TITLE="$(printf '%sroot@%s%s' "$BLUE" "$NC" "$H")"
I_SEP="$(printf '%s-------------------%s' "$GRAY" "$NC")"
I_OS="$(IL "OS" "Roku OS ${OSVER} (${BUILD})")"
I_HOST="$(IL "Host" "Roku TV ${SOC}")"
I_KERNEL="$(IL "Kernel" "${KERNEL} ${ARCH}")"
I_UPTIME="$(IL "Uptime" "${UP}")"
I_SHELL="$(IL "Shell" "sh (BusyBox ${BBV})")"
I_CPU="$(IL "CPU" "${CORE} x${NCPU}")"
I_MEM="$(IL "Memory" "${MEMLINE}")"
I_DISK="$(IL "Disk" "/tmp tmpfs: ${TMPLINE}")"
I_NET="$(IL "Network" "eth0: ${IP}")"
I_ROOT="$(IL "Root" "${ROOTST}")"
I_APPS="$(IL "Apps" "${APPS} apps no Miragem")"
I_SSH="$(IL "SSH" "Dropbear :22 (chave ou senha)")"
I_MIR="$(IL "Miragem" "github.com/teogabrielofc/miragem")"

pair() { # $1=cor logo $2=logo $3=info ja colorida
    printf '%s%-27s%s  %s\n' "$1" "$2" "$RESET" "$3"
}
solo() { # $1=info sem logo
    printf '%-27s  %s\n' "" "$1"
}

pair "$PURPLE" "     .--------------------." "$I_TITLE"
pair "$PURPLE" "    /                    \\" "$I_SEP"
pair "$CYAN"   "   |  .----------------.  |" "$I_OS"
pair "$CYAN"   "   |  |   ROKU  TV     |  |" "$I_HOST"
pair "$CYAN"   "   |  |  MIRAGEM  .sh  |  |" "$I_KERNEL"
pair "$CYAN"   "   |  |   ~~~~~~~~~~   |  |" "$I_UPTIME"
pair "$CYAN"   "   |  '----------------'  |" "$I_SHELL"
pair "$PURPLE" "   |    o          o      |" "$I_CPU"
pair "$PURPLE" "   '----------------------'" "$I_MEM"
pair "$PURPLE" "       ||          ||" "$I_DISK"
pair "$PURPLE" "      _||_        _||_" "$I_NET"
solo "$I_ROOT"
solo "$I_APPS"
solo "$I_SSH"
solo "$I_MIR"

printf '\n   '
i=0
while [ "$i" -lt 8 ]; do
    printf '%s[4%dm   ' "$ESC" "$i"
    i=$((i + 1))
done
printf '%s\n' "$RESET"
printf '   '
i=0
while [ "$i" -lt 8 ]; do
    printf '%s[10%dm   ' "$ESC" "$i"
    i=$((i + 1))
done
printf '%s\n' "$RESET"
