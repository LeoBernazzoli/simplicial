# The parity fixtures' own station (#257), written for the bench.
# A Paperboat station as a project of its own: it uses the engine, the engine doesn't know it.
cmake_minimum_required(VERSION 3.25)
project(paperboat_parity LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The engine: the sources of a Paperboat checkout (-DPAPERBOAT_ENGINE_DIR=…, or the checkout this
# sits in), else an installed SDK (find_package(Paperboat), e.g. -DPaperboat_DIR=…).
if(NOT PAPERBOAT_ENGINE_DIR AND NOT Paperboat_DIR)
  foreach(dir "${CMAKE_CURRENT_LIST_DIR}/../../engine" "${CMAKE_CURRENT_LIST_DIR}/../../../engine"
              "${CMAKE_CURRENT_LIST_DIR}/../../paperboat/engine" "${CMAKE_CURRENT_LIST_DIR}/../../../paperboat/engine")
    if(EXISTS "${dir}/CMakeLists.txt")
      set(PAPERBOAT_ENGINE_DIR "${dir}")
      break()
    endif()
  endforeach()
endif()
if(PAPERBOAT_ENGINE_DIR)
  set(PAPERBOAT_ENGINE_DIR "${PAPERBOAT_ENGINE_DIR}" CACHE PATH "Paperboat engine sources")
  add_subdirectory(${PAPERBOAT_ENGINE_DIR} paperboat EXCLUDE_FROM_ALL)
else()
  find_package(Paperboat 0.1 CONFIG REQUIRED)
endif()
# The program lands in build/ under every generator (station.toml's run), also multi-config ones.
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}")

add_executable(paperboat-parity main.cpp domain/parity.cpp)
target_link_libraries(paperboat-parity PRIVATE paperboat::core paperboat::warnings)
target_compile_definitions(paperboat-parity PRIVATE
  PAPERBOAT_DESCRIPTOR="${CMAKE_CURRENT_SOURCE_DIR}/descriptor.toml")
