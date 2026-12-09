import assert from "node:assert/strict";
import { test } from "node:test";
import type { Graph, SubsystemFile } from "../src/protocol.ts";
import {
  collapseLinks,
  expandLink,
  linkGroup,
  relinked,
  resolveLinks,
  sha256,
  type Files,
  type LinkedGroup,
} from "../src/flow/pssLinks.ts";

const pid: SubsystemFile = {
  paperboat: 1,
  kind: "subsystem",
  name: "pid",
  version: "0.1.0",
  label: "PID",
  params: [{ name: "kp", type: "number", value: 2 }],
  flow: {
    nodes: [
      { id: "in1", type: "inport", pos: [0, 50] },
      { id: "k", type: "gain", params: { k: { var: "kp" } }, pos: [100, 50] },
      { id: "out1", type: "outport", pos: [200, 50] },
    ],
    edges: [
      { from: ["in1", "y"], to: ["k", "u"] },
      { from: ["k", "y"], to: ["out1", "u"] },
    ],
  },
  ports: { left: ["in1::outer"] },
};
const text = JSON.stringify(pid, null, 2);

// a .psf's flow: the group linked, nothing inside it but the wires that reach it
const saved: Graph = {
  nodes: [
    { id: "src", type: "sine", pos: [0, 0] },
    { id: "scope", type: "scope", pos: [600, 0] },
  ],
  edges: [
    { from: ["src", "y"], to: ["c1/in1", "outer"] },
    { from: ["c1/out1", "outer"], to: ["scope", "a"] },
  ],
  groups: [
    {
      id: "c1",
      kind: "subsystem",
      label: "Speed",
      nodes: [],
      pos: [200, 100],
      values: { kp: 5 },
      source: { path: "../lib/pid.pss", name: "pid", sha256: "" },
    },
  ],
};

const files = (map: Record<string, string>): Files => ({
  read: async (p) => {
    if (p in map) return map[p];
    throw new Error("404");
  },
  list: async () => Object.keys(map).filter((p) => p.endsWith(".pss")),
});

test("a linked group's inside is its file's, each id under the group's, placed from its corner", () => {
  const g = expandLink(saved, "c1", pid);
  assert.deepEqual(
    g.nodes.map((n) => [n.id, n.pos]),
    [
      ["src", [0, 0]],
      ["scope", [600, 0]],
      ["c1/in1", [200, 150]],
      ["c1/k", [300, 150]],
      ["c1/out1", [400, 150]],
    ],
  );
  assert.deepEqual(g.edges.slice(2), [
    { from: ["c1/in1", "y"], to: ["c1/k", "u"] },
    { from: ["c1/k", "y"], to: ["c1/out1", "u"] },
  ]);
  const c1 = g.groups![0];
  assert.deepEqual(
    [c1.label, c1.nodes, c1.mask, c1.values, c1.ports],
    ["Speed", ["c1/in1", "c1/k", "c1/out1"], pid.params, { kp: 5 }, { left: ["c1/in1::outer"] }],
  );
  const back = { ...saved, groups: [{ ...saved.groups![0], ports: { left: ["c1/in1::outer"] } }] };
  assert.deepEqual(collapseLinks(g), back, "and back as a .psf keeps it, with the port sides it was shown with");
});

test("two instances of one file never clash, and a nested file's ids sit under both", () => {
  const outer: SubsystemFile = {
    paperboat: 1,
    kind: "subsystem",
    name: "two",
    flow: { nodes: [], edges: [], groups: [{ id: "a", kind: "subsystem", nodes: [], source: { path: "pid.pss" } }] },
  };
  const g = expandLink(
    {
      nodes: [],
      edges: [],
      groups: [
        { id: "x", kind: "subsystem", nodes: [] },
        { id: "y", kind: "subsystem", nodes: [] },
      ],
    },
    "x",
    pid,
  );
  const both = expandLink(g, "y", pid);
  assert.equal(new Set(both.nodes.map((n) => n.id)).size, 6);
  const nested = expandLink({ nodes: [], edges: [], groups: [{ id: "t", kind: "subsystem", nodes: [] }] }, "t", outer);
  assert.deepEqual(
    nested.groups?.map((x) => [x.id, x.parent]),
    [
      ["t", undefined],
      ["t/a", "t"],
    ],
  );
});

