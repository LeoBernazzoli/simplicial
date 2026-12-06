#!/usr/bin/env bash
# usage: scripts/bench.sh [<paperboat_bench args>...] : the engine's benchmark (engine/bench, #258) natively and as
# WebAssembly under Wasmtime, and a Markdown table of the two: per fixture and solver, the median wall time of
# each, their ratio (WebAssembly / native) and whether the results are the same bits. By default each fixture runs
# 60 s of simulated time (--duration 60), 7 times after a warm-up. Builds paperboat_bench first, niced, two jobs:
# natively in BUILD_DIR (engine/build), for WebAssembly in WASM_BUILD_DIR (engine/build/wasm, scripts/build_wasm.sh).
# NATIVE_ONLY=1 skips WebAssembly. The raw JSON lines go to OUT (engine/build/bench), one file per target.
set -euo pipefail
cd "$(dirname "$0")/.."
native_dir=${BUILD_DIR:-engine/build}
wasm_dir=${WASM_BUILD_DIR:-engine/build/wasm}
out=${OUT:-engine/build/bench}
args=("$@")
[ ${#args[@]} -gt 0 ] || args=(--duration 60)
mkdir -p "$out"

export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}
nice -n 15 cmake -S engine -B "$native_dir" -DCMAKE_BUILD_TYPE=Release -DPAPERBOAT_BUILD_BENCH=ON >/dev/null
nice -n 15 cmake --build "$native_dir" --target paperboat_bench
echo "bench.sh: native" >&2
nice -n 15 "$native_dir/bench/paperboat_bench" engine/bench "${args[@]}" | tee "$out/native.jsonl"

if [ "${NATIVE_ONLY:-0}" != 1 ]; then
  if [ -z "${WASI_SDK_PREFIX:-}" ] || [ -z "${WASMTIME:-}" ]; then
    eval "$(scripts/wasm_toolchain.sh)"
    export WASI_SDK_PREFIX WASMTIME
  fi
  PRESET=wasm BUILD_DIR="$wasm_dir" TARGET=paperboat_bench scripts/build_wasm.sh >/dev/null
  echo "bench.sh: WebAssembly (Wasmtime)" >&2
  bench=$PWD/engine/bench
  nice -n 15 "$WASMTIME" run -W exceptions=y --dir "$bench::$bench" "$wasm_dir/bench/paperboat_bench" "$bench" "${args[@]}" |
    tee "$out/wasm.jsonl"
fi

python3 - "$out" <<'PY'
import json, pathlib, sys
out = pathlib.Path(sys.argv[1])
def load(name):
    p = out / name
    return {(r["fixture"], r["solver"]): r for r in map(json.loads, p.read_text().splitlines())} if p.exists() else {}
native, wasm = load("native.jsonl"), load("wasm.jsonl")
print()
print("| fixture | solver | steps | native ms | native ns/step | wasm ms | wasm ns/step | wasm / native | same bits |")
print("|---|---|--:|--:|--:|--:|--:|--:|---|")
for key, n in native.items():
    w = wasm.get(key)
    row = [key[0], key[1], str(n["steps"]), f'{n["median_ms"]:.2f}', f'{n["ns_per_step"]:.0f}']
    if w:
        row += [f'{w["median_ms"]:.2f}', f'{w["ns_per_step"]:.0f}', f'{w["median_ms"] / n["median_ms"]:.2f}×',
                "yes" if w["digest"] == n["digest"] else "no"]
    else:
        row += ["", "", "", ""]
    print("| " + " | ".join(row) + " |")
PY
