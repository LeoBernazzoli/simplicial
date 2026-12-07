# Builds optional toolkits for station modules (paperboat#392): each folder of TOOLKIT_DIRS (a toolkit.toml and its
# CMakeLists.txt, a toolkit's engine/toolkit/<name>), in that order, a toolkit after those it needs, as WebAssembly
# static libraries against an installed WebAssembly SDK (PAPERBOAT_SDK), the way an installed Simplicial builds a
# toolkit as a plugin (installer.cpp, build_plugin). Its dependencies (OSQP, OpenCV: scripts/build_wasm_deps.sh) are
# found in the SDK's prefix; nothing is fetched. Installs each as <prefix>/<name>/: lib/, include/, toolkit.toml and
# paperboat-toolkit.cmake, which defines paperboat::toolkit_<name> for a station's module (station_module links the
# toolkits it is given by name) and says the toolkit's version and its sources' hash for the module's. Configure with
# wasi-sdk's toolchain; scripts/build_wasm_toolkits.sh does it all.
cmake_minimum_required(VERSION 3.25)
project(paperboat_toolkit_module LANGUAGES C CXX)

set(TOOLKIT_DIRS "" CACHE STRING "The toolkits' folders (engine/toolkit/<name>), each after those it needs")
set(PAPERBOAT_SDK "" CACHE PATH "The installed WebAssembly SDK (scripts/build_wasm_sdk.sh), with the toolkits' dependencies")
if(NOT CMAKE_SYSTEM_NAME STREQUAL "WASI")
  message(FATAL_ERROR "toolkits for a station module are WebAssembly: configure with wasi-sdk's toolchain (scripts/build_wasm_toolkits.sh)")
endif()
if(NOT EXISTS "${PAPERBOAT_SDK}/lib/cmake/Paperboat/PaperboatConfig.cmake")
  message(FATAL_ERROR "PAPERBOAT_SDK (${PAPERBOAT_SDK}) is not an installed WebAssembly SDK")
endif()
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# wasi-sdk's toolchain finds packages only in its sysroot: the SDK and the dependencies are outside it
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE BOTH)
list(PREPEND CMAKE_PREFIX_PATH "${PAPERBOAT_SDK}")
find_package(Paperboat CONFIG REQUIRED PATHS "${PAPERBOAT_SDK}" NO_DEFAULT_PATH)
set(CMAKE_FIND_PACKAGE_TARGETS_GLOBAL ON)  # a toolkit's dependencies, seen from here (as build_plugin does)
set(FETCHCONTENT_FULLY_DISCONNECTED ON)  # a dependency not in the SDK's prefix fails, named, instead of downloading
set(PAPERBOAT_BUILD_TESTS OFF)
add_library(paperboat_warnings INTERFACE)  # what a toolkit links inside the engine's build
target_link_libraries(paperboat_warnings INTERFACE paperboat::warnings)
# The run core's flags for every target a toolkit's CMake makes (no contraction, exceptions in the new encoding)
link_libraries(paperboat::wasm_options)

# toolkit_field(<out> <toolkit.toml> <key>): a top-level string, `key = "value"`
function(toolkit_field out file key)
  file(STRINGS "${file}" line REGEX "^${key} *= *\"[^\"]*\"" LIMIT_COUNT 1)
  string(REGEX REPLACE "^${key} *= *\"([^\"]*)\".*" "\\1" value "${line}")
  set(${out} "${value}" PARENT_SCOPE)
endfunction()

# What a module's sources hash says of a toolkit: the hash of what builds it, its CMakeLists.txt, toolkit.toml and
# every file under include/ and src/ (sha256 of one line "<path> <sha256 of the file>\n" per file, sorted by path), so
# its docs, examples and an installed copy's build outputs don't count. package_station.py never computes it: it
# takes the one paperboat says.
function(toolkit_sources out dir)
  file(GLOB_RECURSE files LIST_DIRECTORIES false RELATIVE "${dir}" "${dir}/include/*" "${dir}/src/*")
  list(APPEND files CMakeLists.txt toolkit.toml)
  list(SORT files)
  set(lines "")
  foreach(f IN LISTS files)
    file(SHA256 "${dir}/${f}" h)
    string(APPEND lines "${f} ${h}\n")
  endforeach()
  string(SHA256 hash "${lines}")
  set(${out} "${hash}" PARENT_SCOPE)
