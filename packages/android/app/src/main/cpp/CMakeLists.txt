cmake_minimum_required(VERSION 3.22.1)
project("anylisten_node_bridge")

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES
    IMPORTED_LOCATION "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so"
)

add_library(native-lib SHARED native-lib.cpp)

target_include_directories(native-lib PRIVATE
    "${NODEJS_MOBILE_DIR}/include/node"
)

find_library(log-lib log)

target_link_libraries(native-lib
    libnode
    ${log-lib}
)
