#!/usr/bin/env bash
# usage: scripts/bundle_web_part.sh <toolkit folder> <out folder> : bundle a toolkit's web part (simplicial#400) as
# `toolkit install` does (bundle_web in engine/toolkit/src/installer.cpp, the same esbuild flags): every
# <block>/web/index.ts(x) under the folder (not in node_modules, lib, web-dist or a dot folder), one register(host) that
# calls each part's, React and @paperboatlab/ui left external for the page's import map. Writes <out>/index.js, and
# index.css when the parts import styles; no web part removes <out>. ESBUILD is the esbuild binary (default: esbuild on
# PATH). Paperboat's build image runs it for each toolkit it carries (build_wasm_toolkits.sh, paperboat#452).
set -euo pipefail
[ $# -eq 2 ] || { sed -n '2,7p' "$0" >&2; exit 2; }
dir=$(cd "$1" && pwd)
out=$2
esbuild=${ESBUILD:-esbuild}
# a read loop, not mapfile: macOS's bash is 3.2 (#510)
parts=()
while IFS= read -r p; do parts+=("$p"); done < <(cd "$dir" && find . \( -name node_modules -o -name lib -o -name web-dist -o -name '.?*' \) -prune -o \
  -type f \( -name index.ts -o -name index.tsx \) -path '*/web/index.ts*' -print | sed 's#^\./##' | LC_ALL=C sort)
rm -rf "$out"
[ ${#parts[@]} -gt 0 ] || exit 0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
{
  for i in "${!parts[@]}"; do printf 'import * as m%d from "%s";\n' "$i" "$dir/${parts[$i]}"; done
  printf 'export function register(host: unknown) {\n  for (const m of ['
  for i in "${!parts[@]}"; do printf '%sm%d' "$([ "$i" -gt 0 ] && echo ', ')" "$i"; done
  printf '] as { register?: (h: unknown) => void }[]) m.register?.(host);\n}\n'
} > "$work/web-entry.ts"
mkdir -p "$out"
"$esbuild" "$work/web-entry.ts" --bundle --format=esm --jsx=automatic --minify --log-level=error \
  --external:react --external:react/jsx-runtime --external:react-dom --external:@paperboatlab/ui \
  --external:@paperboatlab/ui/* "--outfile=$out/index.js"
