// The window's geometry (src/windowLayout.ts): the row the panel fit folds, and the sketches of the view modes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rowOf, sketch } from "../src/windowLayout.ts";

test("Navigator's row: the Variables beside the pages, the rail at the left", () => {
  assert.deepEqual(rowOf("navigator", true), { panels: { r: 312 }, main: 360, fixed: 30, rail: 52 });
});

test("Lookout's row: its drawers and their gaps; without a station, no Station drawer and one gap fewer", () => {
  assert.deepEqual(rowOf("lookout", true), { panels: { st: 380, fl: 480, r: 312 }, main: 360, fixed: 58, rail: 14 });
  assert.deepEqual(rowOf("lookout", false), { panels: { fl: 480, r: 312 }, main: 360, fixed: 44, rail: 14 });
});

test("Commander's row: the Board is under the pages, so only the Variables are beside them", () => {
  assert.deepEqual(rowOf("commander", false), { panels: { r: 312 }, main: 360, fixed: 30, rail: 14 });
});

test("without a station the sketch drops its area and the pages beside it take the room", () => {
  assert.equal(sketch("commander", true).st?.length, 4);
  const commander = sketch("commander", false);
  assert.equal(commander.st, undefined);
  assert.deepEqual(commander.fl, [4, 4, 42, 22]);
  assert.deepEqual(sketch("lookout", false).bd, [4, 4, 35, 36]);
  assert.deepEqual(sketch("navigator", false), sketch("navigator", true));
});
