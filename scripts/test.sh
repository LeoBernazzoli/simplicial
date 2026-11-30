#!/usr/bin/env bash
# usage: scripts/test.sh [<ctest args>...] : the engine's tests (ctest) in BUILD_DIR=engine/build, after scripts/build.sh -DPAPERBOAT_BUILD_TESTS=ON,
# in the sandbox you are in or this checkout's own (scripts/sandbox.sh --)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -n "${PAPERBOAT_SANDBOX:-}" ] || exec scripts/sandbox.sh -- scripts/test.sh "$@"  # paperboatd and podman: never yours
dir=${BUILD_DIR:-engine/build}
[ -f "$dir/CTestTestfile.cmake" ] || { echo "test.sh: no tests in $dir: run scripts/build.sh -DPAPERBOAT_BUILD_TESTS=ON first" >&2; exit 1; }
nice -n 15 ctest --test-dir "$dir" --output-on-failure "$@"
