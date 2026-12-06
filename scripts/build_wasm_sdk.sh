#!/usr/bin/env bash
# usage: scripts/build_wasm_sdk.sh <prefix> : build the run core for wasm32-wasip1 (CMakePresets.json's "wasm") and
# install it as the WebAssembly SDK under <prefix>: paperboat_run, paperboat_toolkit, paperboat_solvers and SUNDIALS
# as static libraries, their headers, the station module's entry, and lib/cmake/Paperboat with
# paperboat_add_station_module(). paperboat's build image carries it (paperboat#300), so a station's module builds
# with no engine sources and no network (PAPERBOAT_SDK=<prefix> scripts/build_station_module.sh). The toolchain is
# WASI_SDK_PREFIX's, else scripts/wasm_toolchain.sh's. Builds in engine/build/wasm-sdk (BUILD_DIR). Niced, two jobs (JOBS).
set -euo pipefail
[ $# -eq 1 ] || { sed -n '2,7p' "$0" >&2; exit 2; }
prefix=$1
cd "$(dirname "$0")/.."
BUILD_DIR=${BUILD_DIR:-engine/build/wasm-sdk} scripts/build_wasm.sh -DPAPERBOAT_INSTALL=ON >&2
nice -n 15 cmake --install "${BUILD_DIR:-engine/build/wasm-sdk}" --prefix "$prefix" >&2
