# Builds a station's module, station.wasm (#256), from its folder as it is (STATION_DIR): its main.cpp, every .cpp
# under domain/ and every .c there, compiled as C (#346: a Modelica external function's C sources), against the engine's run core (PAPERBOAT_ENGINE_DIR, this checkout's by default, or an installed
# WebAssembly SDK, PAPERBOAT_SDK). Configure
# with wasi-sdk's toolchain; scripts/build_station_module.sh does it all. The station's own CMakeLists.txt is for
# its native program and isn't read; the module defines PAPERBOAT_HAS_<TOOLKIT> for each toolkit it links, as that
# file does.
cmake_minimum_required(VERSION 3.25)
project(paperboat_station_module LANGUAGES C CXX)

set(STATION_DIR "" CACHE PATH "The station's folder: main.cpp, domain/, descriptor.toml")
set(PAPERBOAT_ENGINE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../.." CACHE PATH "The engine's sources")
set(STATION_TOOLKITS "" CACHE STRING "Toolkits to link in: names (paperboat#392), or static WebAssembly libraries")
set(STATION_TOOLKIT_DIRS "" CACHE STRING "Where toolkits named in STATION_TOOLKITS are, before the SDK's toolkits/")
if(NOT CMAKE_SYSTEM_NAME STREQUAL "WASI")
  message(FATAL_ERROR "a station module is WebAssembly: configure with wasi-sdk's toolchain (scripts/build_station_module.sh)")
endif()
if(NOT EXISTS "${STATION_DIR}/main.cpp")
  message(FATAL_ERROR "STATION_DIR (${STATION_DIR}) has no main.cpp")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# Installed with the WebAssembly SDK (<prefix>/lib/cmake/Paperboat/station_module): that SDK by default.
set(_pb_sdk_default "")
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/../PaperboatConfig.cmake")
  get_filename_component(_pb_sdk_default "${CMAKE_CURRENT_SOURCE_DIR}/../../../.." ABSOLUTE)
endif()
set(PAPERBOAT_SDK "${_pb_sdk_default}" CACHE PATH "An installed WebAssembly SDK (scripts/build_wasm_sdk.sh) to build against instead of the engine's sources")
if(PAPERBOAT_SDK)
  # paperboat's build image (paperboat#300): the run core already built, no sources and no network. wasi-sdk's
  # toolchain finds packages only in its sysroot; this one is outside it.
  set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE BOTH)
  find_package(Paperboat CONFIG REQUIRED PATHS "${PAPERBOAT_SDK}" NO_DEFAULT_PATH)
else()
  add_subdirectory("${PAPERBOAT_ENGINE_DIR}" paperboat EXCLUDE_FROM_ALL)
endif()

# The toolkits it links (paperboat#392): a name is a toolkit built for modules (scripts/build_wasm_toolkits.sh), found
# in STATION_TOOLKIT_DIRS, then the SDK's toolkits/, with the toolkits it needs; anything else is a library as it is.
# Each one named goes into the module's sources hash with its version and its sources' hash.
set(_pb_toolkit_dirs ${STATION_TOOLKIT_DIRS})
if(PAPERBOAT_SDK)
  list(APPEND _pb_toolkit_dirs "${PAPERBOAT_SDK}/toolkits")
  set(_pb_sdk "${PAPERBOAT_SDK}")
endif()
set(_pb_toolkit_libs "")
set(_pb_toolkit_names "")
set(_pb_toolkit_todo "")
foreach(t IN LISTS STATION_TOOLKITS)
  if(t MATCHES "^[a-z][a-z0-9_]*$")
    list(APPEND _pb_toolkit_todo "${t}")
  else()
    list(APPEND _pb_toolkit_libs "${t}")
  endif()
endforeach()
while(_pb_toolkit_todo)
  list(POP_FRONT _pb_toolkit_todo t)
  if(t IN_LIST _pb_toolkit_names)
    continue()
  endif()
  set(_pb_found "")
  foreach(d IN LISTS _pb_toolkit_dirs)
    if(EXISTS "${d}/${t}/paperboat-toolkit.cmake")
      set(_pb_found "${d}/${t}/paperboat-toolkit.cmake")
      break()
    endif()
  endforeach()
  if(NOT _pb_found)
    message(FATAL_ERROR "the station needs the ${t} toolkit, and no build of it for modules is in ${_pb_toolkit_dirs}")
  endif()
  include("${_pb_found}")
  list(APPEND _pb_toolkit_names "${t}")
  list(APPEND _pb_toolkit_libs "paperboat::toolkit_${t}")
  list(APPEND _pb_toolkit_todo ${PAPERBOAT_TOOLKIT_${t}_NEEDS})
endwhile()
list(SORT _pb_toolkit_names)
set(_pb_toolkit_about "")
foreach(t IN LISTS _pb_toolkit_names)
  list(APPEND _pb_toolkit_about "${t} ${PAPERBOAT_TOOLKIT_${t}_VERSION} ${PAPERBOAT_TOOLKIT_${t}_SOURCES}")
endforeach()

file(GLOB_RECURSE domain_sources CONFIGURE_DEPENDS "${STATION_DIR}/domain/*.cpp" "${STATION_DIR}/domain/*.c")
paperboat_add_station_module(station_module STATION_DIR "${STATION_DIR}" SOURCES "${STATION_DIR}/main.cpp" ${domain_sources} INCLUDE_DIRS "${STATION_DIR}"
                             TOOLKITS ${_pb_toolkit_libs} TOOLKIT_ABOUT ${_pb_toolkit_about})
# PAPERBOAT_HAS_<TOOLKIT> for each toolkit linked by name, as a station's native CMakeLists.txt defines it for the
# toolkits it finds (example 08 takes its OpenCV path by PAPERBOAT_HAS_OPENCV)
foreach(t IN LISTS _pb_toolkit_names)
  string(TOUPPER "${t}" _pb_upper)
  target_compile_definitions(station_module PRIVATE "PAPERBOAT_HAS_${_pb_upper}=1")
endforeach()
