import assert from "node:assert/strict";
import { test } from "node:test";
import { findBlocks, groupsOf, kindWord, libraryToolkits, SHELVES } from "../src/flow/librarySearch.ts";
import type { BlockDef, ToolkitStatus } from "../src/protocol.ts";

const def = (type: string, label: string, group: string, more: Partial<BlockDef> = {}): BlockDef =>
  ({ type, label, group, kind: "function", inputs: [{ id: "u" }], outputs: [{ id: "y" }], params: [], ...more }) as BlockDef;
const gain = def("gain", "Gain", "math", { description: "Multiplies by k" });
const rad = def("rad_to_deg", "Rad to Deg", "math");
const sine = def("sine", "Sine wave", "signal", { description: "A sine of the run's time" });
const start = def("start", "Start", "step", { inputs: [], outputs: [{ id: "next", type: "step" } as never] });
const qp = def("qp", "QP", "optimization");

test("the built-in packages come in their order, other groups after by name", () => {
  assert.deepEqual(groupsOf([qp, start, sine, gain]), ["signal", "math", "step", "optimization"]);
});

test("names first, then a word of the name, then descriptions and ports", () => {
  const all = [sine, gain, rad, start];
  assert.deepEqual(findBlocks(all, "g").map((b) => b.type), ["gain", "rad_to_deg", "sine"]);  // the name, inside a name, the group
  assert.deepEqual(findBlocks(all, "deg").map((b) => b.type), ["rad_to_deg"]);
  assert.deepEqual(findBlocks(all, "sine").map((b) => b.type), ["sine"]);
  assert.deepEqual(findBlocks(all, "time").map((b) => b.type), ["sine"]);
  assert.deepEqual(findBlocks(all, "next").map((b) => b.type), ["start"]);
  assert.equal(findBlocks(all, "  ").length, 4);
  assert.deepEqual(findBlocks(all, "zzz"), []);
});

test("a block with step ports is a step block", () => {
  assert.equal(kindWord(start), "step");
  assert.equal(kindWord(gain), "function");
});

test("the toolkits on their shelves: built in, the station's own, installed, then not installed", () => {
  const rig = def("cart", "Cart", "rig");
  const pid = def("pid", "PID", "control");
  const toolkits: ToolkitStatus[] = [
    { name: "builtin", repo: "", installed: true, builtin: true, packages: ["base", "continuous", "math", "signal", "step"] },
    { name: "control", repo: "https://github.com/paperboatlab/simplicial-toolkit-control.git", installed: true, version: "0.1.2", description: "Control blocks" },
    { name: "optimization", repo: "https://github.com/paperboatlab/simplicial-toolkit-optimization.git", installed: true, version: "unknown" },
    { name: "opencv", repo: "https://github.com/paperboatlab/simplicial-toolkit-opencv.git", installed: false, versions: ["0.2.0", "0.1.0"], blocks: ["gray", "blur"] },
  ];
  const integrator = def("integrator", "Integrator", "continuous");
  const shelves = libraryToolkits([qp, pid, rig, sine, gain, rad, start, integrator], toolkits);
  assert.deepEqual(shelves.map((t) => [t.name, t.group, t.count]), [
    ["signal", "Built in", 1], ["continuous", "Built in", 1], ["math", "Built in", 2], ["step", "Built in", 1],
    ["rig", "This station", 1],
    ["control", "Installed", 1], ["optimization", "Installed", 1],
    ["opencv", "Not installed", 0],
  ]);
  assert.equal(shelves.find((t) => t.name === "control")?.version, "0.1.2");
  assert.equal(shelves.find((t) => t.name === "optimization")?.version, undefined, "a version the station doesn't know isn't shown");
  const opencv = shelves.find((t) => t.name === "opencv")!;
  assert.deepEqual([opencv.installed, opencv.version, opencv.blocks], [false, "0.2.0", ["gray", "blur"]]);
  assert.deepEqual(libraryToolkits([def("blur", "Blur", "opencv")], toolkits).filter((t) => t.name === "opencv").map((t) => t.group), ["Installed"],
    "a toolkit whose blocks the station offers is listed once, with them");
  const older = libraryToolkits([sine, gain, start, rig], toolkits.map((t) => (t.builtin ? { ...t, packages: undefined } : t)));
  assert.deepEqual(older.filter((t) => t.group === "Built in").map((t) => t.name), ["signal", "math", "step"],
    "a station that doesn't name its packages: the library's own as built in");
  assert.ok(SHELVES.indexOf("User toolkit") > SHELVES.indexOf("Installed") && SHELVES.indexOf("User toolkit") < SHELVES.indexOf("Not installed"), "a place kept for simplicial#82");
});
