# Stations that compile against an installed SDK (find_package(Paperboat), its headers -isystem as for any station
# built outside the tree): sdk_station_values_deprecation (sdk_deprecation_test.cmake) compiles each source on its own
# and reads what the compiler says (#329). Compiled, not linked. Not part of the engine build.
cmake_minimum_required(VERSION 3.25)
project(paperboat_deprecation_station LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Paperboat 0.1 CONFIG REQUIRED)

foreach(source IN ITEMS values_block values_model numeric)
  add_library(${source} OBJECT ${source}.cpp)
  target_link_libraries(${source} PRIVATE paperboat::core)
endforeach()
