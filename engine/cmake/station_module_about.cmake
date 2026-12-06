# cmake -DSTATION_DIR=<dir> -DOUT=<station.wasm.json> -DABI=<n> -DBUILD_IMAGE=<text> -P station_module_about.cmake
#
# Writes what a station's module is (#256), beside it, when it is built: the ABI it exports, what built it, and the
# hash of the sources it was built from (main.cpp and every file under domain/: sha256 of one line
# "<path> <sha256 of the file>\n" per file, sorted by path). scripts/package_station.py computes the same hash
# and never packs a module whose sources have changed since.
file(GLOB_RECURSE files LIST_DIRECTORIES false RELATIVE "${STATION_DIR}" "${STATION_DIR}/domain/*")
list(APPEND files main.cpp)
list(SORT files)
set(lines "")
foreach(f IN LISTS files)
  file(SHA256 "${STATION_DIR}/${f}" h)
  string(APPEND lines "${f} ${h}\n")
endforeach()
string(SHA256 sources "${lines}")
file(WRITE "${OUT}" "{\"abi\": ${ABI}, \"build_image\": \"${BUILD_IMAGE}\", \"sources\": \"${sources}\"}\n")