endfunction()

# The packages found so far in the SDK's prefix (OSQP, OpenCV), as "<package>|<its config's folder, from the SDK>":
# a station's module finds them again there, wherever the SDK is then, so their imported targets bring their libraries.
file(REAL_PATH "${PAPERBOAT_SDK}" _sdk)
function(sdk_packages out)
  set(found "")
  get_cmake_property(vars CACHE_VARIABLES)
  foreach(v IN LISTS vars)
    if(v MATCHES "^(CMAKE|FETCHCONTENT|PAPERBOAT)" OR NOT v MATCHES "^([A-Za-z0-9_]+)_DIR$")
      continue()
    endif()
    set(pkg "${CMAKE_MATCH_1}")  # the last MATCHES's
    if(NOT IS_DIRECTORY "${${v}}")
      continue()
    endif()
    file(REAL_PATH "${${v}}" where)
    string(FIND "${where}/" "${_sdk}/" at)
    if(at EQUAL 0 AND (EXISTS "${where}/${pkg}Config.cmake" OR EXISTS "${where}/${pkg}-config.cmake"))
      file(RELATIVE_PATH rel "${_sdk}" "${where}")
      list(APPEND found "${pkg}|${rel}")
    endif()
  endforeach()
  set(${out} "${found}" PARENT_SCOPE)
endfunction()
sdk_packages(_engine_packages)  # the engine's own (SUNDIALS, nlohmann_json): the module finds them with Paperboat

# this build, wasi-sdk and the SDK (its headers, as given and resolved) under fixed names, as a station's module has them
add_compile_options("-ffile-prefix-map=${CMAKE_BINARY_DIR}=/paperboat/build" "-ffile-prefix-map=${WASI_SDK_PREFIX}=/wasi-sdk"
                    "-ffile-prefix-map=${PAPERBOAT_SDK}=/paperboat/sdk" "-ffile-prefix-map=${_sdk}=/paperboat/sdk")
set(_names "")
foreach(dir IN LISTS TOOLKIT_DIRS)
  get_filename_component(dir "${dir}" ABSOLUTE)
  if(NOT EXISTS "${dir}/toolkit.toml" OR NOT EXISTS "${dir}/CMakeLists.txt")
    message(FATAL_ERROR "${dir} is not a toolkit's folder (no toolkit.toml and CMakeLists.txt)")
  endif()
  toolkit_field(name "${dir}/toolkit.toml" name)
  toolkit_field(version "${dir}/toolkit.toml" version)
  if(NOT name MATCHES "^[a-z][a-z0-9_]*$")
    message(FATAL_ERROR "${dir}/toolkit.toml has no name a toolkit can have: \"${name}\"")
  endif()
  toolkit_sources(sources "${dir}")
  set(_dir_${name} "${dir}")
  set(_version_${name} "${version}")
  set(_sources_${name} "${sources}")
  list(APPEND _names ${name})
  # its sources under a fixed name, so its library is the same bytes wherever the folder is
  add_compile_options("-ffile-prefix-map=${dir}=/paperboat/toolkit/${name}")
  sdk_packages(before)
  add_subdirectory("${dir}" "toolkit/${name}")
  sdk_packages(after)
  if(before)
    list(REMOVE_ITEM after ${before})
  endif()
  set(_packages_${name} "${after}")  # what it found first
  if(NOT TARGET paperboat_toolkit_${name})
    message(FATAL_ERROR "the ${name} toolkit made no paperboat_toolkit_${name} (a dependency it needs isn't in ${PAPERBOAT_SDK}?)")
  endif()
endforeach()

