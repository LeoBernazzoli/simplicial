#!/usr/bin/env bash
# usage: scripts/test_wasm_plugins.sh : toolkits' WebAssembly plugins loaded and run by the engine (simplicial#412). Builds
# the test toolkit as abitest.plugin.wasm (the wasm-tests build, engine/build/wasm-tests) and, natively with Wasmtime's
# C API (PAPERBOAT_WASMTIME), paperboat_wasm_plugin_tests in engine/build/wasm-plugins; runs it, then its timing case
# (the cost per call into a plugin, printed). The pinned toolchain and C API come from scripts/wasm_toolchain.sh.
# Niced, two jobs (JOBS).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${WASI_SDK_PREFIX:-}" ] || [ -z "${WASMTIME_C_API:-}" ]; then
  eval "$(WITH_C_API=1 scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX WASMTIME WASMTIME_C_API
fi
wasm=${WASM_BUILD_DIR:-$PWD/engine/build/wasm-tests}
PRESET=wasm-tests BUILD_DIR="$wasm" TARGET=paperboat_abitest_plugin scripts/build_wasm.sh >&2
dir=${BUILD_DIR:-engine/build/wasm-plugins}
BUILD_DIR="$dir" TARGET=paperboat_wasm_plugin_tests scripts/build.sh -DPAPERBOAT_BUILD_TESTS=ON \
  -DPAPERBOAT_WASMTIME="$WASMTIME_C_API" -DPAPERBOAT_TEST_WASM_PLUGINS="$wasm/tests" >&2
"$dir/tests/paperboat_wasm_plugin_tests" --reporter compact
# none skipped: this build has Wasmtime and the module
if "$dir/tests/paperboat_wasm_plugin_tests" --reporter compact 2>&1 | grep -qi "skipped"; then
  echo "FAIL: a WebAssembly plugin case was skipped" >&2
  exit 1
fi
"$dir/tests/paperboat_wasm_plugin_tests" "[.timing]" --reporter compact
