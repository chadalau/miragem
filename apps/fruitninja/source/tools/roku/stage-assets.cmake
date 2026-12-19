# Roku build-time asset staging wrapper (invoked by fn_asset_staging in the
# root CMakeLists.txt via `cmake -P`).
#
# Unlike the host/webOS staging step, this treats a missing proprietary
# FruitNinjaBada/Data directory as a non-fatal "compile-only build" skip so
# the Roku port can be cross-compiled and smoke-tested without the game dump.
# When Data IS present (user supplied their own Bada dump at the repo root),
# it runs the normal SVG->WebP widget generation and host staging (WebP
# textures + raw .wav.pcm audio) exactly like the desktop build.

if (NOT DEFINED SRC OR NOT DEFINED DST OR NOT DEFINED PYTHON)
    message(FATAL_ERROR "stage-assets.cmake: SRC, DST and PYTHON must be defined")
endif()

if (NOT EXISTS "${SRC}/FruitNinjaBada/Data")
    message(STATUS "[roku] FruitNinjaBada/Data not present -- skipping asset staging "
                   "(compile-only build; copy your own Data to USB at runtime)")
    return()
endif()

find_program(_fn_roku_make_dir mkdir)
file(MAKE_DIRECTORY "${DST}")

execute_process(
    COMMAND "${PYTHON}" "${SRC}/tools/assets/svg-to-webp.py" "${SRC}"
    RESULT_VARIABLE _fn_roku_svg_rc)
if (NOT _fn_roku_svg_rc EQUAL 0)
    message(FATAL_ERROR "[roku] svg-to-webp.py failed (rc=${_fn_roku_svg_rc})")
endif()

execute_process(
    COMMAND "${PYTHON}" "${SRC}/tools/assets/stage-assets.py" "${SRC}" "${DST}"
    RESULT_VARIABLE _fn_roku_stage_rc)
if (NOT _fn_roku_stage_rc EQUAL 0)
    message(FATAL_ERROR "[roku] stage-assets.py failed (rc=${_fn_roku_stage_rc})")
endif()
