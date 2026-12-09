import assert from "node:assert/strict";
import { test } from "node:test";
import { makeNode, type BlockNode } from "../src/flow/flowModel.ts";
import type { BlockDef, Variables } from "../src/protocol.ts";
import { newVariable, renamedIn, renameRef, withVariable } from "../src/variableEdits.ts";

test("a new variable takes a free name; a rename follows into formulas and bound params", () => {
  const list: Variables = [
    { name: "x", type: "number", value: 1 },
    { name: "k", type: "number", expr: "x * 2" },
  ];
  assert.equal(newVariable(list).name, "x_2");
  assert.deepEqual(newVariable([]), { name: "x", type: "number", value: 0 });
  const renamed = withVariable(list, "x", { name: "mass", type: "number", value: 1 });
  assert.deepEqual(
    renamed.map((v) => v.name),
    ["mass", "k"],
  );
  assert.equal(renamed[1].expr, "mass * 2");
  assert.deepEqual(renameRef({ var: "x" }, "x", "mass"), { var: "mass" });
  assert.deepEqual(renameRef({ expr: "x + 1" }, "x", "mass"), { expr: "mass + 1" });
  assert.equal(renameRef(3, "x", "mass"), 3);
});

test("a rename rebinds the blocks that use the variable; the others stay the same nodes", () => {
  const def: BlockDef = {
    type: "gain",
    label: "Gain",
    kind: "function",
    inputs: [],
    outputs: [],
    params: [{ id: "k", type: "number", default: 1 }],
  };
  const bound = makeNode(def, "g1", 0, 0, { k: { var: "x" } });
  const plain = makeNode(def, "g2", 0, 0, { k: 3 });
  const formula = makeNode(def, "g3", 0, 0, { k: { expr: "x * 2" } });
  const [a, b, c] = renamedIn([bound, plain, formula], "x", "mass") as BlockNode[];
  assert.deepEqual(a.data.params, { k: { var: "mass" } });
  assert.equal(b, plain);
  assert.deepEqual(c.data.params, { k: { expr: "mass * 2" } });
  assert.deepEqual(bound.data.params, { k: { var: "x" } }); // the old nodes untouched
});
