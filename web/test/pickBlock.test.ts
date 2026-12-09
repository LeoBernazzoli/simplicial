// A block picked from elsewhere, selected alone on its level (src/flow/pickBlock.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FlowNode } from "../src/flow/flowModel.ts";
import { selectOnly, shownLevel } from "../src/flow/pickBlock.ts";

const node = (id: string, more: Record<string, unknown> = {}) =>
  ({ id, type: "block", position: { x: 0, y: 0 }, data: {}, ...more }) as unknown as FlowNode;
const frame = (id: string, kind: string) =>
  ({ id, type: "frame", position: { x: 0, y: 0 }, data: { kind, label: id } }) as unknown as FlowNode;

test("the picked block is the one selected; the untouched nodes stay the same objects", () => {
  const a = node("a", { selected: true }),
    b = node("b"),
    c = node("c");
  const [a2, b2, c2] = selectOnly([a, b, c], "b");
  assert.equal(a2.selected, false);
  assert.equal(b2.selected, true);
  assert.equal(c2, c);
  assert.equal(a.selected, true); // the old nodes untouched
});

test("a block is shown on its subsystem or story; in a visual frame or at the top, on the top", () => {
  const sub = frame("s", "subsystem"),
    vis = frame("v", "visual");
  const nodes = [sub, vis, node("in", { parentId: "s" }), node("framed", { parentId: "v" }), node("top")];
  assert.equal(shownLevel(nodes[2], nodes), "s");
  assert.equal(shownLevel(nodes[3], nodes), null);
  assert.equal(shownLevel(nodes[4], nodes), null);
  assert.equal(shownLevel(node("lost", { parentId: "gone" }), nodes), null);
});
