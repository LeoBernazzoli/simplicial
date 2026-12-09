// Styles the kit owns stay in the kit: this app keeps no copy (the UI kit duplication audit).
import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { test } from "node:test";

const ROOT = process.cwd(); // npm test runs here
// the kit's stylesheets, beside its exported ui.css
const kit = (f: string) =>
  fs.readFileSync(
    path.join(
      path.dirname(module.createRequire(path.join(ROOT, "package.json")).resolve("@paperboatlab/ui/ui.css")),
      f,
    ),
    "utf8",
  );
const css = () => fs.readFileSync(path.join(ROOT, "web/src/app.css"), "utf8");

test("the kit hides the run notch during a morph (paperboat-ui#168)", () => {
  assert.match(kit("workspace/workspace.css"), /body:has\(> \.morph\) \.notch \{ visibility: hidden; \}/);
  assert.doesNotMatch(css(), /\.morph\)? \.notch/, "no copy of the kit's rule");
});
