import assert from "node:assert/strict";
import { test } from "node:test";
import { RecordError, ReplayStore, formatProbe, parseRecord, thinNote } from "../src/replay.ts";
import type { EntityPatch } from "../src/protocol.ts";

test("station history puts the scene back at any time (#284)", () => {
  const h = new ReplayStore();
  h.reset({ a: { id: "a", shape: "box", pos: [0, 0, 0] } });
  h.add(1, [{ id: "a", pos: [1, 0, 0] }]);
  h.add(2, [
    { id: "a", pos: [2, 0, 0] },
    { id: "b", shape: "sphere", pos: [0, 1, 0] },
  ]);
  assert.deepEqual(h.entitiesAt(0).a.pos, [0, 0, 0]);
  assert.deepEqual(h.entitiesAt(1.5).a.pos, [1, 0, 0]);
  assert.deepEqual(h.entitiesAt(2).a.pos, [2, 0, 0]);
  assert.deepEqual(h.entitiesAt(2).b.shape, "sphere"); // a patch may introduce a whole entity
  assert.equal(h.entitiesAt(1).b, undefined);
  assert.equal(h.moved, true);
  h.reset();
  assert.equal(h.moved, false);
});

test("wire probes read a scalar or a vector", () => {
  assert.equal(formatProbe(1.23456), "1.235");
  assert.equal(formatProbe([1, 2.5]), "[1.000, 2.500]");
  assert.equal(formatProbe(0.000123), "1.23e-4");
  assert.equal(formatProbe(undefined), "");
});

test("a record round-trips its channels and rejects what it cannot replay", () => {
  const text = JSON.stringify({
    paperboat: 0,
    engine: "cart-pole",
    run: { id: "run-1", status: "done" },
    channels: [{ node: "sc", id: "a", label: "a", t: [0, 1], v: [2, 3] }],
    scene: { base: {}, frames: [{ t: 1, entities: [{ id: "a", pos: [1, 0, 0] }] }] },
  });
  const r = parseRecord(text);
  assert.equal(r.engine, "cart-pole");
  assert.deepEqual(r.run, { id: "run-1", status: "done" });
  assert.deepEqual(r.channels?.[0].v, [2, 3]);
  assert.deepEqual(r.scene?.frames?.[0].entities[0].id, "a");

  // A foreign writer's signal samples are accepted too, text and vectors included.
  const signals = parseRecord(
    JSON.stringify({
      signals: [
        { type: "signal", node: "sc", t: 0, v: 1, components: [{ id: "x" }] },
        { type: "signal", node: "sc", t: 1, v: [2, 3], components: [{ id: "x" }, { id: "y" }] },
        { type: "signal", node: "sc", t: 2, v: "done" },
      ],
    }),
  );
  assert.deepEqual(
    signals.signals?.map((s) => s.v),
    [1, [2, 3], "done"],
  );

  assert.throws(() => parseRecord("not json"), RecordError);
  assert.throws(() => parseRecord(JSON.stringify({ paperboat: 1, channels: [] })), /unknown record version/);
  assert.throws(() => parseRecord(JSON.stringify({ channels: [] })), /no signals/);
  assert.throws(
    () => parseRecord(JSON.stringify({ channels: [{ node: "sc", id: "a", t: [0], v: [] }] })),
    /matching t and v/,
  );
});

/** A store with every frame, to compare a thinned one with. */
const full = (n: number, dt = 0.1) => {
  const h = new ReplayStore({ maxFrames: Infinity });
  h.reset({ a: { id: "a", shape: "box", pos: [0, 0, 0] }, b: { id: "b", shape: "box", pos: [0, 0, 0] } });
  for (let i = 1; i <= n; i++) h.add(i * dt, i % 3 ? [{ id: "a", pos: [i, 0, 0] }] : [{ id: "b", pos: [0, i, 0] }]);
  return h;
};

