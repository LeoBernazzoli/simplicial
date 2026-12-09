// Drawing and moving wires on the Flow canvas (src/flow/wireDrag.ts): the decisions its hook makes.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connection } from "@xyflow/react";
import type { Wire } from "../src/flow/flowModel.ts";
import { GHOST_IN, GHOST_OUT } from "../src/flow/groups.ts";
import { isGhost, newPortType, reconnectAnchor } from "../src/flow/wireDrag.ts";
import type { BlockDef } from "../src/protocol.ts";

const scope: BlockDef = {
  type: "scope",
  label: "Scope",
  kind: "monitor",
  inputs: [
    { id: "a", type: "signal" },
    { id: "img", type: "image" },
  ],
  outputs: [],
  params: [],
};
const defOf = (id: string) => (id === "scope" ? scope : undefined);
const conn = (source: string, sourceHandle: string, target: string, targetHandle: string): Connection => ({
  source,
  sourceHandle,
  target,
  targetHandle,
});

test("a wire to or from a dashed + port adds a port; any other wire doesn't", () => {
  assert.equal(isGhost(conn("sine", "y", "sub", GHOST_IN)), true);
  assert.equal(isGhost(conn("sub", GHOST_OUT, "scope", "a")), true);
  assert.equal(isGhost(conn("sine", "y", "scope", "a")), false);
});

test("a new In takes its source's type; a new Out its reader's, a signal when the reader has no such port", () => {
  assert.equal(
    newPortType(conn("cam", "img", "sub", GHOST_IN), () => "image", defOf),
    "image",
  );
  assert.equal(
    newPortType(conn("sub", GHOST_OUT, "scope", "img"), () => "wrong", defOf),
    "image",
  );
  assert.equal(
    newPortType(conn("sub", GHOST_OUT, "other", "x"), () => "wrong", defOf),
    "signal",
  );
});

test("moving a wire's end anchors the other end", () => {
  const w: Wire = { id: "w", source: "sine", sourceHandle: "y", target: "scope", targetHandle: "a", type: "wire" };
  assert.deepEqual(reconnectAnchor(w, "target"), { nodeId: "sine", handleId: "y", type: "source" });
  assert.deepEqual(reconnectAnchor(w, "source"), { nodeId: "scope", handleId: "a", type: "target" });
  assert.deepEqual(reconnectAnchor({ ...w, sourceHandle: undefined }, "target"), {
    nodeId: "sine",
    handleId: null,
    type: "source",
  });
});
