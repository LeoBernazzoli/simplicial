// The run notch at rest (simplicial#204): the run's state as its key visual, and the fidelity in words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fidelity, peekOf } from "../src/runNotch.ts";
import type { RunState } from "../src/engine.ts";

const run = (status: RunState["status"], progress: number, simTime?: number): RunState => ({ id: "r1", status, progress, simTime });

test("none yet: ▶ Run, an empty grabber", () => {
  assert.deepEqual(peekOf(null, 6, null), { icon: "play", progress: 0, tone: "accent", time: "Run" });
});

test("running: a ring and the grabber fill with its progress, and its time", () => {
  assert.deepEqual(peekOf(run("running", 0.4), 6, null), { ring: 0.4, progress: 0.4, tone: "accent", time: "2.4", unit: "s" });
  // until cancelled: no end, so a full ring, no grabber, the run's own clock
  assert.deepEqual(peekOf(run("running", 0, 12.34), 0, null), { ring: 1, progress: null, tone: "accent", time: "12.3", unit: "s" });
});

test("a replay: the playhead in the grabber; done: ✓ and its length; failed: ⚠ in red; cancelled: where it stopped", () => {
  const replay = { active: true, playing: true, time: 1.5, from: 0, to: 6, speed: 1, loop: false };
  assert.deepEqual(peekOf(run("done", 1), 6, replay), { icon: "debug-pause", progress: 0.25, tone: "accent", time: "1.5", unit: "s" });
  assert.deepEqual(peekOf(run("done", 1), 6, null), { icon: "check", progress: 1, tone: "accent", time: "6.0", unit: "s" });
  assert.deepEqual(peekOf(run("failed", 0.5), 6, null), { icon: "error", progress: 0.5, tone: "danger", time: "failed" });
  assert.deepEqual(peekOf(run("cancelled", 0.5, 3), 6, null), { icon: "debug-stop", progress: 0.5, tone: "accent", time: "3.0", unit: "s" });
});

test("the fidelity: the solver the run uses and its clock step", () => {
  assert.equal(fidelity({}, { solver: "rk45", dt: 0.01 }), "RK45 · dt 0.01 s");
  assert.equal(fidelity({ solver: "euler", dt: 0.001 }, { solver: "rk45", dt: 0.01 }), "Euler · dt 0.001 s");
});
