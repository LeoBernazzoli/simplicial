#!/bin/sh
# Toolkits on a release install (#124, #122): in the release tarball's folder (scripts/pack.sh), the cart-pole example
# is started as an example is; its start fails at once, naming the optimization and control toolkits. The wait screen's
# Install (the page server's POST /__paperboat/station/install) builds them as plugins in $PAPERBOAT_HOME/toolkits and
# starts the station again: it builds against the release's SDK and serves. The scratchpad then has the control
# blocks: a PID around an Integrator runs on the run's solver, and its tolerance changes the trace.
# `release_toolkits_test.sh <engine build> <cart-pole station folder>`. It clones the toolkits and OSQP from GitHub:
# CI runs it as a step of its own, not in ctest.
set -e
build=$(cd "$1" && pwd)
cartpole=$(cd "$2" && pwd)
here=$build/release-toolkits-test
rm -rf "$here" && mkdir -p "$here"
"$(dirname "$0")/../../scripts/pack.sh" "$here/simplicial" "$build" 2> /dev/null
# the release's root, as bin/simplicial sets it: never a checkout this test's folder happens to be in
export PAPERBOAT_HOME="$here/home" PAPERBOAT_RUNTIME_DIR="$here/rt" PAPERBOAT_ROOT="$here/simplicial"
cd "$here"
export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-2}"
app=$here/simplicial/bin
[ -f "$here/simplicial/share/doc/paperboat/LICENSE" ] && [ -d "$here/simplicial/share/doc/paperboat/sundials" ] || { echo "FAIL: the licences aren't in the release"; exit 1; }
fail() { echo "FAIL: $*"; exit 1; }

# the cart-pole, started as `paperboat example open` starts it: no toolkits yet, so it fails before any build
cp -r "$cartpole" "$here/cart-pole"
rm -rf "$here/cart-pole/build"
port=$((20000 + $$ % 5000)) web=$((25000 + $$ % 5000))  # below the ephemeral range (32768+), clear of 30471, 513xx, 592xx
"$app/simplicial-engine" start "$here/cart-pole" --port $port > "$here/start.log" 2>&1 && fail "the cart-pole started without its toolkits"
# both named, in the registry's order (paperboat's toolkits.toml, #132)
grep "toolkits, not installed" "$here/start.log" | grep "optimization" | grep -q "control" || { cat "$here/start.log"; fail "the start didn't name the toolkits"; }
[ ! -d "$here/cart-pole/build" ] || fail "the start ran CMake"

# the wait screen's Install: the page server installs what that start recorded, then starts it again on its port
# (a stand-in page: the release's web/dist is release.yml's to add, and only the server's routes are used here)
mkdir -p "$here/simplicial/web/dist" && echo '<!doctype html><title>Simplicial</title>' > "$here/simplicial/web/dist/index.html"
"$app/simplicial-engine" web start --port $web --host 127.0.0.1 --folder "$here" > "$here/web.log" 2>&1 &
trap 'pkill -f -- "$here/" 2>/dev/null; true' EXIT
for i in $(seq 100); do curl -sf "http://127.0.0.1:$web/" > /dev/null && break; sleep 0.2; done
curl -sf -X POST -H "X-Paperboat-Page: 1" "http://127.0.0.1:$web/__paperboat/station/install?port=$port" > /dev/null \
  || fail "the install failed: $(tail -5 "$here/web.log"; tail -15 "${PAPERBOAT_RUNTIME_DIR:-${XDG_RUNTIME_DIR:-/tmp}/paperboat}/simplicial-station-$port.log" 2>/dev/null)"
state() { curl -sf "http://127.0.0.1:$web/__paperboat/status" | python3 -c "import json,sys; print(next((s['state'] for s in json.load(sys.stdin)['stations'] if s['port'] == $port), ''))"; }
for i in $(seq 600); do [ "$(state)" = running ] && break; [ "$(state)" = failed ] && break; sleep 1; done
[ "$(state)" = running ] || fail "the cart-pole didn't come up after the install ($(state)): $(curl -sf "http://127.0.0.1:$web/__paperboat/status")"
echo "ok: Install built the toolkits, and the cart-pole built against the release and serves"
for t in optimization control; do
  ls "$PAPERBOAT_HOME/toolkits/$t/lib/"libpaperboat_plugin_$t.* > /dev/null 2>&1 || fail "no $t plugin in $PAPERBOAT_HOME/toolkits"
