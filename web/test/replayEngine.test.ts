import assert from "node:assert/strict";
import { test } from "node:test";
import { reduce, initial, sceneOf, type Action, type EngineState } from "../src/engine.ts";
import { ReplayStore, runSpan } from "../src/replay.ts";
import { TraceStore } from "../src/traces.ts";
import type { ServerMsg } from "../src/protocol.ts";

const fresh = (): EngineState => ({ ...initial, traces: new TraceStore(), sceneHistory: new ReplayStore(), logs: [] });
/** `useEngine` feeds the trace store as messages arrive; the reducer alone only reads it. */
const feed = (s: EngineState, m: ServerMsg | Action) => {
  if (m.type === "signal") s.traces.add(m);
  else if (m.type === "signals") for (const one of m.list) s.traces.add(one);
  return reduce(s, m);
};
const play = (messages: (ServerMsg | Action)[], from: EngineState = fresh()) => messages.reduce(feed, from);

test("replay starts at the run's end, scrubs, steps and stops at the end (#284)", () => {
  const run = play([
    { type: "run.started", run: "r1" },
    { type: "signal", node: "sc", port: "a", t: 0, v: 1 },
    { type: "signal", node: "sc", port: "a", t: 0.5, v: 2 },
    { type: "signal", node: "sc", port: "a", t: 1, v: 3 },
    { type: "run.finished", run: "r1", status: "done" },
  ]);
  assert.equal(run.replay, null); // a finished run does not open a replay by itself

  const started = reduce(run, { type: "replay.start" });
  assert.deepEqual(started.replay, { active: true, playing: false, time: 1, from: 0, to: 1 });
  assert.deepEqual(started.playback, { speed: 1, loop: false });

  const sought = reduce(started, { type: "replay.seek", t: 0.4 });
  assert.equal(sought.replay?.time, 0.4);
  const stepped = reduce(sought, { type: "replay.step", direction: -1 });
  assert.equal(stepped.replay?.time, 0); // the run's sample spacing is 0.5 s
  const forward = reduce(stepped, { type: "replay.step", direction: 1 });
  assert.equal(forward.replay?.time, 0.5);

  const playing = reduce(forward, { type: "replay.play", playing: true });
  assert.equal(playing.replay?.playing, true);
  const advanced = reduce(playing, { type: "replay.advance", dt: 0.25 });
  assert.equal(advanced.replay?.time, 0.75);
  assert.equal(advanced.replay?.playing, true);
  const ended = reduce(advanced, { type: "replay.advance", dt: 1 });
  assert.deepEqual(ended.replay && [ended.replay.time, ended.replay.playing], [1, false]);

  // Play at the end runs it again from the start.
  assert.equal(reduce(ended, { type: "replay.play", playing: true }).replay?.time, 0);
  assert.equal(reduce(ended, { type: "replay.exit" }).replay, null);
});

test("a run keeps its station changes on the run clock, and replay puts them back (#284)", () => {
  const run = play([
    { type: "scene", entities: [{ id: "cart", shape: "box", pos: [0, 0, 0] }] },
    { type: "run.started", run: "r1" },
    { type: "signal", node: "sc", port: "a", t: 0, v: 0 },
    { type: "signal", node: "sc", port: "a", t: 1, v: 1 },
    { type: "scene.patch", entities: [{ id: "cart", pos: [1, 0, 0] }] },
    { type: "run.finished", run: "r1", status: "done" },
  ]);
  assert.deepEqual(run.sceneHistory.entitiesAt(0).cart.pos, [0, 0, 0]);
  assert.deepEqual(run.sceneHistory.entitiesAt(1).cart.pos, [1, 0, 0]);

  // A run started after that patches the previous scene as its base, then records its own changes.
  const next = play([{ type: "run.started", run: "r2" }], run);
  assert.equal(next.sceneHistory.moved, false);
  assert.deepEqual(next.sceneHistory.base.cart.pos, [1, 0, 0]);
});

test("an opened record becomes a replay, and its errors are named", () => {
  const r = reduce(fresh(), {
    type: "replay.load",
    record: {
      paperboat: 0,
      run: { id: "saved", status: "done" },
      channels: [{ node: "sc", id: "a", label: "a", t: [0, 2], v: [4, 6] }],
      scene: { frames: [{ t: 2, entities: [{ id: "cart", shape: "box", pos: [2, 0, 0] }] }] },
    },
  });
  assert.equal(r.run?.id, "saved");
  assert.deepEqual(r.replay && [r.replay.from, r.replay.to, r.replay.time], [0, 2, 2]);
  assert.deepEqual(r.sceneHistory.entitiesAt(2).cart.pos, [2, 0, 0]);
  assert.deepEqual(r.traces.valuesAt("sc", 1), { a: 4 });
});