# Libraries a toolkit's own code links that come from its folder's CMake (the toolkits before it, or a library it builds
# besides the toolkit itself) are installed with it; imported ones (the packages above) stay where they are.
foreach(name IN LISTS _names)
  set(tk paperboat_toolkit_${name})
  install(TARGETS ${tk} ARCHIVE DESTINATION "${name}/lib")
  install(DIRECTORY "${_dir_${name}}/include/" DESTINATION "${name}/include")
  install(FILES "${_dir_${name}}/toolkit.toml" DESTINATION "${name}")
  set(needs "")
  set(links "paperboat::toolkit")
  set(_imported FALSE)
  get_target_property(ll ${tk} LINK_LIBRARIES)
  get_target_property(il ${tk} INTERFACE_LINK_LIBRARIES)
  foreach(l IN LISTS ll il)
    string(REGEX REPLACE "^\\$<LINK_ONLY:(.*)>$" "\\1" l "${l}")
    if(l MATCHES "^paperboat_toolkit_(.+)$" AND NOT l STREQUAL tk)
      list(APPEND needs "${CMAKE_MATCH_1}")
      list(APPEND links "paperboat::toolkit_${CMAKE_MATCH_1}")
    elseif(l MATCHES "^paperboat" OR l MATCHES "^\\$<" OR l STREQUAL "")
      # the engine's own targets: the module links them already
    elseif(TARGET "${l}")
      get_target_property(imported "${l}" IMPORTED)
      if(NOT imported)
        message(FATAL_ERROR "the ${name} toolkit links ${l}, which its CMake builds itself (FetchContent?): build it into the SDK's prefix first (scripts/build_wasm_deps.sh)")
      endif()
      list(APPEND links "${l}")
      set(_imported TRUE)
    endif()
  endforeach()
  list(REMOVE_DUPLICATES needs)
  list(REMOVE_DUPLICATES links)
  # the packages it found; one it links that another toolkit found first: every one this build found
  set(packages "${_packages_${name}}")
  if(NOT packages AND _imported)
    sdk_packages(packages)
    if(_engine_packages)
      list(REMOVE_ITEM packages ${_engine_packages})
    endif()
  endif()
  set(found "")
  foreach(p IN LISTS packages)
    string(REPLACE "|" ";" p "${p}")
    list(GET p 0 pkg)
    list(GET p 1 rel)
    string(APPEND found "  find_package(${pkg} CONFIG REQUIRED PATHS \"\${_pb_sdk}/${rel}\" NO_DEFAULT_PATH)\n")
  endforeach()
  file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/paperboat-toolkit-${name}.cmake"
"# The ${name} toolkit for a station's module (paperboat#392), made by the SDK's toolkit_module: its static library,
# its headers and what it links. Included by a station's module build (station_module, STATION_TOOLKITS) with the
# WebAssembly SDK found (_pb_sdk: the SDK's prefix, else this folder's parent's parent).
set(PAPERBOAT_TOOLKIT_${name}_VERSION \"${_version_${name}}\")
set(PAPERBOAT_TOOLKIT_${name}_SOURCES \"${_sources_${name}}\")
set(PAPERBOAT_TOOLKIT_${name}_NEEDS \"${needs}\")
if(NOT TARGET paperboat::toolkit_${name})
  if(NOT _pb_sdk)
    get_filename_component(_pb_sdk \"\${CMAKE_CURRENT_LIST_DIR}/../..\" ABSOLUTE)
  endif()
${found}  add_library(paperboat::toolkit_${name} STATIC IMPORTED)
  set_target_properties(paperboat::toolkit_${name} PROPERTIES
    IMPORTED_LOCATION \"\${CMAKE_CURRENT_LIST_DIR}/lib/libpaperboat_toolkit_${name}.a\"
    INTERFACE_INCLUDE_DIRECTORIES \"\${CMAKE_CURRENT_LIST_DIR}/include\"
    INTERFACE_LINK_LIBRARIES \"${links}\"
    # setjmp/longjmp (libpng, OpenCV's codecs) and WASI's emulations its dependencies may use: archives, so a module
    # takes nothing from them that its code doesn't call
    INTERFACE_LINK_OPTIONS \"-lsetjmp;-lwasi-emulated-signal;-lwasi-emulated-mman;-lwasi-emulated-process-clocks;-lwasi-emulated-getpid\")
endif()
")
  install(FILES "${CMAKE_CURRENT_BINARY_DIR}/paperboat-toolkit-${name}.cmake" DESTINATION "${name}" RENAME paperboat-toolkit.cmake)
endforeach()