test("a group made here and saved as .pss becomes linked: the wires that reach it follow its blocks", () => {
  const here: Graph = {
    nodes: [
      { id: "src", type: "sine" },
      { id: "in1", type: "inport" },
      { id: "k", type: "gain", params: { k: { var: "kp" } } },
      { id: "out1", type: "outport" },
    ],
    edges: [
      { from: ["src", "y"], to: ["in1", "outer"] },
      { from: ["in1", "y"], to: ["k", "u"] },
      { from: ["k", "y"], to: ["out1", "u"] },
    ],
    groups: [{ id: "ctl", kind: "subsystem", nodes: ["in1", "k", "out1"], mask: pid.params }],
  };
  const g = linkGroup(here, "ctl", pid, { path: "pid.pss", name: "pid" });
  assert.deepEqual(g.edges[0], { from: ["src", "y"], to: ["ctl/in1", "outer"] });
  assert.deepEqual(g.groups?.[0].source, { path: "pid.pss", name: "pid" });
  assert.deepEqual(
    collapseLinks(g).nodes.map((n) => n.id),
    ["src"],
  );
});

test("opening: found at its path, its source takes the file's name, version and sha256", async () => {
  const r = await resolveLinks(saved, "flows/speed.psf", files({ "lib/pid.pss": text }));
  assert.deepEqual(
    r.notes.map((n) => [n.kind, n.path]),
    [["ok", "lib/pid.pss"]],
  );
  assert.deepEqual(r.graph.groups?.[0].source, {
    path: "../lib/pid.pss",
    name: "pid",
    version: "0.1.0",
    sha256: await sha256(text),
  });
  assert.equal(r.graph.nodes.length, 5);
});

test("opening: a changed file is noticed by its sha256, and its new inside taken", async () => {
  const withSha = {
    ...saved,
    groups: [{ ...saved.groups![0], source: { path: "../lib/pid.pss", sha256: await sha256(text) } }],
  };
  const newer = JSON.stringify({
    ...pid,
    params: [
      { name: "kp", type: "number", value: 2 },
      { name: "ki", type: "number", value: 0 },
    ],
  });
  const r = await resolveLinks(withSha, "flows/speed.psf", files({ "lib/pid.pss": newer }));
  assert.equal(r.notes[0].kind, "changed");
  assert.deepEqual(
    r.graph.groups?.[0].mask?.map((m) => m.name),
    ["kp", "ki"],
  );
  assert.deepEqual(r.graph.groups?.[0].values, { kp: 5 }, "its values kept");
});

test("opening: a moved file is found by its sha256 in the hub or folder, never by its name alone; the reference follows", async () => {
  const sha = await sha256(text);
  const withSha = {
    ...saved,
    groups: [{ ...saved.groups![0], source: { path: "../lib/pid.pss", name: "pid", sha256: sha } }],
  };
  const r = await resolveLinks(
    withSha,
    "flows/speed.psf",
    files({ "parts/control/pid.pss": text, "other.pss": JSON.stringify({ ...pid, name: "nope" }), "a.psf": "{}" }),
  );
  assert.deepEqual(
    r.notes.map((n) => [n.kind, n.path, "from" in n ? n.from : ""]),
    [["moved", "parts/control/pid.pss", "lib/pid.pss"]],
  );
  assert.equal(r.graph.groups?.[0].source?.path, "../parts/control/pid.pss");
  const two = await resolveLinks(withSha, "flows/speed.psf", files({ "a/pid.pss": text, "b/pid.pss": text }));
  assert.equal(two.notes[0].kind, "missing", "two alike: not guessed");
  // its name alone is never enough: another file called pid is not it
  const byName = await resolveLinks(saved, "flows/speed.psf", files({ "parts/pid2.pss": text }));
  assert.equal(byName.notes[0].kind, "missing", "no sha256 to match");
  const otherPid = await resolveLinks(
    withSha,
    "flows/speed.psf",
    files({ "parts/pid.pss": JSON.stringify({ ...pid, version: "9.9.9" }) }),
  );
  assert.equal(otherPid.notes[0].kind, "missing", "same name, other contents");
});

test("opening: a path that leaves the hub or folder goes missing, never relinked to a file of the same name inside", async () => {
  const sha = await sha256(text);
  const outside = await resolveLinks(
    {
      ...saved,
      groups: [{ ...saved.groups![0], source: { path: "../../elsewhere/pid.pss", name: "pid", sha256: sha } }],
    },
    "flows/speed.psf",
    files({ "lib/pid.pss": text }),
  );
  assert.deepEqual(
    outside.notes.map((n) => [n.kind, "why" in n ? n.why : ""]),
    [["missing", "../../elsewhere/pid.pss is outside this hub or folder"]],
  );
});

