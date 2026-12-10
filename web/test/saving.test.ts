// What Save and Save as… write (src/saving.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Place } from "../src/hubs.ts";
import type { StationFlow } from "../src/protocol.ts";
import { apartFrom, downloadable, saveName, writtenRef } from "../src/saving.ts";

test("Save as… offers the file's name, else the station's, else flow", () => {
  assert.equal(saveName({ path: "flows/cart.psf" }, "pendulum"), "cart.psf");
  assert.equal(saveName(null, "pendulum"), "pendulum.psf");
  assert.equal(saveName(null, ""), "flow.psf");
});

test("a download keeps its linked groups' insides, without their links", () => {
  const psf = {
    paperboat: 1,
    station: { name: "cart" },
    flow: {
      nodes: [],
      edges: [],
      groups: [{ id: "g", kind: "subsystem", nodes: ["a"], source: { path: "g.pss" } }],
    },
  } as unknown as StationFlow;
  const d = downloadable(psf);
  assert.deepEqual(d.flow.groups, [{ id: "g", kind: "subsystem", nodes: ["a"] }]);
  assert.ok(psf.flow.groups?.[0].source); // the flow itself untouched
  assert.equal(downloadable({ ...psf, flow: { nodes: [], edges: [] } }).flow.groups, undefined);
});

test("the header written: the station found there with its path from the file, else by name", () => {
  const place = { where: "workspace", name: "cart", version: "0.2.0", path: "stations/cart.pst" } as Place;
  assert.deepEqual(writtenRef({ name: "cart", path: "old.pst" }, place, "flows/f.psf"), {
    name: "cart",
    version: "0.2.0",
    path: "../stations/cart.pst",
  });
  assert.deepEqual(writtenRef({ name: "cart", version: "0.1.0", path: "old.pst" }, null, "f.psf"), {
    name: "cart",
    version: "0.1.0",
  });
});

test("E8: saved apart from the station's hub or folder, when none was found where it is written", () => {
  const home = { at: { hub: "h1" } };
  assert.deepEqual(apartFrom(home, null, { folder: "/w" }), { hub: "h1" });
  assert.equal(apartFrom(home, null, { hub: "h1" }), undefined);
  assert.equal(apartFrom(home, { where: "path" } as Place, { folder: "/w" }), undefined);
  assert.equal(apartFrom(null, null, { folder: "/w" }), undefined);
});