test("thinning at the budget keeps the first and last frames, and the scene at every frame it keeps (#289)", () => {
  const h = new ReplayStore({ maxFrames: 8 });
  h.reset({ a: { id: "a", shape: "box", pos: [0, 0, 0] }, b: { id: "b", shape: "box", pos: [0, 0, 0] } });
  for (let i = 1; i <= 100; i++) h.add(i * 0.1, i % 3 ? [{ id: "a", pos: [i, 0, 0] }] : [{ id: "b", pos: [0, i, 0] }]);
  const all = full(100);
  assert.ok(h.frames.length <= 8, `${h.frames.length} frames kept`);
  assert.ok(h.thinned > 1, "it says it thinned");
  assert.ok(Math.abs(h.frames[0].t - 0.1) < 1e-9, "the first frame stays");
  assert.ok(Math.abs(h.frames[h.frames.length - 1].t - 10) < 1e-9, "the last frame stays");
  assert.deepEqual(h.span(), all.span());
  for (const f of h.frames) assert.deepEqual(h.entitiesAt(f.t), all.entitiesAt(f.t), `the scene at ${f.t}`);
  assert.deepEqual(h.entitiesAt(10).a.pos, [100, 0, 0]);
  assert.deepEqual(h.entitiesAt(10).b.pos, [0, 99, 0]);
  // kept frames stay evenly spaced: no gap more than twice another (past the first)
  const gaps = h.frames.slice(2).map((f, i) => f.t - h.frames[i + 1].t);
  assert.ok(Math.max(...gaps) <= 2 * Math.min(...gaps) + 1e-9, `gaps ${gaps.map((g) => g.toFixed(2))}`);
  h.reset();
  assert.equal(h.thinned, 1, "a new run starts with every frame");
});

test("the byte budget thins too, whichever comes first (#289)", () => {
  const mesh = Array.from({ length: 1000 }, (_, i) => i);
  const h = new ReplayStore({ maxBytes: 200_000 });
  h.reset();
  for (let i = 1; i <= 100; i++) h.add(i, [{ id: "m", shape: "mesh", pos: [0, 0, 0], vertices: mesh } as never]);
  assert.ok(h.thinned > 1);
  assert.ok(h.bytes <= 200_000, `${h.bytes} bytes`);
  assert.equal(h.frames[h.frames.length - 1].t, 100);
});

test("keyframes: the scene at any time is the same as replaying every frame from the start (#289)", () => {
  const h = new ReplayStore({ maxFrames: Infinity, keyEvery: 4 });
  h.reset({ a: { id: "a", shape: "box", pos: [0, 0, 0] }, b: { id: "b", shape: "box", pos: [0, 0, 0] } });
  const plain = full(0);
  for (let i = 1; i <= 50; i++) {
    const p: EntityPatch[] = i % 3 ? [{ id: "a", pos: [i, 0, 0] }] : [{ id: "b", pos: [0, i, 0] }];
    h.add(i * 0.1, p);
    plain.add(i * 0.1, p);
  }
  for (let t = -0.05; t < 5.2; t += 0.07) assert.deepEqual(h.entitiesAt(t), plain.entitiesAt(t), `at ${t}`);
});

test("the note under ⋯ when the Station's history thinned (#289)", () => {
  assert.equal(thinNote(1, [0, 20], 600), undefined);
  assert.equal(
    thinNote(8, [0, 3600], 13500),
    "The Station's replay keeps 1 frame in 8 of this run (3600 s): a frame each 0.27 s.",
  );
});

test("a record with no signals loads when the Station moved: record.json of a flow with no Scope (#289)", () => {
  const r = parseRecord(
    JSON.stringify({
      paperboat: 0,
      run: { id: "r", status: "done" },
      signals: [],
      scene: {
        base: { bob: { id: "bob", shape: "sphere", pos: [0, 0, 0] } },
        frames: [{ t: 0.5, entities: [{ id: "bob", pos: [1, 0, 0] }] }],
        thinned: 4,
      },
    }),
  );
  assert.equal(r.signals?.length ?? 0, 0);
  assert.deepEqual(
    r.scene?.frames?.map((f) => f.t),
    [0.5],
  );
  assert.equal(r.scene?.thinned, 4);
  // still nothing to replay: no signals and no Station moves
  assert.throws(
    () => parseRecord(JSON.stringify({ signals: [], scene: { base: {}, frames: [] } })),
    /nothing to replay/,
  );
});
