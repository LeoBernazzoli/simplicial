import assert from "node:assert/strict";
import { test } from "node:test";
import type { BlockDef, ToolkitStatus } from "../src/protocol.ts";
import { fits, neededToolkits, toolkitGaps } from "../src/flow/pss.ts";

const def = (type: string, group: string) => ({ type, label: type, kind: "function", group, inputs: [], outputs: [], params: [] }) as BlockDef;
const blocks = [def("gain", "math"), def("pid", "control"), def("probe", "tank-rig")];
// as a station sends them: the registry's entries (no names known to the page)
const toolkits: ToolkitStatus[] = [
  { name: "base", repo: "", installed: true, builtin: true, packages: ["math", "signal"] },
  { name: "control", repo: "", installed: true, version: "0.3.1" },
  { name: "opencv", repo: "", installed: false, versions: ["0.2.0", "0.1.2"], default: "0.2.0", blocks: ["blur"] },
  { name: "meshop", repo: "", installed: true, version: "dev" },
];

test("^ keeps the major and takes this version or newer; dev and no range always fit", () => {
  assert.ok(fits("0.3.1", "^0.3.1"));
  assert.ok(fits("0.9.0", "^0.3.1"));
  assert.ok(!fits("0.3.0", "^0.3.1"));
  assert.ok(!fits("1.0.0", "^0.3.1"));
  assert.ok(fits("dev", "^0.3.1"));
  assert.ok(fits("0.1.0", undefined));
  assert.ok(fits("0.9.0", ">=0.3.1") && fits("2.0.0", ">=0.3.1") && !fits("0.3.0", ">=0.3.1"));
  assert.ok(fits("0.3.1", "0.3.1") && fits("0.3.1", "=0.3.1") && !fits("0.3.2", "0.3.1"));
  assert.ok(!fits("0.3.1", "latest"), "a range it can't read fits nothing");
});

test("a file needs the optional toolkits its blocks come from, at ^ their installed version", () => {
  assert.deepEqual(neededToolkits(["gain", "pid", "pid", "probe", "blur", "mesh_load"], [...blocks, def("mesh_load", "meshop")], toolkits).toolkits, [
    { name: "control", version: "^0.3.1" },
    { name: "meshop" },
    { name: "opencv" },
  ]);
});

test("a lost block's toolkit can't be told: it is named, not left out unsaid", () => {
  assert.deepEqual(neededToolkits(["gain", "lidar_scan", "pid"], blocks, toolkits), { toolkits: [{ name: "control", version: "^0.3.1" }], unknown: ["lidar_scan"] });
});

test("a gap for each toolkit missing, too old, too new or unknown, with the version to install", () => {
  const gaps = toolkitGaps([
    { name: "control", version: "^0.3.0" },
    { name: "opencv", version: "^0.1.0" },
    { name: "meshop", version: "^2.0.0" },
    { name: "lidar" },
  ], toolkits);
  assert.deepEqual(gaps, [
    { name: "opencv", want: "^0.1.0", problem: "missing", install: "0.2.0" },
    { name: "lidar", problem: "unknown" },
  ]);
  assert.deepEqual(toolkitGaps([{ name: "control", version: "^0.4.0" }], toolkits), [{ name: "control", want: "^0.4.0", have: "0.3.1", problem: "old", install: undefined }].map(({ install: _, ...g }) => g));
  assert.deepEqual(toolkitGaps([{ name: "control", version: "^0.2.0" }, { name: "control", version: "^0.1.0" }], [{ name: "control", repo: "", installed: true, version: "1.2.0" }]).map((g) => g.problem), ["newer", "newer"]);
});

test("nothing that fits: no install offered, never an unchecked default or the version installed", () => {
  const opencv = toolkits[2];
  assert.deepEqual(toolkitGaps([{ name: "opencv", version: "^1.0.0" }], toolkits), [{ name: "opencv", want: "^1.0.0", problem: "missing" }]);
  const ctl = { name: "control", repo: "", installed: true, version: "0.3.1", versions: ["0.3.1", "0.3.0"], default: "0.3.1" };
  assert.deepEqual(toolkitGaps([{ name: "control", version: "^0.4.0" }], [ctl]), [{ name: "control", want: "^0.4.0", have: "0.3.1", problem: "old" }]);
  assert.deepEqual(toolkitGaps([{ name: "control", version: "^0.4.0" }], [{ ...ctl, versions: ["0.5.0", "0.4.2", "0.3.1"] }])[0].install, "0.5.0");
  assert.deepEqual(toolkitGaps([{ name: "opencv", version: "^0.2.0" }], [{ ...opencv, versions: undefined }])[0].install, "0.2.0", "the default, when it fits");
});
