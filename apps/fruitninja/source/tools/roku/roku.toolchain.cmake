# CMake toolchain for the Roku NDK port of Fruit Ninja.
#
# CRITICAL ABI: Roku OS 15 (H536X) ships glibc 2.38 / libstdc++ / libm /
# libgcc_s built for the SOFT-FLOAT calling convention (ELF e_flags
# 0x5000200). The Debian arm-linux-gnueabihf cross toolchain defaults to
# hard-float (0x5000400), which Roku's ld-linux.so.3 rejects for DSOs and
# which mis-calls libm/libc. Everything is therefore compiled with
#   -march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp
# (VFP/NEON instructions, soft-float AAPCS calling convention), with a
# gnu/stubs-soft.h header shim, crt objects stripped of their hard-float
# .ARM.attributes, and linked against the TV's soft-float glibc/libstdc++
# libraries (dynamic, never the toolchain's hard-float libstdc++.a).
#
# Usage:
#   cmake -S . -B build/roku -G Ninja \
#         -DCMAKE_TOOLCHAIN_FILE=tools/roku/roku.toolchain.cmake \
#         -DFRUIT_PLATFORM_ROKU=ON -DFRUIT_GL_API=ES2 -DFN_TTF_BACKEND=stb
# or simply: bash tools/roku/build.sh
#
# Inputs (cache variables or environment):
#   ROKU_TC_ROOT      extracted Debian arm-linux-gnueabihf glibc toolchain
#                     (default: $ROKU_TC_ROOT or /home/teogabriel/tc/armhf-glibc)
#   ROKU_TV_SYSROOT   TV runtime libs root with lib/libc.so.6, lib/ld-linux.so.3,
#                     lib/libm.so.6, usr/lib/libstdc++.so.6 (glibc 2.38,
#                     GLIBCXX 3.4.33; default /tmp/opencode/glibc-arm)

if (CMAKE_HOST_WIN32)
    message(FATAL_ERROR "roku.toolchain.cmake requires a Linux (or WSL) host toolchain")
endif()

set(CMAKE_SYSTEM_NAME Linux)
set(CMAKE_SYSTEM_PROCESSOR arm)

if (NOT DEFINED ROKU_TC_ROOT)
    if (DEFINED ENV{ROKU_TC_ROOT} AND NOT "$ENV{ROKU_TC_ROOT}" STREQUAL "")
        set(ROKU_TC_ROOT "$ENV{ROKU_TC_ROOT}")
    else()
        set(ROKU_TC_ROOT "/home/teogabriel/tc/armhf-glibc")
    endif()
endif()
set(ROKU_TC_ROOT "${ROKU_TC_ROOT}" CACHE PATH
    "arm-linux-gnueabihf glibc cross toolchain root")

if (NOT DEFINED ROKU_TV_SYSROOT)
    if (DEFINED ENV{ROKU_TV_SYSROOT} AND NOT "$ENV{ROKU_TV_SYSROOT}" STREQUAL "")
        set(ROKU_TV_SYSROOT "$ENV{ROKU_TV_SYSROOT}")
    else()
        set(ROKU_TV_SYSROOT "/tmp/opencode/glibc-arm")
    endif()
endif()
set(ROKU_TV_SYSROOT "${ROKU_TV_SYSROOT}" CACHE PATH
    "Roku TV glibc shared libraries root (lib/libc.so.6, lib/ld-linux.so.3, usr/lib/libstdc++.so.6)")

foreach(_fn_roku_tool gcc g++ ar ranlib strip objcopy objdump)
    if (NOT EXISTS "${ROKU_TC_ROOT}/usr/bin/arm-linux-gnueabihf-${_fn_roku_tool}")
        message(FATAL_ERROR
            "roku.toolchain.cmake: arm-linux-gnueabihf-${_fn_roku_tool} not found under "
            "ROKU_TC_ROOT='${ROKU_TC_ROOT}'. Set -DROKU_TC_ROOT=<path>.")
    endif()
endforeach()
if (NOT EXISTS "${ROKU_TV_SYSROOT}/lib/libc.so.6" OR
    NOT EXISTS "${ROKU_TV_SYSROOT}/lib/ld-linux.so.3" OR
    NOT EXISTS "${ROKU_TV_SYSROOT}/usr/lib/libstdc++.so.6")
    message(FATAL_ERROR
        "roku.toolchain.cmake: TV runtime libs (lib/libc.so.6, lib/ld-linux.so.3, "
        "usr/lib/libstdc++.so.6) not found under ROKU_TV_SYSROOT='${ROKU_TV_SYSROOT}'. "
        "Set -DROKU_TV_SYSROOT=<extracted Roku /lib + /usr/lib root>.")
