cmake_minimum_required(VERSION 3.22.1)
project(jamesdsp_jni LANGUAGES C)

set(JDSP_DIR "${CMAKE_CURRENT_LIST_DIR}/../../../../../../shared/vendor/libjamesdsp")

file(GLOB_RECURSE JDSP_CORE_SOURCES
    "${JDSP_DIR}/jdsp/*.c"
)

add_library(jamesdsp_jni SHARED
    "${CMAKE_CURRENT_LIST_DIR}/jamesdsp_jni.c"
    "${JDSP_DIR}/jdsp_anylisten_bridge.c"
    "${JDSP_DIR}/PrintfStdOutExtension.c"
    "${JDSP_DIR}/EELStdOutExtension.c"
    "${JDSP_DIR}/JdspImpResToolbox.c"
    ${JDSP_CORE_SOURCES}
)

target_include_directories(jamesdsp_jni PRIVATE
    "${JDSP_DIR}"
    "${JDSP_DIR}/jdsp"
)

target_compile_definitions(jamesdsp_jni PRIVATE
    LIBJAMESDSP_PLUGIN
    CUSTOM_CMD
    printf=redirected_printf
    ANDROID_LOG_INFO=0
)

target_compile_options(jamesdsp_jni PRIVATE
    -std=gnu11
    -O3
    -fno-math-errno
    -fno-trapping-math
    -fvisibility=hidden
    -w
)

find_library(LOG_LIB log)
target_link_libraries(jamesdsp_jni PRIVATE
    ${LOG_LIB}
    m
)
