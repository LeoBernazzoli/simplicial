// A station started on a flow file (`paperboat open f.psf`, served; #261): it sends its own starter, then the file in
// psf.load, and the page puts the file on the starter as File › Open does (`opened`, project.ts): format 1's overrides
// applied, format 0's copies taken, what doesn't fit kept apart.

import assert from "node:assert/strict";
import { test } from "node:test";
import { initial, reduce } from "../src/engine.ts";
import { diff, opened, type Starter } from "../src/project.ts";
import type { Graph, ObjectDef, StationFlow, StationFlow0 } from "../src/protocol.ts";

const flow: Graph = { nodes: [{ id: "slider-1", type: "slider", pos: [0, 0] }], edges: [] };
const starter: Starter = {
  station: { objects: [{ id: "slider-1", type: "slider", props: { mass: 1, max_force: 50 } }] },
  variables: [{ name: "level", type: "number", value: 2 }],
};
const defs = [
  { type: "slider", label: "Slider", props: [{ id: "mass" }, { id: "max_force" }], links: [] },
] as unknown as ObjectDef[];
const one: StationFlow = {
  paperboat: 1,
  station: { name: "rig", version: "0.1.0" },
  overrides: { variables: { level: 5 }, objects: { "slider-1": { props: { mass: 4, colour: 1 } } } },
  variables: [{ name: "gain", type: "number", value: 3 }],
  flow,
};

test("a format 1 file on its station's starter: its overrides applied, its own variables after the station's", () => {
  const o = opened(one, starter, defs, "rig");
  assert.deepEqual(o.flow, flow);
  assert.deepEqual(o.station?.objects[0].props, { mass: 4, max_force: 50 });
  assert.deepEqual(
    o.variables.map((v) => [v.name, v.value]),
    [
      ["level", 5],
      ["gain", 3],
    ],
  );
  assert.deepEqual(
    o.misfits.map((m) => m.key),
    ["objects.slider-1.colour"],
  );
  // what Save writes back: the same overrides (the misfit kept apart, App's `kept`) and the same own variables
  const back = diff(starter, o);
  assert.deepEqual(back.overrides, { variables: { level: 5 }, objects: { "slider-1": { props: { mass: 4 } } } });
  assert.deepEqual(back.own, one.variables);
});

test("a format 0 file on its station's starter: its copies taken", () => {
  const zero: StationFlow0 = {
    paperboat: 0,
    station: "rig",
    flow,
    station_objects: { objects: [{ id: "slider-1", type: "slider", props: { mass: 4, max_force: 50 } }] },
  };
  const o = opened(zero, starter, defs, "rig");
  assert.deepEqual(o.station?.objects[0].props, { mass: 4, max_force: 50 });
  assert.deepEqual(o.variables, starter.variables);
  assert.deepEqual(o.misfits, []);
});

test("psf.load keeps the station's starter and holds the file for the page to open on it", () => {
  let s = reduce(initial, { type: "station.load", station: starter.station! });
  s = reduce(s, { type: "variables.load", variables: starter.variables });
  s = reduce(s, { type: "psf.load", name: "flow", psf: one });
  assert.deepEqual(s.starter.station, starter.station); // what Save diffs against: never the file's header
  assert.deepEqual(s.station, starter.station); // the page opens the file (App's load), which tells the station
  assert.deepEqual(s.served, { name: "flow", psf: one });
});

// The same station restarted (#298): it sends its starter again on connect. The page keeps its flow, and its own
// Station and variables (a served file's overrides, an edit) and sends them back (useEngine, `back`); another station
// takes its own.
test("a station restart keeps the page's flow, Station and variables, and says so; another station takes its own", () => {
  const hello = (engine: string) => ({ type: "hello", protocol: "paperboat/0", engine, version: "0.1.8" }) as const;
  const connect = (s: ReturnType<typeof reduce>, engine: string) => {
    s = reduce(s, { type: "connection", value: "open" });
    s = reduce(s, hello(engine) as never);
    s = reduce(s, { type: "graph.load", graph: structuredClone(flow) });
    s = reduce(s, { type: "variables.load", variables: starter.variables });
    return reduce(s, { type: "station.load", station: starter.station! });
  };
  let s = connect(initial, "rig");
  assert.equal(s.back, undefined, "a first connection takes the starter");
  const o = opened(one, starter, defs, "rig");
  s = reduce(s, { type: "file.open", opened: o });
  assert.equal(s.station?.objects[0]?.props?.mass, 4);

  s = reduce(s, { type: "connection", value: "closed" });
  s = connect(s, "rig");
  assert.equal(s.station?.objects[0]?.props?.mass, 4, "the file's overrides kept");
  assert.equal(s.loaded, o.flow, "the file's flow kept, not the starter's");
  assert.deepEqual(
    s.variables.map((v) => [v.name, v.value]),
    [
      ["level", 5],
      ["gain", 3],
    ],
  );
  assert.deepEqual(
    s.starter.station,
    starter.station,
    "the starter is still the station's: New and Save diff against it",
  );
  assert.deepEqual(
    s.back,
    { n: 1, graph: o.flow, station: o.station, variables: o.variables },
    "sent back to the station",
  );
  assert.match(s.logs.at(-1)!.text, /kept the page's Station and variables/);

  // an edit by hand, then a second restart: the same
  const edited = { objects: [{ ...o.station!.objects[0], props: { mass: 3, max_force: 50 } }] };
  s = reduce(s, { type: "edit", station: edited });
  s = connect(reduce(s, { type: "connection", value: "closed" }), "rig");
  assert.equal(s.station, edited);
  assert.equal(s.back?.n, 2);

  // nothing of the page's own: its flow (the canvas, edited or not) kept, nothing sent, nothing said
  let plain = connect(initial, "rig");
  const canvas = plain.loaded!;
  plain = connect(reduce(plain, { type: "connection", value: "closed" }), "rig");
  assert.deepEqual(plain.back, { n: 1, graph: canvas });
  assert.equal(plain.loaded, canvas, "the canvas isn't loaded again");
  assert.deepEqual(plain.station, starter.station);
  assert.doesNotMatch(plain.logs.at(-1)!.text, /kept/);

  // another station on the same URL: its own starter
  const other = { objects: [{ id: "slider-1", type: "slider", props: { mass: 9, max_force: 1 } }] };
  s = reduce(reduce(s, { type: "connection", value: "closed" }), { type: "connection", value: "open" });
  s = reduce(s, hello("other") as never);
  s = reduce(s, { type: "graph.load", graph: { nodes: [], edges: [] } });
  s = reduce(s, { type: "station.load", station: other });
  assert.equal(s.back, undefined);
  assert.equal(s.station, other);
  assert.deepEqual(s.loaded, { nodes: [], edges: [] }, "its own flow");
});
