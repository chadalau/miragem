#!/usr/bin/env bash
# build_native.sh - compila o Doom (doomgeneric) para Roku NDK (ARMv7 musl static)
# Uso: bash build_native.sh [arm|pc]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
MODE="${1:-arm}"
SRC_LIST="am_map.c dummy.c doomdef.c doomstat.c dstrings.c d_event.c d_items.c d_iwad.c d_loop.c d_main.c d_mode.c d_net.c f_finale.c f_wipe.c g_game.c hu_lib.c hu_stuff.c info.c i_cdmus.c i_endoom.c i_joystick.c i_scale.c i_sound.c i_system.c i_timer.c memio.c m_argv.c m_bbox.c m_cheat.c m_config.c m_controls.c m_fixed.c m_menu.c m_misc.c m_random.c p_ceilng.c p_doors.c p_enemy.c p_floor.c p_inter.c p_lights.c p_map.c p_maputl.c p_mobj.c p_plats.c p_pspr.c p_saveg.c p_setup.c p_sight.c p_spec.c p_switch.c p_telept.c p_tick.c p_user.c r_bsp.c r_data.c r_draw.c r_main.c r_plane.c r_segs.c r_sky.c r_things.c sha1.c sounds.c statdump.c st_lib.c st_stuff.c s_sound.c tables.c v_video.c wi_stuff.c w_checksum.c w_file.c w_main.c w_wad.c z_zone.c w_file_stdc.c i_input.c i_video.c doomgeneric.c"
FLAGS="-O2 -fno-strict-aliasing -w -DDOOMGENERIC_RESX=320 -DDOOMGENERIC_RESY=200 -DCMAP256 -DFEATURE_SOUND -I$HERE/native/doomgeneric -I$HERE/native/doomopl"
FILES=""
for s in $SRC_LIST; do FILES="$FILES $HERE/native/doomgeneric/$s"; done
mkdir -p "$HERE/bin"
if [ "$MODE" = "pc" ]; then
    CC="${CC:-gcc}"
    OUT="${OUT:-/tmp/opencode/doom_ndk_pc}"
    EXTRA=""
else
    CC="${CC:-$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-gcc}"
    OUT="${OUT:-$HERE/bin/doom_ndk}"
    EXTRA="-static -no-pie"
fi
echo "CC=$CC OUT=$OUT"
nice -n 10 $CC $FLAGS $FILES "$HERE/native/doomgeneric_roku.c" "$HERE/native/sound_roku.c" "$HERE/native/doomgeneric/mus2mid.c" "$HERE/native/doomopl/opl3.c" "$HERE/native/doomopl/opl_queue.c" "$HERE/native/doomopl/midifile.c" "$HERE/native/doomopl/opl_roku.c" "$HERE/native/doomopl/i_oplmusic.c" -o "$OUT" $EXTRA -lm
if [ "$MODE" = "arm" ] && command -v "$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-strip" >/dev/null 2>&1; then
    "$HOME/tc/arm-linux-musleabihf-cross/bin/arm-linux-musleabihf-strip" "$OUT" || true
fi
ls -la "$OUT"
