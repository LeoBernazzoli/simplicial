// The kit's faces (paperboat-ui#140) reach the page: the interface in Schibsted Grotesk, code in IBM Plex Mono, both
// bundled from the kit's src/fonts; this app's own styles only ever take the kit's tokens, never a face by name.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import module from "node:module";

const ROOT = process.cwd(); // npm test runs here (Articula runs a bundled copy from elsewhere)
const SOURCES = ["web/src"];

test("the page takes the kit's faces: Schibsted Grotesk and IBM Plex Mono, never Geist", () => {
  const tokens = fs.readFileSync(
    module.createRequire(path.join(ROOT, "package.json")).resolve("@paperboatlab/ui/tokens.css"),
    "utf8",
  );
  assert.match(tokens, /--font-sans: "Schibsted Grotesk"/);
  assert.match(tokens, /--font-mono: "IBM Plex Mono"/);
  assert.match(tokens, /url\("\.\/fonts\/schibsted-grotesk\.woff2"\)/, "bundled from the kit, not fetched");
});

// paperboat-ui#150: every UI string is the body face; Funnel Display, the icons' face, is the kit's --font-brand and
// only for a note's headings (Malachite) and the logo, so a title or panel head never takes it
test("titles and panel heads take the body face; only a note's headings take the brand face", () => {
  const tokens = fs.readFileSync(
    module.createRequire(path.join(ROOT, "package.json")).resolve("@paperboatlab/ui/tokens.css"),
    "utf8",
  );
  assert.match(tokens, /--font-display: var\(--font-sans\);/);
  assert.match(tokens, /--font-brand: "Funnel Display"/);
  const files = SOURCES.flatMap((d) =>
    fs.readdirSync(path.join(ROOT, d), { recursive: true }).map((f) => path.join(ROOT, d, String(f))),
  ).filter((f) => /\.(css|tsx?)$/.test(f) && !f.includes("node_modules"));
  const lines = files.flatMap((f) => fs.readFileSync(f, "utf8").split("\n"));
  assert.deepEqual(
    lines.filter((l) => /Funnel/.test(l)),
    [],
  );
  assert.deepEqual(
    lines.filter((l) => l.includes("--font-brand")).map((l) => l.split("{")[0].trim()),
    [],
  );
});

test("no style of this app names a face: font families come from the kit's tokens", () => {
  const files = SOURCES.flatMap((d) =>
    fs.readdirSync(path.join(ROOT, d), { recursive: true }).map((f) => path.join(ROOT, d, String(f))),
  ).filter((f) => /\.(css|tsx?)$/.test(f) && !f.includes("node_modules"));
  assert.ok(files.length > 0);
  const named = files
    .flatMap((f) =>
      fs
        .readFileSync(f, "utf8")
        .split("\n")
        .map((l, i) => [`${path.relative(ROOT, f)}:${i + 1}`, l] as const),
    )
    .filter(([, l]) => /Geist|font-family:\s*["'][A-Za-z]|fontFamily:\s*["'`][A-Z]/.test(l))
    .map(([at]) => at);
  assert.deepEqual(named, []);
});
