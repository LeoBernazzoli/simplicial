// What a .pss needs (paperboat#259, P7, #282): its toolkits asked of `paperboat package check`, and the kit's NeedsNotice
// rows from the answer: under each, the file's blocks that toolkit has and this station hasn't (the mockup's "toolkit ·
// its blocks lqr, kalman"); the title counts what is unmet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { needShown, refusedWork, type NeedCheck } from "@paperboatlab/ui/packages";
import type { BlockDef, SubsystemFile, ToolkitStatus } from "../src/protocol.ts";
import { needRows, needsText, needsTitle, pssNeeds, refusedRows, refusedText } from "../src/needs.ts";

const node = (id: string, type: string) => ({ id, type, params: {} });
const file = (more: Partial<SubsystemFile> = {}): SubsystemFile => ({
  paperboat: 1,
  kind: "subsystem",
  name: "lift-control",
  flow: {
    nodes: [node("a", "step"), node("b", "lqr"), node("c", "kalman"), node("d", "camera"), node("e", "lqr")],
    edges: [],
  },
  toolkits: [{ name: "control", version: "^0.3.1" }, { name: "vision", version: "^0.1.0" }, { name: "meshop" }],
  ...more,
});
const def = (type: string) =>
  ({ type, label: type, kind: "function", group: "math", inputs: [], outputs: [], params: [] }) as BlockDef;
const toolkits: ToolkitStatus[] = [
  { name: "control", repo: "", installed: false, blocks: ["lqr", "kalman", "pid"] },
  { name: "vision", repo: "", installed: false, blocks: ["camera"] },
];
const check = (more: Partial<NeedCheck>): NeedCheck => ({
  kind: "toolkit",
  name: "control",
  range: "^0.3.1",
  state: "missing",
  have: null,
  from: null,
  install: null,
  ...more,
});

test("a .pss's needs are its toolkits, each a toolkit kind with its range (none: any)", () => {
  assert.deepEqual(pssNeeds(file()), [
    { kind: "toolkit", name: "control", range: "^0.3.1" },
    { kind: "toolkit", name: "vision", range: "^0.1.0" },
    { kind: "toolkit", name: "meshop", range: "" },
  ]);
  assert.deepEqual(pssNeeds(file({ toolkits: undefined })), []);
});

test("each row says its kind and the lost blocks it brings, once each; a toolkit the station has says only its kind", () => {
  const rows = needRows(
    [
      check({ install: { package: "control", version: "0.3.1", update: false } }),
      check({ name: "vision", range: "^0.1.0", state: "unknown" }),
      check({ name: "meshop", range: "", state: "ok", have: "dev" }),
    ],
    file(),
    toolkits,
    [def("step")],
  );
  assert.deepEqual(
    rows.map((r) => r.sub),
    ["toolkit · its blocks lqr, kalman", "toolkit · its block camera", "toolkit"],
  );
  assert.equal(rows[0].install?.version, "0.3.1", "the check's own row, kept");
  assert.deepEqual(
    needRows([check({})], file(), toolkits, [def("step"), def("lqr"), def("kalman")]).map((r) => r.sub),
    ["toolkit"],
    "its blocks are here: none lost",
  );
});

test("the title counts what is unmet, and names it when it is one; the line says what happens meanwhile", () => {
  const two = [check({}), check({ name: "vision", state: "unknown" }), check({ name: "meshop", state: "ok" })];
  assert.equal(needsTitle("lift-control.pss", two), "lift-control.pss needs 2 packages.");
  assert.equal(needsTitle("lift-control.pss", [check({})]), "lift-control.pss needs control.");
  assert.equal(
    needsText(two),
    "Their blocks stay as lost blocks until they are installed; installing restarts the station to load them.",
  );
  assert.equal(
    needsText([check({})]),
    "Its blocks stay as lost blocks until it is installed; installing restarts the station to load them.",
  );
});

test("a refusal in the resolver's words, as the mockup says it: its reason, not the CLI's own lead-in again", () => {
  // the kit's words (paperboat-ui#221), as Simplicial said them
  assert.equal(
    refusedWork(
      "control",
      "paperboat: control can't be installed: ControlSystems 1.10 needs Polynomials 4\nyou have 3.2 (from mpc)\nmore\n",
    ).text,
    "can't be installed · ControlSystems 1.10 needs Polynomials 4; you have 3.2 (from mpc) · nothing was changed",
  );
  assert.equal(refusedWork("control", "no network").text, "can't be installed · no network · nothing was changed");
});

test("the CLI's own refusal reads once: its reason, not its lead-in and nothing was changed: again (paperboat-ui#221)", () => {
  const why =
    "paperboat: control can't be installed: it conflicts with your packages, or can't be resolved; nothing was changed:\nControlSystems 1.10 needs Polynomials 4\n";
  assert.equal(
    refusedWork("control", why).text,
    "can't be installed · ControlSystems 1.10 needs Polynomials 4 · nothing was changed",
  );
});

test("a check the CLI refused (one range it can't read refuses the list, #330): every row failed, in its words, nothing offered", () => {
  const why = "paperboat: meshop: '^0.1' isn't a range Paperboat reads\n";
  const rows = refusedRows(
    [
      { kind: "toolkit", name: "control", range: "^0.3.1" },
      { kind: "toolkit", name: "meshop", range: "^0.1" },
    ],
    why,
  );
  assert.deepEqual(
    rows.map((r) => [r.name, r.range, r.install, r.work]),
    [
      [
        "control",
        "^0.3.1",
        null,
        { state: "failed", text: "couldn't be checked · meshop: '^0.1' isn't a range Paperboat reads", why },
      ],
      [
        "meshop",
        "^0.1",
        null,
        { state: "failed", text: "couldn't be checked · meshop: '^0.1' isn't a range Paperboat reads", why },
      ],
    ],
  );
  assert.equal(needShown(rows).length, 2); // the notice shows them: never nothing
  assert.equal(needsTitle("lift-control.pss", rows), "lift-control.pss needs 2 packages.");
  assert.match(refusedText(rows), /^Paperboat couldn't check them, so nothing is offered/);
  assert.match(refusedText(rows.slice(0, 1)), /^Paperboat couldn't check it,/);
  assert.equal(
    refusedRows([{ kind: "toolkit", name: "x", range: "" }], "")[0].work?.text,
    "couldn't be checked · paperboat package check failed",
  );
});
