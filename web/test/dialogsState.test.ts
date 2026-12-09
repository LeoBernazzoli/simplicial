// The window's dialogs (src/state/dialogs.ts): which is open, and what Settings, the search and Toolkits are open on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dialogsReducer, NO_DIALOGS } from "../src/state/dialogs.ts";

test("a dialog opens and shuts; opening an open one, or shutting a shut one, changes nothing", () => {
  const open = dialogsReducer(NO_DIALOGS, { type: "dialogs/open", dialog: "about" });
  assert.equal(open.about, true);
  assert.equal(dialogsReducer(open, { type: "dialogs/open", dialog: "about" }), open);
  const shut = dialogsReducer(open, { type: "dialogs/close", dialog: "about" });
  assert.deepEqual(shut, NO_DIALOGS);
  assert.equal(dialogsReducer(NO_DIALOGS, { type: "dialogs/close", dialog: "about" }), NO_DIALOGS);
});

test("the Console toggles", () => {
  const on = dialogsReducer(NO_DIALOGS, { type: "dialogs/toggle", dialog: "console" });
  assert.equal(on.console, true);
  assert.equal(dialogsReducer(on, { type: "dialogs/toggle", dialog: "console" }).console, false);
});

test("Settings opens on a page and shuts to null", () => {
  const s = dialogsReducer(NO_DIALOGS, { type: "dialogs/settings", page: "shortcuts" });
  assert.equal(s.settings, "shortcuts");
  assert.equal(dialogsReducer(s, { type: "dialogs/settings", page: "shortcuts" }), s);
  assert.equal(dialogsReducer(s, { type: "dialogs/close", dialog: "settings" }).settings, null);
});

test("the search: Ctrl K toggles it; quick add opens it at a point", () => {
  const s = dialogsReducer(NO_DIALOGS, { type: "dialogs/toggleSearch" });
  assert.deepEqual(s.search, {});
  assert.equal(dialogsReducer(s, { type: "dialogs/toggleSearch" }).search, null);
  const at = dialogsReducer(NO_DIALOGS, { type: "dialogs/search", at: { x: 10, y: 20 } });
  assert.deepEqual(at.search, { at: { x: 10, y: 20 } });
  assert.equal(dialogsReducer(at, { type: "dialogs/close", dialog: "search" }).search, null);
});

test("Toolkits opens with the toolkit asked about, or none, and shuts forgetting it", () => {
  const asked = dialogsReducer(NO_DIALOGS, { type: "dialogs/toolkits", asked: "control" });
  assert.deepEqual(asked.toolkits, { asked: "control" });
  assert.deepEqual(dialogsReducer(NO_DIALOGS, { type: "dialogs/toolkits" }).toolkits, {});
  assert.equal(dialogsReducer(asked, { type: "dialogs/close", dialog: "toolkits" }).toolkits, null);
});
