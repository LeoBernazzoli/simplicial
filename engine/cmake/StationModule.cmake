# paperboat_add_station_module(<target> STATION_DIR <dir> SOURCES <file>... [INCLUDE_DIRS <dir>...] [TOOLKITS <library>...]
#                              [TOOLKIT_ABOUT "<name> <version> <sources>"...])
#
# A station module (#256): the station's own C++ (its main.cpp and domain code, unchanged) linked with the run
# core, the built-in toolkits, any TOOLKITS (static WebAssembly libraries) and the module's entry, as a WASI
# reactor named station.wasm that exports the station ABI (paperboat/system.h) and imports only WASI and
# paperboat_host.input. Beside it, station.wasm.json says what it is for a .pst's PACKAGE.json: the ABI it exports,
# what built it (wasi-sdk's version and the engine's), the hash of the station's sources (main.cpp, domain/) and the
# module's own sha256 (#303); with TOOLKIT_ABOUT (the toolkits it links by name, paperboat#392), their names, versions
# and sources' hashes too, in that hash and in station.wasm.json,
# written each time <target>_about is built (station_module_about.cmake). A WebAssembly build only (the engine's
# WASI build defines this function).

# system.h in the engine's sources, or in the installed WebAssembly SDK (<prefix>/lib/cmake/Paperboat, paperboat#300)
set(_pb_system_h "${CMAKE_CURRENT_LIST_DIR}/../core/include/paperboat/system.h")
if(NOT EXISTS "${_pb_system_h}")
  set(_pb_system_h "${CMAKE_CURRENT_LIST_DIR}/../../../include/paperboat/system.h")
endif()
file(STRINGS "${_pb_system_h}" _pb_abi_line REGEX "^#define PB_SYSTEM_ABI [0-9]+")
string(REGEX REPLACE "^#define PB_SYSTEM_ABI ([0-9]+).*" "\\1" _pb_abi "${_pb_abi_line}")
set(_pb_sdk "wasi-sdk (clang ${CMAKE_CXX_COMPILER_VERSION})")
if(EXISTS "${WASI_SDK_PREFIX}/VERSION")
  file(STRINGS "${WASI_SDK_PREFIX}/VERSION" _pb_sdk_version LIMIT_COUNT 1)
  set(_pb_sdk "wasi-sdk-${_pb_sdk_version}")
endif()
set(PAPERBOAT_STATION_MODULE_ABI "${_pb_abi}" CACHE INTERNAL "PB_SYSTEM_ABI")
if(DEFINED _paperboat_engine_version)  # an installed SDK's PaperboatConfig.cmake
  set(_pb_build "${_pb_sdk} + paperboat ${_paperboat_engine_version}")
else()
  set(_pb_build "${_pb_sdk} + paperboat ${PAPERBOAT_VERSION}")
endif()
if(NOT "$ENV{PAPERBOAT_BUILD_IMAGE}" STREQUAL "")  # paperboat's build image names itself (paperboat#300)
  set(_pb_build "$ENV{PAPERBOAT_BUILD_IMAGE}")
endif()
set(PAPERBOAT_STATION_MODULE_BUILD "${_pb_build}" CACHE INTERNAL "station.wasm.json's build_image")
set(PAPERBOAT_STATION_MODULE_ABOUT_SCRIPT "${CMAKE_CURRENT_LIST_DIR}/station_module_about.cmake" CACHE INTERNAL "")

