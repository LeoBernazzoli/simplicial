# paperboat_pbr (paperboat::pbr): the Paperboat container, .pbr, and its results kind (paperboat's docs/pbr/), held
# byte for byte to its conformance fixtures (engine/tests/pbr_test.cpp). Built into the engine and installed with the
# SDK; it needs nothing of the engine, so another project builds it alone (Articula: FetchContent at a Simplicial tag
# with SOURCE_SUBDIR engine/pbr). toml++ reads the manifest; miniz deflates and inflates; the zip is its own.
cmake_minimum_required(VERSION 3.25)
project(paperboat_pbr LANGUAGES C CXX)

include(FetchContent)
if(NOT TARGET tomlplusplus::tomlplusplus)  # the engine's, else the same pinned release
  FetchContent_Declare(tomlplusplus
    URL https://github.com/marzer/tomlplusplus/archive/refs/tags/v3.4.0.tar.gz
    URL_HASH SHA256=8517f65938a4faae9ccf8ebb36631a38c1cadfb5efa85d9a72e15b9e97d25155
    FIND_PACKAGE_ARGS 3.4)
  FetchContent_MakeAvailable(tomlplusplus)
endif()
# miniz (MIT): its single-file release, compiled into the library; only its deflate and inflate are used.
FetchContent_Declare(paperboat_miniz
  URL https://github.com/richgel999/miniz/releases/download/3.1.1/miniz-3.1.1.zip
  URL_HASH SHA256=cb28402bb2af93bdc331b60d16807e89727d1712a2d0a7ba0cac79a3e406fe40
  DOWNLOAD_EXTRACT_TIMESTAMP ON
  SOURCE_SUBDIR "cmake/do-not-build")
FetchContent_MakeAvailable(paperboat_miniz)
set(_pbr_miniz_options MINIZ_NO_ARCHIVE_APIS MINIZ_NO_STDIO MINIZ_NO_TIME MINIZ_NO_ZLIB_COMPATIBLE_NAMES)
add_library(paperboat_pbr_miniz OBJECT "${paperboat_miniz_SOURCE_DIR}/miniz.c")
target_compile_definitions(paperboat_pbr_miniz PRIVATE ${_pbr_miniz_options})
set_target_properties(paperboat_pbr_miniz PROPERTIES POSITION_INDEPENDENT_CODE ON C_VISIBILITY_PRESET hidden)

if(NOT DEFINED PAPERBOAT_LIB_TYPE)
  set(PAPERBOAT_LIB_TYPE STATIC)
endif()
add_library(paperboat_pbr ${PAPERBOAT_LIB_TYPE}
  src/container.cpp
  src/manifest.cpp
  src/numbers.cpp
  src/results.cpp
  src/sha256.cpp
  src/text.cpp
  src/value.cpp
  src/writer.cpp
  src/zip.cpp
  $<TARGET_OBJECTS:paperboat_pbr_miniz>)
add_library(paperboat::pbr ALIAS paperboat_pbr)
set_target_properties(paperboat_pbr PROPERTIES EXPORT_NAME pbr)
target_compile_features(paperboat_pbr PUBLIC cxx_std_20)
target_include_directories(paperboat_pbr PUBLIC $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include> $<INSTALL_INTERFACE:include>)
target_include_directories(paperboat_pbr SYSTEM PRIVATE "${paperboat_miniz_SOURCE_DIR}")
target_compile_definitions(paperboat_pbr PRIVATE ${_pbr_miniz_options})
target_link_libraries(paperboat_pbr PRIVATE $<BUILD_INTERFACE:tomlplusplus::tomlplusplus>)
if(TARGET paperboat_warnings)
  target_link_libraries(paperboat_pbr PRIVATE paperboat_warnings)
endif()
