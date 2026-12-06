# Builds a station's module, station.wasm (#256), from its folder as it is (STATION_DIR): its main.cpp and every
# .cpp under domain/, against the engine's run core (PAPERBOAT_ENGINE_DIR, this checkout's by default). Configure
# with wasi-sdk's toolchain; scripts/build_station_module.sh does it all. The station's own CMakeLists.txt is for
# its native program and isn't read.
cmake_minimum_required(VERSION 3.25)
project(paperboat_station_module LANGUAGES C CXX)

set(STATION_DIR "" CACHE PATH "The station's folder: main.cpp, domain/, descriptor.toml")
set(PAPERBOAT_ENGINE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../.." CACHE PATH "The engine's sources")
set(STATION_TOOLKITS "" CACHE STRING "Toolkits to link in: static WebAssembly libraries")
if(NOT CMAKE_SYSTEM_NAME STREQUAL "WASI")
  message(FATAL_ERROR "a station module is WebAssembly: configure with wasi-sdk's toolchain (scripts/build_station_module.sh)")
endif()
if(NOT EXISTS "${STATION_DIR}/main.cpp")
  message(FATAL_ERROR "STATION_DIR (${STATION_DIR}) has no main.cpp")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
add_subdirectory("${PAPERBOAT_ENGINE_DIR}" paperboat EXCLUDE_FROM_ALL)

file(GLOB_RECURSE domain_sources CONFIGURE_DEPENDS "${STATION_DIR}/domain/*.cpp")
paperboat_add_station_module(station_module STATION_DIR "${STATION_DIR}" SOURCES "${STATION_DIR}/main.cpp" ${domain_sources} INCLUDE_DIRS "${STATION_DIR}"
                             TOOLKITS ${STATION_TOOLKITS})
