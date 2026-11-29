#!/bin/sh
# The release tarball's folder (release.yml), from a built engine: `scripts/pack.sh <folder> [<engine build>]`.
# bin/ (the app's CLI, the engine, the scratchpad), the SDK, and the files that mark the folder as the engine's
# root (toolkits.toml, engine/toolkit/). The page (web/dist) and the icon are the release's to add.
set -e
top=$1 build=${2:-engine/build}
[ -n "$top" ] || { echo "usage: scripts/pack.sh <folder> [<engine build>]" >&2; exit 2; }
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$top/bin" "$top/web" "$top/engine/toolkit"
top=$(cd "$top" && pwd)
cp "$root/bin/simplicial" "$build/scratchpad/paperboat-scratchpad" "$top/bin/"
cp "$build/tools/simplicial-engine" "$top/bin/simplicial-engine"
# the SDK (lib/cmake/Paperboat, headers, static libraries): C++ stations build against it, as
# Articula's exported ones do; the engine finds it beside its own bin/ (installer sdk_dir)
cmake --install "$build" --prefix "$top" --component dev > /dev/null
cd "$root" && cp -r protocol scripts commands.toml toolkits.toml LICENSE README.md "$top/"
