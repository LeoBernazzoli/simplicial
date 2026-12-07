#!/usr/bin/env bash
# usage: scripts/test_station_host.sh [<dir>] : QA's stations (engine/bench/stations: MotorMSDLumped, MotorMSDPID) run
# in Paperboat's station host, paperboat-station (paperboat#301), started as a user starts them (simplicial-engine
# run), headless and live, with the module's own results bit for bit (engine/bench/identity.txt, as
# scripts/station_host_check.py says). Builds in <dir> (default engine/build/station-host):
#   sdk, engine-build  this checkout's engine, static, installed as the SDK paperboat-station links, with
#                      simplicial-engine
#   paperboat          paperboat at PAPERBOAT_COMMIT, and paperboat-station built against that SDK
#   <station>          a copy of each station, its module built in build-wasm with the pinned toolchain
# Needs CMake, Ninja, a C++20 compiler and nlohmann-json. Niced, two jobs (JOBS).
set -euo pipefail
# paperboat-station (paperboat#390): its merge commit on paperboat main; the paperboat release once there is one
PAPERBOAT_COMMIT=80389331e6247a6e9c929ec15234fbb340beaaee
cd "$(dirname "$0")/.."
dir=${1:-$PWD/engine/build/station-host}
mkdir -p "$dir"
dir=$(cd "$dir" && pwd)
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}

# this checkout's engine: the SDK (static, as paperboat-station links it) and simplicial-engine
nice -n 15 cmake -S engine -B "$dir/engine-build" -DCMAKE_BUILD_TYPE=Release -DPAPERBOAT_BUILD_TESTS=OFF \
  -DPAPERBOAT_SHARED_LIBS=OFF -DPAPERBOAT_INSTALL=ON -DCMAKE_INSTALL_PREFIX="$dir/sdk" >&2
nice -n 15 cmake --build "$dir/engine-build" >&2
nice -n 15 cmake --install "$dir/engine-build" >/dev/null
engine=$dir/engine-build/tools/simplicial-engine

# paperboat-station at the pin, against it
if [ "$(git -C "$dir/paperboat" rev-parse HEAD 2>/dev/null || true)" != "$PAPERBOAT_COMMIT" ]; then
  rm -rf "$dir/paperboat"
  git init -q "$dir/paperboat"
  git -C "$dir/paperboat" fetch -q --depth 1 https://github.com/paperboatlab/paperboat "$PAPERBOAT_COMMIT"
  git -C "$dir/paperboat" checkout -q FETCH_HEAD
fi
wasmtime=$("$dir/paperboat/scripts/wasmtime.sh" "$dir/wasmtime")
nice -n 15 cmake -S "$dir/paperboat" -B "$dir/paperboat-build" -DCMAKE_BUILD_TYPE=Release \
  -DPAPERBOAT_SIMPLICIAL_SDK="$dir/sdk" -DPAPERBOAT_WASMTIME="$wasmtime" >&2
nice -n 15 cmake --build "$dir/paperboat-build" --target paperboat-station >&2
host=$dir/paperboat-build/paperboat-station

# each station's module, built from a copy of the station as it is
if [ -z "${WASI_SDK_PREFIX:-}" ]; then
  eval "$(scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX
fi
for s in MotorMSDLumped MotorMSDPID; do
  rm -rf "${dir:?}/$s"
  cp -r "engine/bench/stations/$s" "$dir/$s"
  scripts/build_station_module.sh "$dir/$s" > /dev/null
done

python3 -I scripts/station_host_check.py --engine "$engine" --host "$host" --work "$dir"
