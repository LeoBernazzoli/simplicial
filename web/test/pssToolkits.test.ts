// What a .pss records on save (#237): the optional toolkits its blocks come from. Whether you have them is paperboat
// package check's (needs.test.ts, paperboat#259): fits and toolkitGaps went with #237's toast.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BlockDef, ToolkitStatus } from "../src/protocol.ts";
import { neededToolkits } from "../src/flow/pss.ts";

const def = (type: string, group: string) =>
  ({ type, label: type, kind: "function", group, inputs: [], outputs: [], params: [] }) as BlockDef;
const blocks = [def("gain", "math"), def("pid", "control"), def("probe", "tank-rig")];
// as a station sends them: the registry's entries (no names known to the page)
const toolkits: ToolkitStatus[] = [
  { name: "base", repo: "", installed: true, builtin: true, packages: ["math", "signal"] },
  { name: "control", repo: "", installed: true, version: "0.3.1" },
  { name: "opencv", repo: "", installed: false, versions: ["0.2.0", "0.1.2"], default: "0.2.0", blocks: ["blur"] },
  { name: "meshop", repo: "", installed: true, version: "dev" },
];

test("a file needs the optional toolkits its blocks come from, at ^ their installed version", () => {
  assert.deepEqual(
    neededToolkits(
      ["gain", "pid", "pid", "probe", "blur", "mesh_load"],
      [...blocks, def("mesh_load", "meshop")],
      toolkits,
    ).toolkits,
    [{ name: "control", version: "^0.3.1" }, { name: "meshop" }, { name: "opencv" }],
  );
});

test("a lost block's toolkit can't be told: it is named, not left out unsaid", () => {
  assert.deepEqual(neededToolkits(["gain", "lidar_scan", "pid"], blocks, toolkits), {
    toolkits: [{ name: "control", version: "^0.3.1" }],
    unknown: ["lidar_scan"],
  });
});