endif()

# Marker so build.sh can detect a stale pre-softfp build tree and wipe it.
set(FN_ROKU_SOFTFP_ABI 1 CACHE INTERNAL "Roku softfp toolchain marker")

set(CMAKE_SYSROOT "${ROKU_TC_ROOT}")
set(CMAKE_FIND_ROOT_PATH "${ROKU_TC_ROOT}")
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)

# Do not let CMake inject host build-tree RPATHs for the imported SDL2 .so;
# the Roku target sets its own $ORIGIN/../lib RPATH explicitly.
set(CMAKE_SKIP_BUILD_RPATH TRUE)

# --- soft-float header shim ------------------------------------------------
# glibc's <gnu/stubs.h> includes <gnu/stubs-soft.h> when __ARM_PCS_VFP is not
# defined (softfp); the Debian sysroot only ships stubs-hard.h, so provide
# the soft-named copies from the build tree.
set(_fn_roku_shim "${CMAKE_BINARY_DIR}/roku-softfp-include")
file(MAKE_DIRECTORY "${_fn_roku_shim}/gnu")
configure_file("${ROKU_TC_ROOT}/usr/arm-linux-gnueabihf/include/gnu/stubs-hard.h"
    "${_fn_roku_shim}/gnu/stubs-soft.h" COPYONLY)
configure_file("${ROKU_TC_ROOT}/usr/arm-linux-gnueabihf/include/gnu/lib-names-hard.h"
    "${_fn_roku_shim}/gnu/lib-names-soft.h" COPYONLY)

# --- crt objects stripped of hard-float .ARM.attributes ---------------------
# crt1/crti/crtn from the TV glibc-dev tree (or the TC fallback) and
# crtbegin/crtend from GCC are hard-float-tagged; stripping .ARM.attributes
# keeps the linker from marking the output executable hard-float.
set(_fn_roku_crt "${CMAKE_BINARY_DIR}/roku-crt")
file(MAKE_DIRECTORY "${_fn_roku_crt}")
set(_fn_roku_crt_base "${ROKU_TV_SYSROOT}/root/usr/arm-linux-gnueabihf/lib")
if (NOT EXISTS "${_fn_roku_crt_base}/crt1.o")
    set(_fn_roku_crt_base "${ROKU_TC_ROOT}/usr/arm-linux-gnueabihf/lib")
endif()
set(_fn_roku_objcopy_env
    "${CMAKE_COMMAND}" -E env "LD_LIBRARY_PATH=${ROKU_TC_ROOT}/usr/lib/x86_64-linux-gnu")
foreach(_fn_roku_crtname crt1.o crti.o crtn.o)
    if (NOT EXISTS "${_fn_roku_crt_base}/${_fn_roku_crtname}")
        message(FATAL_ERROR "roku.toolchain.cmake: missing ${_fn_roku_crt_base}/${_fn_roku_crtname}")
    endif()
    configure_file("${_fn_roku_crt_base}/${_fn_roku_crtname}"
        "${_fn_roku_crt}/${_fn_roku_crtname}" COPYONLY)
    execute_process(
        COMMAND ${_fn_roku_objcopy_env}
            "${ROKU_TC_ROOT}/usr/bin/arm-linux-gnueabihf-objcopy"
            --remove-section=.ARM.attributes
            "${_fn_roku_crt}/${_fn_roku_crtname}"
        RESULT_VARIABLE _fn_roku_rc)
    if (NOT _fn_roku_rc EQUAL 0)
        message(FATAL_ERROR "roku.toolchain.cmake: objcopy failed for ${_fn_roku_crtname}")
    endif()
endforeach()

execute_process(
    COMMAND ${_fn_roku_objcopy_env}
        "${ROKU_TC_ROOT}/usr/bin/arm-linux-gnueabihf-g++"
        "--sysroot=${ROKU_TC_ROOT}" -print-file-name=crtbegin.o
    OUTPUT_VARIABLE _fn_roku_crtbegin
    OUTPUT_STRIP_TRAILING_WHITESPACE
    RESULT_VARIABLE _fn_roku_rc)
if (NOT _fn_roku_rc EQUAL 0 OR NOT EXISTS "${_fn_roku_crtbegin}")
    file(GLOB _fn_roku_crtbegin_cands
        "${ROKU_TC_ROOT}/usr/lib/gcc-cross/arm-linux-gnueabihf/*/crtbegin.o")
    list(GET _fn_roku_crtbegin_cands 0 _fn_roku_crtbegin)
