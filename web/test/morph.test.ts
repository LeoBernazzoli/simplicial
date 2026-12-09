// Morph mode in Simplicial (QA of Morph mode, 2026-12-08): the page loading itself on its station keeps Back through a
// morph (B1), and Open in Malachite and Switch app go through the kit's openInApp, never a window of the CLI's (B3).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ROOT = process.cwd(); // npm test runs here
const app = () => fs.readFileSync(path.join(ROOT, "web/src/App.tsx"), "utf8");
const hubs = () => fs.readFileSync(path.join(ROOT, "web/src/hubs.ts"), "utf8");
const switching = () => fs.readFileSync(path.join(ROOT, "web/src/stationSwitch.ts"), "utf8");

test("the page reloads on its station with the kit's reloadAt: Back through the morph that brought it still works (B1)", () => {
  // `location.search = …` made a new history entry with an empty history.state: the kit's way back was gone
  assert.doesNotMatch(app(), /location\.search\s*=[^=]/);
  assert.doesNotMatch(switching(), /location\.search\s*=[^=]/);
  assert.match(switching(), /reloadAt\(`\$\{location\.pathname\}\?\$\{search\}/);
});

test("Open in Malachite and Switch app open through openInApp: a morph or a window as the setting says (B3, B4)", () => {
  assert.doesNotMatch(app(), /openElsewhere\(/);
  assert.match(app(), /onOpenInMalachite=\{\s*ws\.hub\s*\?\s*\(\)\s*=>\s*void openPage\(\s*\{ app: "malachite"/);
  assert.match(hubs(), /export const openInMalachite = async \(hub: string\): Promise<\{ url: string \}>/);
});
