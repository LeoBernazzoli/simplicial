#!/usr/bin/env bash
# usage: scripts/build_station_module.sh <station dir> [<out dir>] : build a station's module, station.wasm (#256),
# from the station's folder as it is (main.cpp and domain/*.cpp) with the pinned toolchain (WASI_SDK_PREFIX, else
# scripts/wasm_toolchain.sh's), into <out dir> (default <station dir>/build-wasm), with station.wasm.json beside it
# (its ABI, build and sources' hash, for package_station.py). Prints the module's path.
# Toolkits to link in: STATION_TOOLKITS (static WebAssembly libraries, ;-separated). Niced, two jobs (JOBS).
set -euo pipefail
[ $# -ge 1 ] || { sed -n '2,6p' "$0" >&2; exit 2; }
station=$(cd "$1" && pwd)
out=${2:-$station/build-wasm}
cd "$(dirname "$0")/.."
if [ -z "${WASI_SDK_PREFIX:-}" ]; then
  eval "$(scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX
fi
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}
nice -n 15 cmake -S engine/cmake/station_module -B "$out" -DSTATION_DIR="$station" \
  -DCMAKE_TOOLCHAIN_FILE="$WASI_SDK_PREFIX/share/cmake/wasi-sdk-p1.cmake" -DWASI_SDK_PREFIX="$WASI_SDK_PREFIX" \
  -DCMAKE_BUILD_TYPE=Release -DFETCHCONTENT_TRY_FIND_PACKAGE_MODE=NEVER -DSTATION_TOOLKITS="${STATION_TOOLKITS:-}" >&2
nice -n 15 cmake --build "$out" --target station_module station_module_about >&2
echo "$out/station.wasm"
