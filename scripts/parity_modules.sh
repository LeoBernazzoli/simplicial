#!/usr/bin/env bash
# usage: scripts/parity_modules.sh <out dir> : the parity fixtures' station modules (W5, #257), built once with the
# pinned toolchain from a copy of each station under engine/bench/stations, for every runner to run as they are. Writes
# <out dir>/<station>/ with station.wasm, station.wasm.json and descriptor.toml, and <out dir>/SHA256SUMS over the
# modules. scripts/parity_run.py runs them. The run core is built once, as the WebAssembly SDK (scripts/build_wasm_sdk.sh,
# as paperboat's build image carries it), and each module against it: the same bytes as from the engine's sources
# (scripts/test_wasm_sdk.sh). Niced, two jobs (JOBS).
set -euo pipefail
[ $# -eq 1 ] || { sed -n '2,5p' "$0" >&2; exit 2; }
cd "$(dirname "$0")/.."
mkdir -p "$1"
out=$(cd "$1" && pwd)
if [ -z "${WASI_SDK_PREFIX:-}" ]; then
  eval "$(scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX
fi
work=$(mktemp -d "${TMPDIR:-/tmp}/pb-parity.XXXXXX")
trap 'rm -rf "$work"' EXIT
BUILD_DIR="$work/sdk-build" scripts/build_wasm_sdk.sh "$work/sdk"
export PAPERBOAT_SDK=$work/sdk
for s in $(python3 -I scripts/parity_run.py --stations); do
  cp -r "engine/bench/stations/$s" "$work/$s"
  module=$(scripts/build_station_module.sh "$work/$s")
  rm -rf "${out:?}/$s"
  mkdir -p "$out/$s"
  cp "$module" "$(dirname "$module")/station.wasm.json" "$work/$s/descriptor.toml" "$out/$s/"
done
(cd "$out" && sha256sum */station.wasm > SHA256SUMS && cat SHA256SUMS)
