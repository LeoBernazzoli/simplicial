// The window's layout (src/state/layout.ts): its view mode, Navigator's page, and the panels each mode hides.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawersOf, FIRST_LAYOUT, HIDDEN, isHidden, isLayout, layoutReducer } from "../src/state/layout.ts";

test("the mode and the page change; the same again changes nothing", () => {
  const s = layoutReducer(FIRST_LAYOUT, { type: "layout/mode", mode: "lookout" });
  assert.equal(s.mode, "lookout");
  assert.equal(layoutReducer(s, { type: "layout/mode", mode: "lookout" }), s);
  const p = layoutReducer(s, { type: "layout/page", page: "board" });
  assert.deepEqual(p, { ...s, page: "board" });
  assert.equal(layoutReducer(p, { type: "layout/page", page: "board" }), p);
});

test("going to a page is Navigator on it; the Station page only with a station", () => {
  const commander = { ...FIRST_LAYOUT, mode: "commander" as const };
  assert.deepEqual(layoutReducer(commander, { type: "layout/go", page: "board", station: true }), {
    ...FIRST_LAYOUT,
    page: "board",
  });
  assert.equal(layoutReducer(commander, { type: "layout/go", page: "station", station: false }), commander);
  assert.equal(layoutReducer(FIRST_LAYOUT, { type: "layout/go", page: "flow", station: true }), FIRST_LAYOUT);
});

test("the panel fit's answer sets the current mode's hidden panels, in screen order, and no other mode's", () => {
  const s = { ...FIRST_LAYOUT, mode: "lookout" as const };
  const next = layoutReducer(s, { type: "layout/panels", hidden: { r: true, st: true, fl: false } });
  assert.deepEqual(next.hidden, { ...HIDDEN, lookout: ["st", "r"] });
});

test("focus mode's drawers: each mode's named panels as it says, the others kept", () => {
  const s = { ...FIRST_LAYOUT, hidden: { navigator: ["r" as const], commander: [], lookout: ["fl" as const] } };
  const next = layoutReducer(s, {
    type: "layout/drawers",
    hidden: { "navigator.r": false, "commander.bd": true, "commander.r": true, "lookout.fl": true },
  });
  // Lookout's Flow is named and stays hidden; its Station and Variables are not named and stay as they were
  assert.deepEqual(next.hidden, { navigator: [], commander: ["bd", "r"], lookout: ["fl"] });
});

test("the drawers focus mode sees: every mode's, the Station's only with a station", () => {
  assert.deepEqual(drawersOf(HIDDEN, false), {
    "navigator.r": false,
    "commander.bd": false,
    "commander.r": false,
    "lookout.fl": true,
    "lookout.r": true,
  });
  assert.equal(drawersOf(HIDDEN, true)["lookout.st"], false);
});

test("a kept layout is read only when it names every mode's panels", () => {
  assert.ok(isHidden(HIDDEN));
  assert.ok(!isHidden({ navigator: [], commander: [] }));
  assert.ok(!isHidden(null));
});

test("its actions are told from the page's other parts' by their prefix", () => {
  assert.ok(isLayout({ type: "layout/mode" }));
  assert.ok(!isLayout({ type: "dialogs/open" }) && !isLayout({ type: "workflow/show" }));
});
