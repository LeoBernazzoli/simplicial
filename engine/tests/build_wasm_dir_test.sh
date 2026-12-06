#!/usr/bin/env bash
# scripts/build_wasm.sh takes BUILD_DIR relative to the checkout or absolute (#305): an absolute one was configured
# into "$PWD//abs/path". A stand-in cmake records what the script asks of it; nothing is built.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/pb-build-wasm-dir.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"
cat > "$work/bin/cmake" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >> "$CMAKE_CALLS"
STUB
chmod +x "$work/bin/cmake"
export CMAKE_CALLS=$work/calls WASI_SDK_PREFIX=$work/no-sdk PATH=$work/bin:$PATH
fail=0
check() {  # <BUILD_DIR> <the build dir cmake must be given>
  : > "$CMAKE_CALLS"
  BUILD_DIR=$1 "$repo/scripts/build_wasm.sh" >/dev/null
  grep -qxF -- "-S engine --preset wasm -B $2" "$CMAKE_CALLS" && grep -qxF -- "--build $2" "$CMAKE_CALLS" ||
    { echo "FAIL: BUILD_DIR=$1 should build in $2; cmake was called with:"; cat "$CMAKE_CALLS"; fail=1; }
}
check "$work/abs" "$work/abs"
check engine/build/wasm-rel "$repo/engine/build/wasm-rel"
exit $fail