test("a scrub or Play starts a replay of the finished run; a loop plays on from the start", () => {
  const run = play([
    { type: "run.started", run: "r1" },
    { type: "signal", node: "sc", port: "a", t: 0, v: 1 },
    { type: "signal", node: "sc", port: "a", t: 2, v: 3 },
    { type: "run.finished", run: "r1", status: "done" },
  ]);
  assert.equal(reduce(run, { type: "replay.seek", t: 0.5 }).replay?.time, 0.5); // a scrub on the timeline
  const playing = reduce(run, { type: "replay.play", playing: true });
  assert.deepEqual(playing.replay && [playing.replay.active, playing.replay.playing, playing.replay.time], [
    true,
    true,
    0,
  ]); // from the start
  const fast = reduce(reduce(playing, { type: "replay.speed", speed: 10 }), { type: "replay.advance", dt: 0.1 });
  assert.equal(fast.replay?.time, 1); // 10×: 1 s of the run in 0.1 s
  const looped = reduce(reduce(fast, { type: "replay.loop", loop: true }), { type: "replay.advance", dt: 0.15 });
  assert.ok(Math.abs((looped.replay?.time ?? NaN) - 0.5) < 1e-9); // past the end by 0.5 s: 0.5 s into the run again
  assert.equal(looped.replay?.playing, true);
  // a step that lands exactly on the end goes round too, rather than stopping there
  const atEnd = reduce(reduce(fast, { type: "replay.loop", loop: true }), { type: "replay.advance", dt: 0.1 });
  assert.deepEqual(atEnd.replay && [atEnd.replay.time, atEnd.replay.playing], [0, true]);
  // a new run ends the replay
  assert.equal(reduce(looped, { type: "run.started", run: "r2" }).replay, null);
  // nothing sampled: nothing to replay
  assert.equal(reduce(fresh(), { type: "replay.play", playing: true }).replay, null);
});

test("a run's replay starts from its own scene, which comes after run.started: patches say only what changed (#126)", () => {
  const arm = (x: number) => ({ id: "arm", shape: "box", pos: [x, 0, 0], size: [1, 1, 1], color: "#888888" });
  const lamp = (on: boolean) => ({
    id: "lamp",
    shape: "box",
    pos: [0, 0, 0],
    size: [1, 1, 1],
    color: on ? "#ff0000" : "#888888",
  });
  const s = play([
    { type: "run.started", run: "r1" },
    { type: "scene", entities: [arm(0), lamp(false)] },
    {
      type: "scene.patch",
      t: 1,
      entities: [
        { id: "arm", pos: [5, 0, 0] },
        { id: "lamp", color: "#ff0000" },
      ],
    },
    { type: "run.finished", run: "r1", status: "done" },
    { type: "run.started", run: "r2" },
    { type: "scene", entities: [arm(0), lamp(false)] },
    { type: "scene.patch", t: 2, entities: [{ id: "arm", pos: [1, 0, 0] }] },
  ] as ServerMsg[]);
  const at1 = s.sceneHistory.entitiesAt(1);
  assert.deepEqual(at1.arm.pos, [0, 0, 0], "before it moved in this run: where this run's scene put it");
  assert.equal(at1.lamp.color, "#888888", "off, as this run started");
  assert.deepEqual(s.sceneHistory.entitiesAt(2).arm.pos, [1, 0, 0]);
});

test("the replay speed and loop the user picked outlast the replay: Esc and a new run keep them", () => {
  const signals = (run: string): (ServerMsg | Action)[] => [
    { type: "run.started", run },
    { type: "signal", node: "sc", port: "a", t: 0, v: 1 },
    { type: "signal", node: "sc", port: "a", t: 1, v: 2 },
    { type: "run.finished", run, status: "done" },
  ];
  const picked = play([...signals("r1"), { type: "replay.speed", speed: 10 }, { type: "replay.play", playing: true }]);
  const ended = reduce(reduce(picked, { type: "replay.advance", dt: 1 }), { type: "replay.loop", loop: true });
  assert.equal(ended.replay?.playing, false);
  const afterEsc = reduce(reduce(ended, { type: "replay.exit" }), { type: "replay.play", playing: true });
  const afterRun = play([...signals("r2"), { type: "replay.play", playing: true }], ended);
  // 10×: 0.05 s of wall time is 0.5 s of the run, from the start again
  for (const s of [afterEsc, afterRun]) assert.equal(reduce(s, { type: "replay.advance", dt: 0.05 }).replay?.time, 0.5);
  for (const s of [ended, afterEsc, afterRun]) assert.deepEqual(s.playback, { speed: 10, loop: true });
});

