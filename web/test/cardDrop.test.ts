// A block's card dropped on the Flow canvas (src/flow/cardDrop.ts): what the drop does, insert into a wire, connect to
// a near port or place, and what its hint says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeDrop, type Handle, planDrop } from "../src/flow/cardDrop.ts";
import type { Wire } from "../src/flow/flowModel.ts";
import type { BlockDef, PortDef } from "../src/protocol.ts";

const def = (type: string, inputs: PortDef[], outputs: PortDef[]): BlockDef => ({
  type,
  label: type,
  kind: "function",
  inputs,
  outputs,
  params: [],
});
const sine = def("sine", [], [{ id: "y", type: "signal" }]);
const scope = def("scope", [{ id: "a", type: "signal" }], []);
const act = def("act", [{ id: "in", type: "step" }], [{ id: "next", type: "step" }]);
const gain = def("gain", [{ id: "u", type: "signal" }], [{ id: "y", type: "signal" }]);
const defs: Record<string, BlockDef> = { sine, scope, act, gain };
const defOf = (id: string) => defs[id];
const w: Wire = { id: "w1", source: "sine", sourceHandle: "y", target: "scope", targetHandle: "a", type: "wire" };
const handle = (node: string, h: string, side: Handle["side"], hx: number, hy: number): Handle => ({
  node,
  handle: h,
  side,
  hx,
  hy,
});

test("dropped on a wire it both takes and gives, a block is inserted into it", () => {
  const plan = planDrop(gain, { x: 0, y: 0, wire: w, handles: [] }, [w], defOf);
  assert.deepEqual(plan, { kind: "insert", wire: w, input: gain.inputs[0], output: gain.outputs[0] });
  assert.equal(describeDrop(gain, plan), "Insert gain: sine.y → u, y → scope.a");
  // a step block on a signal wire: not inserted, placed
  assert.deepEqual(planDrop(act, { x: 0, y: 0, wire: w, handles: [] }, [w], defOf), { kind: "place" });
});

test("near a port it can join, a block connects to the nearest; within 56 px only", () => {
  const handles = [handle("sine", "y", "source", 30, 0), handle("sine", "y", "source", 10, 0)];
  const plan = planDrop(gain, { x: 0, y: 0, handles }, [], defOf);
  assert.deepEqual(plan, {
    kind: "port",
    node: "sine",
    handle: "y",
    side: "source",
    port: gain.inputs[0],
    hx: 10,
    hy: 0,
  });
  assert.equal(describeDrop(gain, plan), "Connect sine.y → u");
  assert.deepEqual(planDrop(gain, { x: 0, y: 0, handles: [handle("sine", "y", "source", 57, 0)] }, [], defOf), {
    kind: "place",
  });
});

test("a signal input already wired, a group's handle, or a port of another type is passed over", () => {
  const target = handle("scope", "a", "target", 5, 0);
  assert.equal(planDrop(gain, { x: 0, y: 0, handles: [target] }, [], defOf).kind, "port");
  assert.equal(describeDrop(gain, planDrop(gain, { x: 0, y: 0, handles: [target] }, [], defOf)), "Connect y → scope.a");
  assert.equal(planDrop(gain, { x: 0, y: 0, handles: [target] }, [w], defOf).kind, "place"); // taken
  assert.equal(
    planDrop(gain, { x: 0, y: 0, handles: [handle("g", "sine::y", "source", 1, 0)] }, [], defOf).kind,
    "place",
  );
  assert.equal(planDrop(act, { x: 0, y: 0, handles: [handle("sine", "y", "source", 1, 0)] }, [], defOf).kind, "place");
});

test("a step input takes more than one wire", () => {
  const stepWire: Wire = {
    id: "s",
    source: "x",
    sourceHandle: "next",
    target: "act",
    targetHandle: "in",
    type: "wire",
  };
  const plan = planDrop(act, { x: 0, y: 0, handles: [handle("act", "in", "target", 1, 0)] }, [stepWire], defOf);
  assert.equal(plan.kind, "port");
});

test("nothing near: the hint says it places the block", () => {
  assert.equal(describeDrop(sine, { kind: "place" }), "Place sine here");
});
