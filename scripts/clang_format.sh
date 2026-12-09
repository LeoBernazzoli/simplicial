#!/usr/bin/env bash
# The C++ formatter: clang-format (pinned in package.json, as WebAssembly, so `npm ci` is the only install) over
# every tracked C++ file, with .clang-format and .clang-format-ignore. Rewrites them; --check only says which differ.
set -euo pipefail
cd "$(dirname "$0")/.."
clang_format=node_modules/.bin/clang-format
[[ -x $clang_format ]] || { echo "clang_format.sh: $clang_format is missing; run npm ci" >&2; exit 2; }
if [[ ${1:-} == --check ]]; then args=(--dry-run -Werror); else args=(-i); fi
git ls-files -z '*.cpp' '*.hpp' '*.h' '*.c' '*.cc' | xargs -0 "$clang_format" "${args[@]}"
