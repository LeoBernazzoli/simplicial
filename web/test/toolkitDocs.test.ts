// The toolkits' docs hub (web/scripts/toolkitDocs.ts, malachite#358): a fixture toolkit's generated hub against its
// kept copy (web/test/fixtures/toolkit/hub; PB_UPDATE=1 writes it again, then read the diff), every block with its
// note and a light and dark drawing whose ports are its catalog's, the themes from the kit's stylesheets, and the
// command's folder rules. CI's engine job runs it on every block of the real toolkits, then exports and checks the hub
// with `malachite hub site --check`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  blockSvg,
  blocksOf,
  type Catalog,
  kitThemes,
  themes,
  type Toolkit,
  toolkitHub,
} from "../scripts/toolkitDocs.ts";

const root = path.join(import.meta.dirname, "../..");
const fixture = path.join(import.meta.dirname, "fixtures/toolkit");
const catalog: Catalog = JSON.parse(fs.readFileSync(path.join(fixture, "rig.json"), "utf8"));
const rig: Toolkit = {
  name: "rig",
  catalog,
  prose: (f) => {
    const p = path.join(fixture, "src/rig", f);
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : undefined;
  },
};
const hub = toolkitHub([rig], { title: "Rig toolkits", themes: kitThemes() });
const ports = (svg: string, side: "in" | "out") =>
  svg.match(new RegExp(`class="fp-svg-port fp-${side}"`, "g"))?.length ?? 0;

test("a fixture toolkit's hub is its kept copy, file for file", () => {
  const kept = path.join(fixture, "hub");
  if (process.env.PB_UPDATE) {
    fs.rmSync(kept, { recursive: true, force: true });
    for (const [p, text] of hub) {
      fs.mkdirSync(path.dirname(path.join(kept, p)), { recursive: true });
      fs.writeFileSync(path.join(kept, p), text);
    }
  }
  const files = fs
    .readdirSync(kept, { recursive: true, encoding: "utf8" })
    .filter((f) => fs.statSync(path.join(kept, f)).isFile())
    .map((f) => f.split(path.sep).join("/"))
    .sort();
  assert.deepEqual(files, [...hub.keys()].sort(), "PB_UPDATE=1 writes it again, then read the diff");
  for (const f of files) assert.equal(hub.get(f), fs.readFileSync(path.join(kept, f), "utf8"), f);
});

test("every block of its own has a note and a light and dark drawing with its catalog's ports", () => {
  const own = blocksOf(rig).map((b) => b.type);
  assert.deepEqual(own, ["pump", "tank_level", "valves", "start"], "the inport every catalog lists is group's");
  assert.ok(![...hub.keys()].some((p) => p.includes("inport")));
  for (const b of blocksOf(rig)) {
    const note = hub.get(`rig/blocks/${b.type}.md`)!;
    assert.ok(note.includes(`](${b.type}-light.svg)`), `${b.type}: its note shows its drawing`);
    for (const theme of ["light", "dark"]) {
      const svg = hub.get(`rig/blocks/${b.type}-${theme}.svg`)!;
      assert.equal(ports(svg, "in"), (b.inputs ?? []).length, `${b.type} ${theme}: inputs`);
      assert.equal(ports(svg, "out"), (b.outputs ?? []).length, `${b.type} ${theme}: outputs`);
      assert.match(svg, /^<svg [^>]*><style>\.fp-svg\{/, "the kit's rules inside it, for an <img>");
    }
  }
  assert.notEqual(hub.get("rig/blocks/pump-light.svg"), hub.get("rig/blocks/pump-dark.svg"));
  // a block with no port still draws; the catalog's text can't make markup or break a table
  assert.equal(ports(blockSvg({ type: "comment", label: "Note" }), "in"), 0);
  const tank = hub.get("rig/blocks/tank_level.md")!;
  assert.match(tank, /^# Tank level \| gauge$/m, "a heading as it is: the reader takes the title from it");
  assert.match(tank, /The level of a \\<tank\\>, from its \\\*inflow\\\* and outflow\./);
  assert.ok(!/<svg|<tank>/.test(tank));
});

test("the themes: the kit's fp-svg rules with each theme's colours, every token they use resolved", () => {
  const [light, dark] = kitThemes();
  for (const t of [light, dark]) {
    const own = /^\.fp-svg\{([^}]*)\}/.exec(t.css)![1];
    assert.doesNotMatch(own, /var\(/, `${t.name}: values, not tokens`);
    const defined = new Set(own.split(";").map((d) => d.split(":")[0]));
    for (const used of t.css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(defined.has(used[1]), `${t.name}: ${used[1]}`);
  }
  assert.notEqual(light.css, dark.css);
  const tokens = ":root { --grey: #eee; --ink: var(--grey); }\n.pb-paper-light { --line-ink: var(--ink); }\n";
  assert.throws(() => themes(tokens, ".fp-svg { color: var(--line-ink); }"), /no \.pb-paper-dark/);
  assert.throws(() => themes(`${tokens}.pb-paper-dark { --line-ink: #111; }`, "p {}"), /no \.fp-svg rules/);
  const ok = themes(`${tokens}.pb-paper-dark { --line-ink: #111; }`, ".fp-svg { color: var(--line-ink); }");
  assert.deepEqual(
    ok.map((t) => t.css),
    [
      ".fp-svg{--line-ink:#eee} .fp-svg { color: var(--line-ink); }",
      ".fp-svg{--line-ink:#111} .fp-svg { color: var(--line-ink); }",
    ],
  );
});

test("the command writes the hub to a new folder, replaces its own, and refuses any other", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toolkit-docs-test-"));
  const run = (out: string) =>
    execFileSync(
      process.execPath,
      [
        "--import",
        "./web/scripts/kit.ts",
        "web/scripts/toolkit-docs.ts",
        out,
        "--catalog",
        `rig=${path.join(fixture, "rig.json")}`,
        "--src",
        path.join(fixture, "src"),
        "--title",
        "Rig toolkits",
      ],
      { cwd: root, encoding: "utf8", stdio: "pipe" },
    );
  try {
    const out = path.join(dir, "hub");
    assert.match(run(out), /^1 toolkits, 4 blocks, to /);
    assert.equal(fs.readFileSync(path.join(out, "rig/blocks/pump.md"), "utf8"), hub.get("rig/blocks/pump.md"));
    fs.writeFileSync(path.join(out, "rig/blocks/gone.md"), "# Gone\n");
    run(out);
    assert.ok(!fs.existsSync(path.join(out, "rig/blocks/gone.md")), "its own folder replaced");
    const other = path.join(dir, "other");
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "mine.md"), "# Mine\n");
    assert.throws(() => run(other), /not empty, and not a toolkits hub this wrote/);
    assert.ok(fs.existsSync(path.join(other, "mine.md")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
