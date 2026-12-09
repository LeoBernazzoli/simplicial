import assert from "node:assert/strict";
import { test } from "node:test";
import type { Graph } from "../src/protocol.ts";
import { buildPss, exposeAs, inlineAs, inlineDefault, outsideRefs, parsePss, PSS_FORMAT } from "../src/flow/pss.ts";

const inside: Graph = {
  nodes: [
    { id: "pid", type: "pid", params: { kp: { var: "kp" }, ki: 0.8, kd: { var: "kd_live" } }, pos: [0, 0] },
    { id: "sat", type: "saturation", params: { upper: { expr: "valve_max * 2 + sin(pi)" }, lower: 0 } },
    { id: "tank", type: "tank_link" },
  ],
  edges: [{ from: ["pid", "y"], to: ["sat", "u"] }],
};
const known = [
  { name: "kd_live", from: "Julix" },
  { name: "valve_max", from: "the flow" },
];
const linked = (t: string) => t === "tank_link";
const bad = (text: string) => {
  try {
    parsePss(text);
  } catch (e) {
    return (e as Error).message;
  }
  assert.fail("expected an error");
};

test("a .pss is built without its empty parts, and reads back as it was", () => {
  const f = buildPss({
    kind: "subsystem",
    name: "level",
    version: "",
    toolkits: [],
    params: [{ name: "kp", type: "number", value: 2, label: "Gain", min: 0 }],
    flow: inside,
    ports: {},
  });
  assert.deepEqual(Object.keys(f), ["paperboat", "kind", "name", "params", "flow"]);
  assert.equal(f.paperboat, PSS_FORMAT);
  assert.deepEqual(parsePss(JSON.stringify(f, null, 2)), f);
});

test("a damaged or newer .pss says why it can't be opened", () => {
  assert.match(bad("{"), /not JSON/);
  assert.match(bad("{}"), /no "paperboat"/);
  assert.match(bad(JSON.stringify({ paperboat: 2, kind: "story", name: "a", flow: inside })), /newer Simplicial/);
  assert.match(bad(JSON.stringify({ paperboat: 1, kind: "frame", name: "a", flow: inside })), /kind must be/);
  assert.match(bad(JSON.stringify({ paperboat: 1, kind: "story", name: "a", flow: { nodes: [] } })), /flow.edges/);
  assert.match(
    bad(JSON.stringify({ paperboat: 1, kind: "story", name: "a", flow: inside, params: [{ name: "x" }] })),
    /params\[0\]/,
  );
  assert.match(
    bad(JSON.stringify({ paperboat: 1, kind: "story", name: "a", flow: inside, toolkits: [{}] })),
    /toolkits\[0\]/,
  );
});

test("Save's rule: only the file's own parameters or values; Julix, the flow and station objects are listed", () => {
  const out = outsideRefs(inside, [{ name: "kp", type: "number", value: 2 }], known, linked);
  assert.deepEqual(out, [
    { node: "pid", param: "kd", name: "kd_live", from: "Julix" },
    { node: "sat", param: "upper", name: "valve_max", from: "the flow" },
    { node: "tank", param: "", name: "tank_link", from: "a station object" },
  ]);
  assert.deepEqual(
    outsideRefs(inside, [], [], () => false).map((o) => o.name),
    ["kp", "kd_live", "valve_max"],
  );
});

test("a nested .pss's values keep the rule too", () => {
  const flow: Graph = {
    nodes: [],
    edges: [],
    groups: [
      {
        id: "inner",
        kind: "subsystem",
        nodes: [],
        source: { path: "a.pss" },
        values: { k: { var: "kd_live" }, j: { var: "kp" } },
      },
    ],
  };
  assert.deepEqual(outsideRefs(flow, [{ name: "kp", type: "number", value: 1 }], known, linked), [
    { node: "inner", param: "k", name: "kd_live", from: "Julix" },
  ]);
});

test("the fixes: expose it as a parameter, or use its value", () => {
  const params = exposeAs([], {
    name: "kd_live",
    type: "number",
    value: 0.15,
    unit: "s",
    min: 0,
    exposed: true,
    tunable: true,
  });
  assert.deepEqual(params, [{ name: "kd_live", type: "number", value: 0.15, unit: "s", min: 0 }]);
  assert.equal(exposeAs(params, { name: "kd_live", type: "number", value: 9 }), params);
  const inlined = inlineAs(inside, "valve_max", 1);
  assert.deepEqual(inlined.nodes[1].params, { upper: { expr: "(1) * 2 + sin(pi)" }, lower: 0 });
  assert.deepEqual(
    outsideRefs(inlineAs(inlined, "kd_live", 0.15), [{ name: "kp", type: "number", value: 2 }], known, () => false),
    [],
  );
});

test("a parameter's formula default keeps the rule too: only the file's other parameters", () => {
  const params = [
    { name: "kp", type: "number" as const, value: 2 },
    { name: "kd", type: "number" as const, expr: "kd_live * 2 + kp + sqrt(pi)" },
  ];
  assert.deepEqual(outsideRefs({ nodes: [], edges: [] }, params, known, linked), [
    { node: "", param: "kd", name: "kd_live", from: "Julix" },
  ]);
  // exposing a variable that is a formula over the flow's: still refused until that is exposed or a value
  const exposed = exposeAs([], { name: "kd", type: "number", expr: "kd_live * 2" });
  assert.deepEqual(
    outsideRefs({ nodes: [], edges: [] }, exposed, known, linked).map((o) => o.name),
    ["kd_live"],
  );
  assert.deepEqual(inlineDefault(exposed, "kd_live", 0.5), [{ name: "kd", type: "number", expr: "(0.5) * 2" }]);
});

test("a parameter's default is a value or a formula, never a reference", () => {
  const f = { paperboat: 1, kind: "subsystem", name: "a", flow: inside };
  assert.match(
    bad(JSON.stringify({ ...f, params: [{ name: "kd", type: "number", value: { var: "kd_live" } }] })),
    /params\[0\]: its value must be a number, true or false, or text/,
  );
  assert.match(
    bad(JSON.stringify({ ...f, params: [{ name: "kd", type: "number", expr: 3 }] })),
    /params\[0\]: its expr must be a formula/,
  );
});

test("a nested subsystem's own parameters count as inside, for its blocks and below; its values use the outer scope", () => {
  const flow: Graph = {
    nodes: [
      { id: "a", type: "gain", params: { k: { var: "ki" } } },
      { id: "b", type: "gain", params: { k: { expr: "ki * kp" } } },
      { id: "c", type: "gain", params: { k: { var: "ki" } } },
    ],
    edges: [],
    groups: [
      {
        id: "inner",
        kind: "subsystem",
        nodes: ["a"],
        mask: [
          { name: "ki", type: "number", value: 1 },
          { name: "kj", type: "number", expr: "ki + kp" },
        ],
        values: { ki: { var: "kp" } },
      },
      { id: "frame", kind: "visual", nodes: ["b"], parent: "inner" },
      { id: "bad", kind: "subsystem", nodes: [], values: { x: { var: "ki" } } },
    ],
  };
  // a and b see inner's ki; c (outside inner) and bad's value (ki is inner's only) don't
  assert.deepEqual(
    outsideRefs(flow, [{ name: "kp", type: "number", value: 2 }], known, linked).map((o) => [o.node, o.param, o.name]),
    [
      ["c", "k", "ki"],
      ["bad", "x", "ki"],
    ],
  );
});