done
[ -z "$(ls "$here/simplicial/engine/toolkit")" ] || fail "sources cloned into the release folder: $(ls "$here/simplicial/engine/toolkit")"

# the scratchpad loads them: a PID (control) around an Integrator (control), r = 1, on RK45
"$app/paperboat-scratchpad" --catalog | grep -q '"pid"' || fail "the scratchpad has no pid block"
# flow <name> <run settings>: the PID flow run headless on the scratchpad, and its Scope's trace in <name>.trace
flow() {
  cat > "$here/pid-$1.psf" <<PSF
{"paperboat": 1, "station": {"name": "scratchpad"}, "run": $2,
 "flow": {"nodes": [{"id": "r", "type": "constant", "params": {"value": 1}}, {"id": "e", "type": "sum", "params": {"signs": "+-"}},
   {"id": "pid", "type": "pid", "params": {"kp": 2, "ki": 1}}, {"id": "plant", "type": "integrator"}, {"id": "scope", "type": "scope"}],
  "edges": [{"from": ["r", "y"], "to": ["e", "a"]}, {"from": ["plant", "y"], "to": ["e", "b"]}, {"from": ["e", "y"], "to": ["pid", "e"]},
   {"from": ["pid", "u"], "to": ["plant", "u"]}, {"from": ["plant", "y"], "to": ["scope", "a"]}]}}
PSF
  ("$app/paperboat-scratchpad" --psf "pid-$1.psf" --run) > "$here/pid-$1.out" || { tail -5 "$here/pid-$1.out"; fail "the PID flow didn't run ($1)"; }
  grep '"type":"signal"' "$here/pid-$1.out" | grep '"node":"scope"' > "$here/pid-$1.trace"
}
flow 1e-2 '{"duration": 5, "solver": "rk45", "solver_options": {"rtol": 1e-2, "atol": 1e-9, "max_step": 10}}'
flow 1e-9 '{"duration": 5, "solver": "rk45", "solver_options": {"rtol": 1e-9, "atol": 1e-9, "max_step": 10}}'
grep -q '"integrated":"solver"' "$here/pid-1e-2.out" || fail "the PID flow didn't run on the solver: $(grep run.finished "$here/pid-1e-2.out")"
[ -s "$here/pid-1e-2.trace" ] || fail "no Scope trace"
cmp -s "$here/pid-1e-2.trace" "$here/pid-1e-9.trace" && fail "rtol 1e-2 and 1e-9 drew the same trace"
echo "ok: the scratchpad's PID follows the solver ($(wc -l < "$here/pid-1e-2.trace") and $(wc -l < "$here/pid-1e-9.trace") samples)"
# a fixed-step solver's sub-steps reach it too: Euler at a 0.2 s clock step, 1 and 20 sub-steps
flow euler-1 '{"duration": 5, "dt": 0.2, "solver": "euler", "solver_options": {"sub_steps": 1}}'
flow euler-20 '{"duration": 5, "dt": 0.2, "solver": "euler", "solver_options": {"sub_steps": 20}}'
[ -s "$here/pid-euler-1.trace" ] || fail "no Scope trace on Euler"
cmp -s "$here/pid-euler-1.trace" "$here/pid-euler-20.trace" && fail "1 and 20 sub-steps drew the same trace"
echo "ok: its sub-steps change the trace on Euler"

# and the cart-pole the restart built runs its starter
bin=$(find "$here/cart-pole" "$PAPERBOAT_HOME" -name paperboat-cart-pole -type f 2> /dev/null | head -1)
[ -n "$bin" ] || fail "no paperboat-cart-pole binary"
(cd "$here/cart-pole" && "$bin" --run) > "$here/cart-pole.out" || { tail -5 "$here/cart-pole.out"; fail "the cart-pole's starter didn't run"; }
grep -q '"status":"done"' "$here/cart-pole.out" || fail "the cart-pole's starter didn't finish"
echo "ok: the cart-pole runs its starter"
