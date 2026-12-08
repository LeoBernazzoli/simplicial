#!/usr/bin/env bash
# usage: scripts/build_station_host.sh <dir> : Paperboat's station host, paperboat-station (paperboat#301), built against
# this checkout's engine, in <dir>, and the paths printed for `eval` or $GITHUB_ENV:
#   STATION_HOST=<dir>/paperboat-build/paperboat-station
#   STATION_ENGINE=<dir>/engine-build/tools/simplicial-engine
# Builds in <dir>:
#   sdk, engine-build  this checkout's engine, static, installed as the SDK paperboat-station links, with
#                      simplicial-engine
#   paperboat          paperboat at PAPERBOAT_COMMIT, and paperboat-station built against that SDK, with Wasmtime's C
#                      API pinned by paperboat's scripts/wasmtime.sh
# Linux and macOS, x86_64 and arm64 (W5's runners, #257); Windows waits for paperboat#3. Needs CMake, Ninja and a C++20
# compiler. Niced, two jobs (JOBS).
set -euo pipefail
[ $# -eq 1 ] || { sed -n '2,12p' "$0" >&2; exit 2; }
# paperboat-station (paperboat#390): its merge commit on paperboat main; the paperboat release once there is one
PAPERBOAT_COMMIT=80389331e6247a6e9c929ec15234fbb340beaaee
cd "$(dirname "$0")/.."
mkdir -p "$1"
dir=$(cd "$1" && pwd)
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}

# this checkout's engine: the SDK (static, as paperboat-station links it) and simplicial-engine
nice -n 15 cmake -S engine -B "$dir/engine-build" -DCMAKE_BUILD_TYPE=Release -DPAPERBOAT_BUILD_TESTS=OFF \
  -DPAPERBOAT_BUILD_BENCH=OFF -DPAPERBOAT_SHARED_LIBS=OFF -DPAPERBOAT_INSTALL=ON -DCMAKE_INSTALL_PREFIX="$dir/sdk" >&2
nice -n 15 cmake --build "$dir/engine-build" >&2
nice -n 15 cmake --install "$dir/engine-build" >/dev/null

# paperboat-station at the pin, against it
if [ "$(git -C "$dir/paperboat" rev-parse HEAD 2>/dev/null || true)" != "$PAPERBOAT_COMMIT" ]; then
  rm -rf "$dir/paperboat"
  git init -q "$dir/paperboat"
  git -C "$dir/paperboat" fetch -q --depth 1 https://github.com/paperboatlab/paperboat "$PAPERBOAT_COMMIT"
  git -C "$dir/paperboat" checkout -q FETCH_HEAD
fi
wasmtime=$("$dir/paperboat/scripts/wasmtime.sh" "$dir/wasmtime")
nice -n 15 cmake -S "$dir/paperboat" -B "$dir/paperboat-build" -DCMAKE_BUILD_TYPE=Release -DPAPERBOAT_BUILD_TESTS=OFF \
  -DPAPERBOAT_SIMPLICIAL_SDK="$dir/sdk" -DPAPERBOAT_WASMTIME="$wasmtime" >&2
nice -n 15 cmake --build "$dir/paperboat-build" --target paperboat-station >&2
echo "STATION_HOST=$dir/paperboat-build/paperboat-station"
echo "STATION_ENGINE=$dir/engine-build/tools/simplicial-engine"
