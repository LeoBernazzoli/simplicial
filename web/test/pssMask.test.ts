import assert from "node:assert/strict";
import { test } from "node:test";
import type { Graph } from "../src/protocol.ts";
import { outOfRange, paramDefOf, pssFrom, resolveMasks, substitute } from "../src/flow/pss.ts";

test("a name stands for a value, a variable outside or a formula, in a reference and inside a formula", () => {
  const scope = new Map<string, unknown>([
    ["kp", 2],
    ["on", true],
    ["g", { var: "gain" }],
    ["f", { expr: "gain / 3" }],
  ]) as Map<string, never>;
  assert.equal(substitute({ var: "kp" }, scope), 2);
  assert.deepEqual(substitute({ var: "g" }, scope), { var: "gain" });
  assert.deepEqual(substitute({ expr: "kp * on + g - f + sin(t)" }, scope), {
    expr: "(2) * (1) + (gain) - (gain / 3) + sin(t)",
  });
  assert.deepEqual(substitute({ var: "other" }, scope), { var: "other" });
  assert.equal(substitute(5, scope), 5);
});

const flow: Graph = {
  nodes: [
    {
      id: "pid",
      type: "pid",
      params: { kp: { var: "kp" }, ki: { expr: "kp / ti" }, kd: { var: "kd" } },
      pos: [110, 60],
    },
    { id: "deep", type: "gain", params: { k: { var: "kp" } }, pos: [150, 200] },
    { id: "own", type: "gain", params: { k: { var: "kp" } }, pos: [300, 200] },
    { id: "in1", type: "inport", pos: [100, 100] },
    { id: "src", type: "sine", params: { amplitude: { var: "kp" } }, pos: [0, 0] },
  ],
  edges: [
    { from: ["src", "y"], to: ["in1", "outer"] },
    { from: ["in1", "y"], to: ["pid", "u"], points: [[120, 80]] },
  ],
  groups: [
    {
      id: "ctl",
      kind: "subsystem",
      label: "Controller",
      nodes: ["pid", "in1"],
      pos: [100, 50],
      mask: [
        { name: "kp", type: "number", value: 2, unit: "1", min: 0 },
        { name: "ti", type: "number", expr: "kp * 2" },
        { name: "kd", type: "number", value: 0 },
      ],
      values: { kp: 3, kd: { var: "kd_flow" } },
    },
    { id: "frame", kind: "visual", nodes: ["deep"], parent: "ctl", pos: [140, 190] },
    {
      id: "inner",
      kind: "subsystem",
      nodes: ["own"],
      parent: "ctl",
      pos: [290, 190],
      mask: [{ name: "kp", type: "number", value: 9 }],
      values: { kp: { expr: "kp + 1" } },
    },
  ],
};

test("before a run, each group's parameters are filled in: its values, else defaults; nested masks shadow", () => {
  const g = resolveMasks(flow);
  const p = (id: string) => g.nodes.find((n) => n.id === id)!.params;
  assert.deepEqual(p("pid"), { kp: 3, ki: { expr: "(3) / ((3) * 2)" }, kd: { var: "kd_flow" } });
  assert.deepEqual(p("deep"), { k: 3 }, "through a frame");
  assert.deepEqual(p("own"), { k: { expr: "(3) + 1" } }, "the inner group's own kp, from its value over the outer kp");
  assert.deepEqual(p("src"), { amplitude: { var: "kp" } }, "outside: the flow's own kp");
  assert.equal(resolveMasks({ nodes: [], edges: [] }).nodes.length, 0);
});