endif()
get_filename_component(_fn_roku_gcc_libdir "${_fn_roku_crtbegin}" DIRECTORY)
if (NOT EXISTS "${_fn_roku_gcc_libdir}/crtbegin.o")
    message(FATAL_ERROR "roku.toolchain.cmake: could not locate GCC crtbegin.o (got '${_fn_roku_crtbegin}')")
endif()
foreach(_fn_roku_crtname crtbegin.o crtend.o crtbeginS.o crtendS.o)
    configure_file("${_fn_roku_gcc_libdir}/${_fn_roku_crtname}"
        "${_fn_roku_crt}/${_fn_roku_crtname}" COPYONLY)
    execute_process(
        COMMAND ${_fn_roku_objcopy_env}
            "${ROKU_TC_ROOT}/usr/bin/arm-linux-gnueabihf-objcopy"
            --remove-section=.ARM.attributes
            "${_fn_roku_crt}/${_fn_roku_crtname}"
        RESULT_VARIABLE _fn_roku_rc)
    if (NOT _fn_roku_rc EQUAL 0)
        message(FATAL_ERROR "roku.toolchain.cmake: objcopy failed for ${_fn_roku_crtname}")
    endif()
endforeach()

# --- TV library linker scripts ---------------------------------------------
# Resolve -lc/-lm/-ldl/-lpthread/-lrt/-lstdc++/-lgcc_s/-latomic to the TV's
# soft-float glibc 2.38 libraries (never the newer/hard-float cross sysroot
# copies). libc.so is a GROUP with libc_nonshared.a (atexit) and TV ld-linux.
set(_fn_roku_tvlib "${CMAKE_BINARY_DIR}/roku-tvlib")
file(MAKE_DIRECTORY "${_fn_roku_tvlib}")
set(_fn_roku_libc_nonshared "${ROKU_TV_SYSROOT}/root/usr/arm-linux-gnueabihf/lib/libc_nonshared.a")
if (NOT EXISTS "${_fn_roku_libc_nonshared}")
    set(_fn_roku_libc_nonshared "${ROKU_TC_ROOT}/usr/arm-linux-gnueabihf/lib/libc_nonshared.a")
endif()
if (NOT EXISTS "${_fn_roku_libc_nonshared}")
    message(FATAL_ERROR "roku.toolchain.cmake: libc_nonshared.a not found")
endif()
file(WRITE "${_fn_roku_tvlib}/libc.so"
"GROUP ( ${ROKU_TV_SYSROOT}/lib/libc.so.6 ${_fn_roku_libc_nonshared} AS_NEEDED ( ${ROKU_TV_SYSROOT}/lib/ld-linux.so.3 ) )\n")
foreach(_fn_roku_pair
        "m:libm.so.6"
        "dl:libdl.so.2"
        "pthread:libpthread.so.0"
        "rt:librt.so.1"
        "gcc_s:libgcc_s.so.1"
        "atomic:libatomic.so.1")
    string(REPLACE ":" ";" _fn_roku_parts "${_fn_roku_pair}")
    list(GET _fn_roku_parts 0 _fn_roku_lname)
    list(GET _fn_roku_parts 1 _fn_roku_soname)
    if (EXISTS "${ROKU_TV_SYSROOT}/lib/${_fn_roku_soname}")
        file(WRITE "${_fn_roku_tvlib}/lib${_fn_roku_lname}.so"
            "INPUT ( ${ROKU_TV_SYSROOT}/lib/${_fn_roku_soname} )\n")
    endif()
endforeach()
file(WRITE "${_fn_roku_tvlib}/libstdc++.so"
    "INPUT ( ${ROKU_TV_SYSROOT}/usr/lib/libstdc++.so.6 )\n")

# --- tool wrappers ----------------------------------------------------------
# Wrap gcc/g++ with softfp flags, the header shim, stripped crt objects and
# explicit TV libs; wrap binutils only to set the host LD_LIBRARY_PATH the
# extracted Debian cross binutils need.
set(_fn_roku_wrap_dir "${CMAKE_BINARY_DIR}/roku-toolchain")
file(MAKE_DIRECTORY "${_fn_roku_wrap_dir}")

