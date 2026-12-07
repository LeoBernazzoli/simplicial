#!/usr/bin/env bash
# usage: scripts/build_wasm_toolkits.sh <sdk prefix> <toolkit folder>... : build optional toolkits for station modules
# (paperboat#392) as WebAssembly static libraries against the WebAssembly SDK installed in <sdk prefix>
# (scripts/build_wasm_sdk.sh), and install each as <sdk prefix>/toolkits/<name> (TOOLKITS_PREFIX to put them
# elsewhere). A folder is a toolkit's engine/toolkit/<name> (toolkit.toml and CMakeLists.txt), given after the folders
# of the toolkits it needs (optimization, then control). Their dependencies must be in <sdk prefix> already
# (scripts/build_wasm_deps.sh): nothing is downloaded. A station's module links them by name (STATION_TOOLKITS).
# The toolchain is WASI_SDK_PREFIX's, else scripts/wasm_toolchain.sh's. Builds in engine/build/wasm-toolkits
# (BUILD_DIR). Niced, two jobs (JOBS).
set -euo pipefail
[ $# -ge 2 ] || { sed -n '2,9p' "$0" >&2; exit 2; }
sdk=$(cd "$1" && pwd)
shift
dirs=()
for d in "$@"; do dirs+=("$(cd "$d" && pwd)"); done
cd "$(dirname "$0")/.."
if [ -z "${WASI_SDK_PREFIX:-}" ]; then
  eval "$(scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX
fi
project=engine/cmake/toolkit_module
[ -f "$sdk/lib/cmake/Paperboat/toolkit_module/CMakeLists.txt" ] && project=$sdk/lib/cmake/Paperboat/toolkit_module  # the SDK's own copy
build=${BUILD_DIR:-engine/build/wasm-toolkits}
rm -rf "$build"
list=$(IFS=';'; echo "${dirs[*]}")
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja}
nice -n 15 cmake -S "$project" -B "$build" -DTOOLKIT_DIRS="$list" -DPAPERBOAT_SDK="$sdk" \
  -DCMAKE_TOOLCHAIN_FILE="$WASI_SDK_PREFIX/share/cmake/wasi-sdk-p1.cmake" -DWASI_SDK_PREFIX="$WASI_SDK_PREFIX" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="${TOOLKITS_PREFIX:-$sdk/toolkits}" >&2
nice -n 15 cmake --build "$build" --parallel "${JOBS:-2}" >&2
nice -n 15 cmake --install "$build" >&2
