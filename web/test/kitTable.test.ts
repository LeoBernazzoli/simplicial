// Styles the kit owns stay in the kit: this app keeps no copy (paperboat-ui#169, the UI kit duplication audit).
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

test("the subsystem's parameter table is the kit's .table, dense (paperboat-ui#169)", () => {
  assert.match(kit("ui.css"), /\.table\.dense th, \.table\.dense td \{/);
  assert.match(
    fs.readFileSync(path.join(ROOT, "web/src/flow/MaskDialog.tsx"), "utf8"),
    /<table className="mask-table table dense">/,
  );
  assert.doesNotMatch(css(), /\.mask-table (\{|th|td)/, "no table style of simplicial's own; only its fields");
  // the kit's dense cells pad 8px a side; the fields keep the 4px they had, so a label reads in full
  assert.match(css(), /\.mask-table\.table\.dense :is\(th, td\) \{ padding-inline: 4px; \}/);
});
