#!/usr/bin/env bash
# usage: scripts/build_wasm.sh [<cmake configure args>...] : build the run core for wasm32-wasip1 (#255) into
# engine/build/<PRESET> (BUILD_DIR) with CMakePresets.json's PRESET, "wasm" by default: paperboat_run,
# paperboat_toolkit and paperboat_solvers (with SUNDIALS) as static libraries; "wasm-tests" adds
# paperboat_core_tests, which scripts/test_wasm.sh runs under Wasmtime. The toolchain is WASI_SDK_PREFIX's, else
# scripts/wasm_toolchain.sh's (downloaded once, pinned). Niced, two jobs by default (JOBS).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${WASI_SDK_PREFIX:-}" ]; then
  eval "$(scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX WASMTIME
fi
preset=${PRESET:-wasm}
dir=${BUILD_DIR:-engine/build/$preset}
case $dir in /*) ;; *) dir=$PWD/$dir ;; esac  # relative to the checkout, or absolute (#305)
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}
nice -n 15 cmake -S engine --preset "$preset" -B "$dir" "$@"
nice -n 15 cmake --build "$dir" ${TARGET:+--target "$TARGET"}
