#!/usr/bin/env bash
# The C++ part of `npm run check`: the formatter's check (clang_format.sh). Needs `npm ci` first.
set -euo pipefail
exec "$(dirname "$0")/clang_format.sh" --check