foreach(_fn_roku_tool ar ranlib strip nm objcopy objdump)
    set(_fn_roku_real "${ROKU_TC_ROOT}/usr/bin/arm-linux-gnueabihf-${_fn_roku_tool}")
    set(_fn_roku_wrap "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-${_fn_roku_tool}")
    file(WRITE "${_fn_roku_wrap}"
"#!/bin/bash
ROOT='${ROKU_TC_ROOT}'
export LD_LIBRARY_PATH=\"\$ROOT/usr/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}\"
exec '${_fn_roku_real}' \"\$@\"
")
    execute_process(COMMAND chmod +x "${_fn_roku_wrap}")
endforeach()

set(_fn_roku_compiler_tpl [==[#!/bin/bash
ROOT='@ROKU_TC_ROOT@'
TVLIB='@ROKU_TVLIB_DIR@'
CRT='@ROKU_CRT_DIR@'
SHIM='@ROKU_SOFTFP_INC@'
REAL='@ROKU_REAL@'
export LD_LIBRARY_PATH="$ROOT/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
CFLAGS_COMMON=(--sysroot="$ROOT" -I"$SHIM" -march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp -fno-stack-protector)
mode=link
shared=0
for a in "$@"; do
    case "$a" in
        -c|-S|-E|-M|-MM|-fsyntax-only|-dM) mode=compile ;;
        -shared) shared=1 ;;
        --version|-dump*|-print*|--help) mode=info ;;
        -v) if [ "$#" -eq 1 ]; then mode=info; fi ;;
    esac
done
if [ "$mode" = info ]; then
    exec "$REAL" "$@"
fi
if [ "$mode" = compile ]; then
    exec "$REAL" "${CFLAGS_COMMON[@]}" "$@"
fi
if [ "$shared" = 1 ]; then
    exec "$REAL" "${CFLAGS_COMMON[@]}" -nostdlib -Wl,--no-warn-mismatch \
        -Wl,--allow-shlib-undefined \
        "$CRT/crti.o" "$CRT/crtbeginS.o" "$@" "$CRT/crtendS.o" "$CRT/crtn.o" \
        -L"$TVLIB" @ROKU_EXTRA_LIBS@
fi
exec "$REAL" "${CFLAGS_COMMON[@]}" -nostdlib -no-pie -Wl,--no-warn-mismatch \
    -Wl,--allow-shlib-undefined -Wl,--dynamic-linker=/lib/ld-linux.so.3 \
    "$CRT/crt1.o" "$CRT/crti.o" "$CRT/crtbegin.o" "$@" "$CRT/crtend.o" "$CRT/crtn.o" \
    -L"$TVLIB" @ROKU_EXTRA_LIBS@
]==])

foreach(_fn_roku_lang gcc g++)
    if (_fn_roku_lang STREQUAL "g++")
        set(_fn_roku_extra "-lstdc++ -latomic -lc -lm -ldl -lpthread -lrt -lgcc_s")
    else()
        set(_fn_roku_extra "-latomic -lc -lm -ldl -lpthread -lrt -lgcc_s")
    endif()
    set(_fn_roku_content "${_fn_roku_compiler_tpl}")
    string(REPLACE "@ROKU_TC_ROOT@" "${ROKU_TC_ROOT}" _fn_roku_content "${_fn_roku_content}")
    string(REPLACE "@ROKU_TVLIB_DIR@" "${_fn_roku_tvlib}" _fn_roku_content "${_fn_roku_content}")
    string(REPLACE "@ROKU_CRT_DIR@" "${_fn_roku_crt}" _fn_roku_content "${_fn_roku_content}")
    string(REPLACE "@ROKU_SOFTFP_INC@" "${_fn_roku_shim}" _fn_roku_content "${_fn_roku_content}")
    string(REPLACE "@ROKU_REAL@" "${ROKU_TC_ROOT}/usr/bin/arm-linux-gnueabihf-${_fn_roku_lang}" _fn_roku_content "${_fn_roku_content}")
    string(REPLACE "@ROKU_EXTRA_LIBS@" "${_fn_roku_extra}" _fn_roku_content "${_fn_roku_content}")
    set(_fn_roku_wrap "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-${_fn_roku_lang}")
    file(WRITE "${_fn_roku_wrap}" "${_fn_roku_content}")
    execute_process(COMMAND chmod +x "${_fn_roku_wrap}")
endforeach()

set(CMAKE_C_COMPILER   "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-gcc")
set(CMAKE_CXX_COMPILER "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-g++")
set(CMAKE_AR           "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-ar")
set(CMAKE_RANLIB       "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-ranlib")
set(CMAKE_STRIP        "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-strip")
set(CMAKE_OBJCOPY      "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-objcopy")
set(CMAKE_OBJDUMP      "${_fn_roku_wrap_dir}/arm-linux-gnueabihf-objdump")

# Also pass the ABI flags via CMake's own flag init (the wrapper enforces them
# regardless; this keeps compile_commands.json / cache self-describing).
set(CMAKE_C_FLAGS_INIT   "-march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp")
set(CMAKE_CXX_FLAGS_INIT "-march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=softfp")
