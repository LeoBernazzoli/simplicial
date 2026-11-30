#!/usr/bin/env bash
# usage: scripts/build.sh [<cmake configure args>...] : configure and build the engine (BUILD_DIR=engine/build, BUILD_TYPE=Release, TARGET=all, JOBS=2)
# Through ccache when it is installed (CI keeps its cache between runs). Niced, two jobs by default; CI sets JOBS=4.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${BUILD_DIR:-engine/build}
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}
if command -v ccache >/dev/null; then
  # the environment, not -D: nested builds (a station's `check`, a toolkit's install) use it too
  export CMAKE_CXX_COMPILER_LAUNCHER=${CMAKE_CXX_COMPILER_LAUNCHER:-ccache} CMAKE_C_COMPILER_LAUNCHER=${CMAKE_C_COMPILER_LAUNCHER:-ccache}
  ccache -z >/dev/null
fi
nice -n 15 cmake -S engine -B "$dir" -DCMAKE_BUILD_TYPE="${BUILD_TYPE:-Release}" "$@"
nice -n 15 cmake --build "$dir" ${TARGET:+--target "$TARGET"}
if command -v ccache >/dev/null; then ccache -s; fi