# paperboat_add_toolkit_plugin(<target> NAME <name> SOURCES <file>... [INCLUDE_DIRS <dir>...] [LIBRARIES <library>...])
#
# A toolkit's WebAssembly plugin (simplicial#412): its plugin.cpp (PAPERBOAT_TOOLKIT_PLUGIN(register_<name>), as for a
# native plugin), its sources or LIBRARIES (its static WebAssembly library and its dependencies'), linked with the plugin
# ABI's module side (paperboat::toolkit_plugin_module) as a WASI reactor, <name>.plugin.wasm, that exports the plugin ABI
# (paperboat/plugin.h) and imports only WASI and paperboat_plugin. A WebAssembly build only.
function(paperboat_add_toolkit_plugin target)
  cmake_parse_arguments(PARSE_ARGV 1 arg "" "NAME" "SOURCES;INCLUDE_DIRS;LIBRARIES")
  if(NOT arg_NAME OR NOT arg_SOURCES)
    message(FATAL_ERROR "paperboat_add_toolkit_plugin(${target}): give NAME and SOURCES")
  endif()
  add_executable(${target} ${arg_SOURCES})
  target_include_directories(${target} PRIVATE ${arg_INCLUDE_DIRS})
  target_link_libraries(${target} PRIVATE paperboat::toolkit_plugin_module paperboat::wasm_options ${arg_LIBRARIES})
  if(WASI_SDK_PREFIX)
    target_compile_options(${target} PRIVATE "-ffile-prefix-map=${WASI_SDK_PREFIX}=/wasi-sdk")
  endif()
  # A reactor: the host calls _initialize, then the ABI. pb_plugin_abi pulls the ABI's object (and its exports) in.
  target_link_options(${target} PRIVATE -mexec-model=reactor -Wl,--undefined=pb_plugin_abi -Wl,--strip-debug)
  set_target_properties(${target} PROPERTIES OUTPUT_NAME "${arg_NAME}.plugin" SUFFIX .wasm)
endfunction()

function(paperboat_add_station_module target)
  cmake_parse_arguments(PARSE_ARGV 1 arg "" "STATION_DIR" "SOURCES;INCLUDE_DIRS;TOOLKITS;TOOLKIT_ABOUT")
  if(NOT arg_SOURCES OR NOT arg_STATION_DIR)
    message(FATAL_ERROR "paperboat_add_station_module(${target}): give STATION_DIR and SOURCES")
  endif()
  add_executable(${target} ${arg_SOURCES} $<TARGET_OBJECTS:paperboat::station_entry>)
  target_include_directories(${target} PRIVATE ${arg_INCLUDE_DIRS})
  # A station's main() names its descriptor; in a module the host hands its text in instead (pb_open).
  target_compile_definitions(${target} PRIVATE PAPERBOAT_DESCRIPTOR="descriptor.toml" PAPERBOAT_STATION_MODULE=1)
  target_link_libraries(${target} PRIVATE paperboat::run paperboat::wasm_options ${arg_TOOLKITS})
  # The station's folder under a fixed name too, so its module is the same bytes wherever it is built.
  get_filename_component(_station_dir "${arg_STATION_DIR}" ABSOLUTE)
  target_compile_options(${target} PRIVATE "-ffile-prefix-map=${_station_dir}=/paperboat/station")
  if(WASI_SDK_PREFIX)  # the SDK's own headers, built against an installed engine too
    target_compile_options(${target} PRIVATE "-ffile-prefix-map=${WASI_SDK_PREFIX}=/wasi-sdk")
  endif()
  # A reactor: no _start, the host calls _initialize, then the ABI. pb_abi pulls the ABI's object in; no debug
  # sections (a .pst carries the module).
  target_link_options(${target} PRIVATE -mexec-model=reactor -Wl,--undefined=pb_abi -Wl,--strip-debug)
  set_target_properties(${target} PROPERTIES OUTPUT_NAME station SUFFIX .wasm)
  string(REPLACE ";" "|" _toolkits "${arg_TOOLKIT_ABOUT}")  # one argument: a list's ; would split it
  # Always run (a source that changed without relinking the module still changes the hash).
  add_custom_target(${target}_about ALL
    COMMAND "${CMAKE_COMMAND}" "-DSTATION_DIR=${_station_dir}" "-DMODULE=$<TARGET_FILE:${target}>" "-DOUT=$<TARGET_FILE_DIR:${target}>/station.wasm.json"
            "-DABI=${PAPERBOAT_STATION_MODULE_ABI}" "-DBUILD_IMAGE=${PAPERBOAT_STATION_MODULE_BUILD}" "-DTOOLKITS=${_toolkits}"
            -P "${PAPERBOAT_STATION_MODULE_ABOUT_SCRIPT}"
    DEPENDS ${target} VERBATIM)
endfunction()