test("opening: a missing file keeps the group's ports and wires, and says why; a save keeps the reference", async () => {
  const r = await resolveLinks(saved, "flows/speed.psf", files({}));
  assert.deepEqual(r.notes, [
    { group: "c1", path: "lib/pid.pss", kind: "missing", why: "../lib/pid.pss isn't in this hub or folder" },
  ]);
  assert.deepEqual(
    r.graph.nodes.slice(2).map((n) => [n.id, n.type]),
    [
      ["c1/in1", "inport"],
      ["c1/out1", "outport"],
    ],
  );
  assert.equal((r.graph.groups?.[0] as LinkedGroup).lost, "../lib/pid.pss isn't in this hub or folder");
  assert.deepEqual(collapseLinks(r.graph), saved);
  const outside = await resolveLinks(
    { ...saved, groups: [{ ...saved.groups![0], source: { path: "../../elsewhere/pid.pss" } }] },
    "flows/speed.psf",
    files({ "lib/pid.pss": text }),
  );
  assert.equal(outside.notes[0].kind, "missing", "a path that leaves the hub is never read");
});

test("opening: a .pss that holds itself is refused, nested links resolve beside their file", async () => {
  const loop = JSON.stringify({
    paperboat: 1,
    kind: "subsystem",
    name: "loop",
    flow: { nodes: [], edges: [], groups: [{ id: "me", kind: "subsystem", nodes: [], source: { path: "loop.pss" } }] },
  });
  const r = await resolveLinks(
    { nodes: [], edges: [], groups: [{ id: "g", kind: "subsystem", nodes: [], source: { path: "lib/loop.pss" } }] },
    "f.psf",
    files({ "lib/loop.pss": loop }),
  );
  assert.deepEqual(
    r.notes.map((n) => [n.group, n.kind, "why" in n ? n.why : ""]),
    [
      ["g/me", "missing", "loop.pss holds itself"],
      ["g", "ok", ""],
    ],
  );
  const two = JSON.stringify({
    paperboat: 1,
    kind: "subsystem",
    name: "two",
    flow: {
      nodes: [],
      edges: [],
      groups: [{ id: "a", kind: "subsystem", nodes: [], source: { path: "parts/pid.pss" } }],
    },
  });
  const n = await resolveLinks(
    { nodes: [], edges: [], groups: [{ id: "g", kind: "subsystem", nodes: [], source: { path: "lib/two.pss" } }] },
    "f.psf",
    files({ "lib/two.pss": two, "lib/parts/pid.pss": text }),
  );
  assert.deepEqual(
    n.notes.map((x) => [x.group, x.kind]),
    [
      ["g/a", "ok"],
      ["g", "ok"],
    ],
  );
  assert.ok(n.graph.nodes.some((x) => x.id === "g/a/k"));
});

test("a group saved as .pss keeps a nested link a link, its path from the new file's place", () => {
  // the flow at flows/speed.psf holds ctl, which holds c1 linked to lib/pid.pss (expanded on the canvas)
  const flow = expandLink(
    {
      ...saved,
      groups: [
        { id: "ctl", kind: "subsystem", nodes: [] },
        { ...saved.groups![0], parent: "ctl" },
      ],
    },
    "c1",
    pid,
  );
  const inside = {
    nodes: flow.nodes.filter((n) => n.id.startsWith("c1/")),
    edges: flow.edges.filter((e) => e.from[0].startsWith("c1/") && e.to[0].startsWith("c1/")),
    groups: flow.groups!.filter((g) => g.id === "c1").map(({ parent: _p, ...g }) => g),
  };
  const r = relinked(inside, "flows/speed.psf", "parts/ctl.pss");
  assert.deepEqual(r.nodes, [], "its inside is its own file's");
  assert.deepEqual(
    r.groups?.map((g) => [g.id, g.source?.path, g.nodes, g.mask]),
    [["c1", "../lib/pid.pss", [], undefined]],
  );
  assert.equal(relinked(inside, "flows/speed.psf", "ctl.pss").groups?.[0].source?.path, "lib/pid.pss");
});

test("a stored absolute path goes missing: refused, never joined to the hub", async () => {
  const r = await resolveLinks(
    { ...saved, groups: [{ ...saved.groups![0], source: { path: "/lib/pid.pss", sha256: await sha256(text) } }] },
    "flows/speed.psf",
    files({ "lib/pid.pss": text }),
  );
  assert.deepEqual(
    r.notes.map((n) => [n.kind, "why" in n ? n.why : ""]),
    [["missing", "/lib/pid.pss is outside this hub or folder"]],
  );
});
