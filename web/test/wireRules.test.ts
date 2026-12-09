// Which wires may join which ports on the Flow canvas, and what type a new wire takes (src/flow/wireRules.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connection } from "@xyflow/react";
import type { FlowNode } from "../src/flow/flowModel.ts";
import { makeNode } from "../src/flow/flowModel.ts";
import { GHOST_IN, GHOST_OUT, portHandle, STORY_DEF } from "../src/flow/groups.ts";
import { wireRules } from "../src/flow/wireRules.ts";
import type { BlockDef, PortDef } from "../src/protocol.ts";

const def = (type: string, inputs: PortDef[], outputs: PortDef[]): BlockDef => ({
  type,
  label: type,
  kind: "function",
  inputs,
  outputs,
  params: [],
});
const nodes: FlowNode[] = [
  makeNode(def("sine", [], [{ id: "y", type: "signal" }]), "sine", 0, 0),
  makeNode(
    def(
      "gain",
      [{ id: "u", type: "signal" }],
      [
        { id: "y", type: "signal" },
        { id: "m", type: "signal", unit: "m" },
      ],
    ),
    "gain",
    200,
    0,
  ),
  makeNode(
    def(
      "scope",
      [
        { id: "a", type: "signal" },
        { id: "s", type: "signal", unit: "s" },
      ],
      [],
    ),
    "scope",
    400,
    0,
  ),
  makeNode(def("camera", [], [{ id: "img", type: "image" }]), "camera", 0, 200),
  makeNode(def("act", [{ id: "in", type: "step" }], [{ id: "next", type: "step" }]), "act", 200, 200),
  {
    id: "story",
    type: "frame",
    position: { x: 0, y: 400 },
    data: { kind: "story", name: "story" },
  } as unknown as FlowNode,
];
const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): Connection => ({
  source,
  sourceHandle,
  target,
  targetHandle,
});
const rules = wireRules(nodes, {});

test("a block's ports are its def's; a story's are its step in and next; anything else has none", () => {
  assert.equal(rules.defOf("gain")?.type, "gain");
  assert.equal(rules.defOf("story"), STORY_DEF);
  assert.equal(rules.defOf("nowhere"), undefined);
});

test("signal to signal joins, and the wire is a signal; a block never wires to itself", () => {
  const c = wire("sine", "y", "gain", "u");
  assert.equal(rules.refusal(c), null);
  assert.equal(rules.isValidConnection(c), true);
  assert.equal(rules.wireType(c), "signal");
  assert.equal(rules.isValidConnection(wire("gain", "y", "gain", "u")), false);
});

test("a port that isn't there, a step to a signal and two units refuse, saying why", () => {
  assert.equal(rules.refusal(wire("sine", "nope", "gain", "u")), "that port is not there");
  assert.equal(rules.refusal(wire("sine", "y", "gain", "nope")), "that port is not there");
  assert.equal(rules.refusal(wire("act", "next", "gain", "u")), "joins a step port to a signal port");
  assert.equal(rules.refusal(wire("gain", "m", "scope", "s")), "carries m into a port in s");
  assert.equal(rules.refusal(wire("gain", "m", "scope", "a")), null); // a port with no unit takes any
  assert.equal(rules.isValidConnection(wire("act", "next", "gain", "u")), false);
});

test("a wire takes its source port's type: an image wire from an image port", () => {
  assert.equal(rules.wireType(wire("camera", "img", "scope", "a")), "image");
  assert.equal(rules.wireType(wire("nowhere", "y", "scope", "a")), "signal"); // no def: a signal
});

test("a wire to a collapsed group's port is a wire to the block inside it", () => {
  const shown: Connection = {
    source: "group",
    sourceHandle: portHandle("sine", "y"),
    target: "gain",
    targetHandle: "u",
  };
  assert.deepEqual(rules.real(shown), wire("sine", "y", "gain", "u"));
  assert.equal(rules.isValidConnection(shown), true);
  const into: Connection = {
    source: "sine",
    sourceHandle: "y",
    target: "group",
    targetHandle: portHandle("sine", "y"),
  };
  assert.equal(rules.isValidConnection(into), false); // inside, it is the same block
});

test("a subsystem's dashed + port takes any wire but a step, and only where In and Out blocks are", () => {
  assert.equal(rules.refusal(wire("sine", "y", "sub", GHOST_IN)), null);
  assert.equal(rules.refusal(wire("sub", GHOST_OUT, "scope", "a")), null);
  assert.equal(
    rules.refusal(wire("act", "next", "sub", GHOST_IN)),
    "a step wire joins a story's in and next, not a new port",
  );
  assert.equal(rules.refusal(wire("sine", "nope", "sub", GHOST_IN)), "that port is not there");
  assert.equal(
    wireRules(nodes, {}, false).refusal(wire("sine", "y", "sub", GHOST_IN)),
    "this station has no In and Out blocks (the engine's group package)",
  );
});
