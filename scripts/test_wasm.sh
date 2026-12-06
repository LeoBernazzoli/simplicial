#!/usr/bin/env bash
# usage: scripts/test_wasm.sh [<ctest args>...] : the run core's tests (paperboat_core_tests, #255) as WebAssembly under
# the pinned Wasmtime, after PRESET=wasm-tests scripts/build_wasm.sh (BUILD_DIR, default engine/build/wasm-tests).
# They touch no host: no sandbox needed.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${BUILD_DIR:-engine/build/wasm-tests}
[ -f "$dir/CTestTestfile.cmake" ] || { echo "test_wasm.sh: no tests in $dir: run PRESET=wasm-tests scripts/build_wasm.sh first" >&2; exit 1; }
nice -n 15 ctest --test-dir "$dir" --output-on-failure "$@"
