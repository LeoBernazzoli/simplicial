#!/usr/bin/env bash
# usage: scripts/test_station_host.sh [<dir>] : QA's stations (engine/bench/stations: MotorMSDLumped, MotorMSDPID) run
# in Paperboat's station host, paperboat-station (paperboat#301), started as a user starts them (simplicial-engine
# run), headless and live, with the module's own results bit for bit (engine/bench/identity.txt, as
# scripts/station_host_check.py says). Builds in <dir> (default engine/build/station-host):
#   sdk, engine-build, paperboat, paperboat-build  scripts/build_station_host.sh's: paperboat-station against this
#                      checkout's engine, and simplicial-engine
#   <station>          a copy of each station, its module built in build-wasm with the pinned toolchain
# Needs CMake, Ninja, a C++20 compiler and nlohmann-json. Niced, two jobs (JOBS).
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${1:-$PWD/engine/build/station-host}
mkdir -p "$dir"
dir=$(cd "$dir" && pwd)
eval "$(scripts/build_station_host.sh "$dir")"
engine=$STATION_ENGINE host=$STATION_HOST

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