test("a flow with no Scope replays: the Station's moves are the run's timeline (#289)", () => {
  const run = play([
    { type: "run.started", run: "r1" },
    { type: "scene", entities: [{ id: "bob", shape: "sphere", pos: [0, 0, 0] }] },
    { type: "scene.patch", t: 0.5, entities: [{ id: "bob", pos: [1, 0, 0] }] },
    { type: "scene.patch", t: 1, entities: [{ id: "bob", pos: [2, 0, 0] }] },
    { type: "scene.patch", t: 1.5, entities: [{ id: "bob", pos: [3, 0, 0] }] },
    { type: "run.finished", run: "r1", status: "done" },
  ] as ServerMsg[]);
  assert.equal(run.traces.span(), null, "nothing was plotted");
  assert.equal(run.run?.simTime, 1.5, "the run's clock follows the Station too");
  assert.deepEqual(runSpan(run.traces, run.sceneHistory), [0, 1.5]);

  const started = reduce(run, { type: "replay.start" });
  assert.deepEqual(started.replay, { active: true, playing: false, time: 1.5, from: 0, to: 1.5 });
  const sought = reduce(started, { type: "replay.seek", t: 0.7 });
  assert.deepEqual(sceneOf(sought).bob.pos, [1, 0, 0]);
  const stepped = reduce(sought, { type: "replay.step", direction: 1 });
  assert.equal(stepped.replay?.time, 1.2, "← → step by the Station's frames (0.5 s apart)");
  const playing = reduce(run, { type: "replay.play", playing: true });
  assert.deepEqual(playing.replay && [playing.replay.time, playing.replay.playing], [0, true]);
  assert.deepEqual(sceneOf(reduce(playing, { type: "replay.advance", dt: 1 })).bob.pos, [2, 0, 0]);

  // a run that neither plotted nor moved the Station has nothing to replay
  const still = play(
    [
      { type: "run.started", run: "r2" },
      { type: "run.finished", run: "r2", status: "done" },
    ],
    run,
  );
  assert.equal(reduce(still, { type: "replay.start" }).replay, null);
});

test("a failed run replays up to where it stopped (#289)", () => {
  const moves = (status: "failed" | "cancelled", scope: boolean) =>
    play([
      { type: "run.started", run: "r1" },
      { type: "scene", entities: [{ id: "bob", shape: "sphere", pos: [0, 0, 0] }] },
      ...(scope
        ? [
            { type: "signal", node: "sc", port: "a", t: 0, v: 0 },
            { type: "signal", node: "sc", port: "a", t: 1, v: 1 },
          ]
        : []),
      { type: "scene.patch", t: 0.5, entities: [{ id: "bob", pos: [1, 0, 0] }] },
      { type: "scene.patch", t: 1.25, entities: [{ id: "bob", pos: [2, 0, 0] }] },
      { type: "run.finished", run: "r1", status },
    ] as ServerMsg[]);
  for (const [status, scope] of [
    ["failed", false],
    ["cancelled", false],
    ["failed", true],
  ] as const) {
    const r = reduce(moves(status, scope), { type: "replay.start" }).replay;
    assert.deepEqual(r && [r.from, r.to, r.time], [0, 1.25, 1.25], `${status}${scope ? " with a Scope" : ""}`);
  }
});

test("an opened record with no signals replays its Station, and leaves no Scope of the last run behind (#289)", () => {
  const before = play([
    { type: "run.started", run: "r1" },
    { type: "signal", node: "sc", port: "a", t: 0, v: 1 },
    { type: "signal", node: "sc", port: "a", t: 5, v: 2 },
    { type: "run.finished", run: "r1", status: "done" },
  ]);
  const r = reduce(before, {
    type: "replay.load",
    record: {
      paperboat: 0,
      run: { id: "saved", status: "failed" },
      scene: {
        base: { bob: { id: "bob", shape: "sphere", pos: [0, 0, 0] } },
        frames: [
          { t: 0.5, entities: [{ id: "bob", pos: [1, 0, 0] }] },
          { t: 1.5, entities: [{ id: "bob", pos: [2, 0, 0] }] },
        ],
      },
    },
  });
  assert.equal(r.run?.status, "failed");
  assert.deepEqual(r.replay && [r.replay.from, r.replay.to, r.replay.time], [0, 1.5, 1.5]);
  assert.equal(r.traces.span(), null, "the last run's samples are not this record's");
  assert.deepEqual(sceneOf(reduce(r, { type: "replay.seek", t: 1 })).bob.pos, [1, 0, 0]);
});
