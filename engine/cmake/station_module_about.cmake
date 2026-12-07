# cmake -DSTATION_DIR=<dir> -DMODULE=<station.wasm> -DOUT=<station.wasm.json> -DABI=<n> -DBUILD_IMAGE=<text>
#       [-DTOOLKITS="<name> <version> <sources>|..."] -P station_module_about.cmake
#
# Writes what a station's module is (#256), beside it, when it is built: the ABI it exports, what built it, the
# hash of the sources it was built from (main.cpp and every file under domain/: sha256 of one line
# "<path> <sha256 of the file>\n" per file, sorted by path, then one line "toolkit/<name> <version> <sources>\n" per toolkit
# it links by name, sorted by name: paperboat#392), and the module's own sha256 (#303). A station with no toolkit hashes
# as before.
# scripts/package_station.py computes the same hashes and never packs a module whose sources have changed since,
# nor one whose bytes changed after its build.
file(GLOB_RECURSE files LIST_DIRECTORIES false RELATIVE "${STATION_DIR}" "${STATION_DIR}/domain/*")
list(APPEND files main.cpp)
list(SORT files)
set(lines "")
foreach(f IN LISTS files)
  file(SHA256 "${STATION_DIR}/${f}" h)
  string(APPEND lines "${f} ${h}\n")
endforeach()
set(toolkits_json "")
if(TOOLKITS)
  string(REPLACE "|" ";" toolkits "${TOOLKITS}")
  list(SORT toolkits)
  set(items "")
  foreach(t IN LISTS toolkits)
    string(REPLACE " " ";" parts "${t}")
    list(GET parts 0 name)
    list(GET parts 1 version)
    list(GET parts 2 hash)
    string(APPEND lines "toolkit/${name} ${version} ${hash}\n")
    list(APPEND items "{\"name\": \"${name}\", \"version\": \"${version}\", \"sources\": \"${hash}\"}")
  endforeach()
  list(JOIN items ", " items)
  set(toolkits_json ", \"toolkits\": [${items}]")
endif()
string(SHA256 sources "${lines}")
file(SHA256 "${MODULE}" module)
file(WRITE "${OUT}" "{\"abi\": ${ABI}, \"build_image\": \"${BUILD_IMAGE}\", \"sources\": \"${sources}\", \"sha256\": \"${module}\"${toolkits_json}}\n")
