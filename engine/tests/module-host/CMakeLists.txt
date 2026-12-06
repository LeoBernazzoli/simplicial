# The station module's test host (#256): a native program on Wasmtime's C API (WASMTIME_C_API, from
# WITH_C_API=1 scripts/wasm_toolchain.sh) that drives a station.wasm through the station ABI. Its own small
# project, so it builds without the engine; scripts/test_station_module.sh builds the module and runs it.
cmake_minimum_required(VERSION 3.25)
project(paperboat_module_host LANGUAGES C CXX)

set(WASMTIME_C_API "" CACHE PATH "Wasmtime's C API: include/ and lib/libwasmtime.a")
set(STATION_MODULE "" CACHE FILEPATH "The test station's station.wasm")
if(NOT EXISTS "${WASMTIME_C_API}/include/wasmtime.h")
  message(FATAL_ERROR "WASMTIME_C_API (${WASMTIME_C_API}) has no include/wasmtime.h")
endif()
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Threads REQUIRED)

add_executable(module_host host.cpp)
target_include_directories(module_host PRIVATE "${WASMTIME_C_API}/include" "${CMAKE_CURRENT_SOURCE_DIR}/../../core/include")
# The host compares bits it computes with the module's: no contraction here either.
target_compile_options(module_host PRIVATE -ffp-contract=off -Wall -Wextra)
target_link_libraries(module_host PRIVATE "${WASMTIME_C_API}/lib/libwasmtime.a" Threads::Threads ${CMAKE_DL_LIBS} m)

enable_testing()
add_test(NAME station_module_abi
         COMMAND module_host "${STATION_MODULE}" "${CMAKE_CURRENT_SOURCE_DIR}/../module-station/descriptor.toml")
