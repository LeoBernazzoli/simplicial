#!/bin/sh
# Toolkits on a release install (#124): in the release tarball's folder (scripts/pack.sh), `simplicial toolkit install
# control` (which brings optimization) builds them as plugins in $PAPERBOAT_HOME/toolkits. The scratchpad then has
# the control blocks: a PID around an Integrator runs on the run's solver, and its tolerance changes the trace. A C++
# station that links them (the cart-pole example) builds against the release's SDK and runs its starter.
# `release_toolkits_test.sh <engine build> <cart-pole station folder>`. It clones the toolkits and OSQP from GitHub:
# CI runs it as a step of its own, not in ctest.
set -e
build=$(cd "$1" && pwd)
cartpole=$(cd "$2" && pwd)
here=$build/release-toolkits-test
rm -rf "$here" && mkdir -p "$here"
"$(dirname "$0")/../../scripts/pack.sh" "$here/simplicial" "$build" 2> /dev/null
export PAPERBOAT_HOME="$here/home" PAPERBOAT_RUNTIME_DIR="$here/rt"
export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-2}"
app=$here/simplicial/bin
fail() { echo "FAIL: $*"; exit 1; }

"$app/simplicial" toolkit install control
for t in optimization control; do
  ls "$PAPERBOAT_HOME/toolkits/$t/lib/"libpaperboat_plugin_$t.* > /dev/null 2>&1 || fail "no $t plugin in $PAPERBOAT_HOME/toolkits"
done
[ -z "$(ls "$here/simplicial/engine/toolkit")" ] || fail "sources cloned into the release folder: $(ls "$here/simplicial/engine/toolkit")"

# the scratchpad loads them: a PID (control) around an Integrator (control), r = 1, on RK45
"$app/paperboat-scratchpad" --catalog | grep -q '"pid"' || fail "the scratchpad has no pid block"
flow() {
  cat > "$here/pid-$1.psf" <<PSF
{"paperboat": 1, "station": {"name": "scratchpad"}, "run": {"duration": 5, "solver": "rk45", "solver_options": {"rtol": $1, "atol": 1e-9, "max_step": 10}},
 "flow": {"nodes": [{"id": "r", "type": "constant", "params": {"value": 1}}, {"id": "e", "type": "sum", "params": {"signs": "+-"}},
   {"id": "pid", "type": "pid", "params": {"kp": 2, "ki": 1}}, {"id": "plant", "type": "integrator"}, {"id": "scope", "type": "scope"}],
  "edges": [{"from": ["r", "y"], "to": ["e", "a"]}, {"from": ["plant", "y"], "to": ["e", "b"]}, {"from": ["e", "y"], "to": ["pid", "e"]},
   {"from": ["pid", "u"], "to": ["plant", "u"]}, {"from": ["plant", "y"], "to": ["scope", "a"]}]}}
PSF
  (cd "$here" && "$app/paperboat-scratchpad" --psf "pid-$1.psf" --run) > "$here/pid-$1.out" || { tail -5 "$here/pid-$1.out"; fail "the PID flow didn't run (rtol $1)"; }
  grep '"type":"signal"' "$here/pid-$1.out" | grep '"node":"scope"' > "$here/pid-$1.trace"
}
flow 1e-2
flow 1e-9
grep -q '"integrated":"solver"' "$here/pid-1e-2.out" || fail "the PID flow didn't run on the solver: $(grep run.finished "$here/pid-1e-2.out")"
[ -s "$here/pid-1e-2.trace" ] || fail "no Scope trace"
cmp -s "$here/pid-1e-2.trace" "$here/pid-1e-9.trace" && fail "rtol 1e-2 and 1e-9 drew the same trace"
echo "ok: the scratchpad's PID follows the solver ($(wc -l < "$here/pid-1e-2.trace") and $(wc -l < "$here/pid-1e-9.trace") samples)"

# a C++ station that links the toolkits builds against the release's SDK, and runs its starter
cp -r "$cartpole" "$here/cart-pole"
rm -rf "$here/cart-pole/build"
"$app/simplicial" build "$here/cart-pole" || fail "the cart-pole didn't build"
bin=$(find "$here/cart-pole" "$PAPERBOAT_HOME" -name paperboat-cart-pole -type f 2> /dev/null | head -1)
[ -n "$bin" ] || fail "no paperboat-cart-pole binary"
(cd "$here/cart-pole" && "$bin" --run) > "$here/cart-pole.out" || { tail -5 "$here/cart-pole.out"; fail "the cart-pole's starter didn't run"; }
grep -q '"status":"done"' "$here/cart-pole.out" || fail "the cart-pole's starter didn't finish"
echo "ok: the cart-pole built against the release and ran"