test("a group as a .pss: its inside at any depth, placed from its corner, without the wires from outside", () => {
  const f = pssFrom(flow, "ctl");
  assert.equal(f.kind, "subsystem");
  assert.equal(f.label, "Controller");
  assert.deepEqual(
    f.params?.map((v) => v.name),
    ["kp", "ti", "kd"],
  );
  assert.deepEqual(
    f.flow.nodes.map((n) => [n.id, n.pos]),
    [
      ["pid", [10, 10]],
      ["deep", [50, 150]],
      ["own", [200, 150]],
      ["in1", [0, 50]],
    ],
  );
  assert.deepEqual(f.flow.edges, [{ from: ["in1", "y"], to: ["pid", "u"], points: [[20, 30]] }]);
  assert.deepEqual(
    f.flow.groups?.map((x) => [x.id, x.parent, x.pos]),
    [
      ["frame", undefined, [40, 140]],
      ["inner", undefined, [190, 140]],
    ],
  );
  assert.throws(() => pssFrom(flow, "frame"), /not a subsystem/);
});

test("ungrouping fills in that group's parameters alone", () => {
  const g = resolveMasks(flow, "inner");
  assert.deepEqual(
    g.nodes.find((n) => n.id === "own")!.params,
    { k: { expr: "kp + 1" } },
    "its value, over the outer kp its blocks now sit under",
  );
  assert.deepEqual(
    g.nodes.find((n) => n.id === "pid")!.params,
    flow.nodes[0].params,
    "the outer group's blocks keep their names",
  );
});

test("a parameter as a field on the group's card, and its limits", () => {
  assert.deepEqual(paramDefOf({ name: "kp", type: "number", value: 2, unit: "N" }), {
    id: "kp",
    type: "number",
    default: 2,
    unit: "N",
  });
  assert.deepEqual(paramDefOf({ name: "on", type: "boolean", value: true }), {
    id: "on",
    type: "boolean",
    default: true,
  });
  assert.deepEqual(paramDefOf({ name: "m", type: "enum", options: ["a", "b"] }), {
    id: "m",
    type: "enum",
    default: "a",
    options: ["a", "b"],
  });
  assert.deepEqual(paramDefOf({ name: "s", type: "text", value: "x" }), { id: "s", type: "text", default: "x" });
  const v = { name: "kp", type: "number" as const, min: 0, max: 50 };
  assert.equal(outOfRange(v, 51), "0 … 50");
  assert.equal(outOfRange(v, -1), "0 … 50");
  assert.equal(outOfRange(v, 10), "");
  assert.equal(outOfRange({ name: "x", type: "number", min: 1 }, 0), "1 … ∞");
  assert.equal(outOfRange(v, { var: "gain" }), "", "a variable is the station's to check");
});

test("a block inside a nested group may use an outer group's parameter: the run gets the outer value, never a flow variable", () => {
  const g: Graph = {
    nodes: [
      { id: "a", type: "gain", params: { k: { var: "kp" } } },
      { id: "b", type: "gain", params: { k: { expr: "ki * kp" } } },
      { id: "c", type: "gain", params: { k: { var: "kp" } } },
    ],
    edges: [],
    groups: [
      {
        id: "outer",
        kind: "subsystem",
        nodes: [],
        mask: [{ name: "kp", type: "number", value: 2 }],
        values: { kp: 7 },
      },
      {
        id: "inner",
        kind: "subsystem",
        nodes: ["a", "b"],
        parent: "outer",
        mask: [{ name: "ki", type: "number", expr: "kp + 1" }],
      },
      {
        id: "other",
        kind: "subsystem",
        nodes: ["c"],
        parent: "outer",
        mask: [{ name: "kp", type: "number", value: 9 }],
      },
    ],
  };
  const r = resolveMasks(g);
  const p = (id: string) => r.nodes.find((n) => n.id === id)!.params;
  assert.deepEqual(p("a"), { k: 7 }, "inner has no kp: outer's");
  assert.deepEqual(p("b"), { k: { expr: "((7) + 1) * (7)" } }, "inner's ki, a formula over outer's kp");
  assert.deepEqual(p("c"), { k: 9 }, "other's own kp shadows outer's");
  // ungrouping outer alone: inner's blocks take outer's kp, other's own kp stays its own
  const u = resolveMasks(g, "outer");
  assert.deepEqual(u.nodes.find((n) => n.id === "a")!.params, { k: 7 });
  assert.deepEqual(u.nodes.find((n) => n.id === "c")!.params, { k: { var: "kp" } });
});
