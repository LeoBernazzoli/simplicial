// The flow the window's address asks for (src/openOnStart.ts): when it opens, and the address after.
import assert from "node:assert/strict";
import { test } from "node:test";
import { afterOpen, openNow } from "../src/openOnStart.ts";

const open = { path: "flows/cart.psf" };
const waiting = { booted: false, engine: "", starter: undefined };
const ready = { booted: true, engine: "cart", starter: { nodes: [] } };

test("nothing to open: never", () => {
  assert.equal(openNow({ station: "ws://h:1" }, ready), null);
});

test("on a window's own station: once it has said hello and sent its starter", () => {
  const a = { station: "ws://h:1", open };
  assert.equal(openNow(a, waiting), null);
  assert.equal(openNow(a, { ...ready, starter: undefined }), null);
  assert.equal(openNow(a, { ...ready, booted: false }), null);
  assert.deepEqual(openNow(a, ready), { first: false });
  assert.deepEqual(openNow({ start: { name: "cart" }, open }, ready), { first: false });
});

test("no station of its own, or none at all: at once; with none named, to the flow's own station", () => {
  assert.deepEqual(openNow({ open }, waiting), { first: true });
  assert.deepEqual(openNow({ open, nostation: true }, waiting), { first: false });
});

test("the address after: the flow asked for once; without a station it stays", () => {
  assert.equal(
    afterOpen({ station: "ws://h:1", open, use: true }, "?station=ws://h:1&open=flows/cart.psf"),
    "?station=ws%3A%2F%2Fh%3A1",
  );
  const kept = new URLSearchParams(afterOpen({ open: { hub: "h", path: "f.psf" }, nostation: true }, "?other=1"));
  assert.ok(kept.has("nostation"));
  assert.ok(kept.get("open")?.includes("f.psf"));
  assert.equal(kept.get("other"), "1");
});
