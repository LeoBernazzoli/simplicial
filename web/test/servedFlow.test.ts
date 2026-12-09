// The flow file the station was started with, opened once per page (src/servedFlow.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { firstTime, SERVED, servedKey } from "../src/servedFlow.ts";
import type { StationFlow } from "../src/protocol.ts";

const psf = { paperboat: 1, station: { name: "pendulum" } } as unknown as StationFlow;
const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("the same file sent again has the same key; another name or file another", () => {
  assert.equal(servedKey({ name: "a", psf }), servedKey({ name: "a", psf: { ...psf } }));
  assert.notEqual(servedKey({ name: "a", psf }), servedKey({ name: "b", psf }));
  assert.notEqual(servedKey({ psf }), servedKey({ psf: { ...psf, flow: { nodes: [], edges: [] } } as StationFlow }));
});

test("a file opens once per page: not again after a reconnect, nor after a reload of the tab", () => {
  const s = store();
  const last = { current: null as string | null };
  assert.equal(
    firstTime("k", last, () => s),
    true,
  );
  assert.equal(s.m.get(SERVED), "k");
  assert.equal(
    firstTime("k", last, () => s),
    false,
  ); // sent again after a hello
  assert.equal(
    firstTime("k", { current: null }, () => s),
    false,
  ); // the page reloaded in this tab
  assert.equal(
    firstTime("other", last, () => s),
    true,
  ); // another file
});

test("without storage, once per load of the page", () => {
  const none = () => {
    throw new Error("blocked");
  };
  const last = { current: null as string | null };
  assert.equal(firstTime("k", last, none), true);
  assert.equal(firstTime("k", last, none), false);
  assert.equal(firstTime("k", { current: null }, none), true);
});
