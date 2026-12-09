// The window's workspace (src/workspace.ts): a hub by id, and what closes with it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Served } from "../src/hubs.ts";
import { closingOf, hubIn } from "../src/workspace.ts";

const folder = { kind: "folder", name: "work", root: "/home/u/work" } as Served["workspace"];
const hub = { kind: "hub", hub: "h1", name: "Notes", root: "/home/u/notes" } as Served["workspace"];

test("a hub by id: as known, else the workspace's as the server names it, else just its id", () => {
  const known = { id: "h1", name: "Known", place: "local" as const, path: "/k" };
  assert.equal(hubIn([known], hub, "h1"), known);
  assert.deepEqual(hubIn([], hub, "h1"), { id: "h1", name: "Notes", place: "local", path: "/home/u/notes" });
  assert.deepEqual(hubIn([], folder, "h2"), { id: "h2", name: "h2", place: "local", path: "" });
});

test("what closes with the workspace", () => {
  assert.equal(closingOf(hub), "the hub");
  assert.equal(closingOf(folder), "the folder");
  assert.equal(closingOf(null), undefined);
});
