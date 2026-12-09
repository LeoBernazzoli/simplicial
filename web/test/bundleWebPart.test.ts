// A toolkit's web part bundled as Paperboat's build image bundles it beside the toolkit's WebAssembly library
// (scripts/bundle_web_part.sh, from scripts/build_wasm_toolkits.sh; paperboat#452), as `toolkit install` does
// (bundle_web): every <block>/web/index.ts(x) under the toolkit, one register(host) calling each, React and the kit left
// as bare imports for the page's import map, the parts' CSS in index.css. No web part: no web-dist.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SCRIPT = path.join(ROOT, "scripts/bundle_web_part.sh");
const ESBUILD = path.join(ROOT, "node_modules/.bin/esbuild");

const write = (f: string, text: string) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};

test("a toolkit's web part: one bundle, register(host) for every block's part, React and the kit external, its CSS", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-web-part-"));
  try {
    const kit = path.join(tmp, "engine/toolkit/demo");
    write(path.join(kit, "toolkit.toml"), 'name = "demo"\n');
    write(
      path.join(kit, "src/demo/view/web/index.tsx"),
      `import { useState } from "react";
import { ImageInstrument } from "@paperboatlab/ui/plot";
import type { ToolkitWebHost } from "@paperboat/host";
import "./view.css";
function View() { const [n] = useState(1); return <ImageInstrument name={"v" + n} src="" idle />; }
export function register(host: ToolkitWebHost) { host.registerInstrument("demo-view", View as never); }
`,
    );
    write(path.join(kit, "src/demo/view/web/view.css"), ".demo-view { color: red; }\n");
    write(
      path.join(kit, "src/demo/gauge/web/index.ts"),
      'export function register(host: { registerInstrument: (k: string, c: unknown) => void }) { host.registerInstrument("demo-gauge", () => null); }\n',
    );
    write(path.join(kit, "node_modules/x/web/index.ts"), "throw new Error('not a part');\n");
    const out = path.join(tmp, "out/web-dist");
    execFileSync(SCRIPT, [kit, out], { env: { ...process.env, ESBUILD }, stdio: "pipe" });
    const js = fs.readFileSync(path.join(out, "index.js"), "utf8");
    assert.match(js, /from"react"/, "React left to the page");
    assert.match(js, /from"react\/jsx-runtime"/);
    assert.match(js, /from"@paperboatlab\/ui\/plot"/, "the kit left to the page");
    assert.doesNotMatch(js, /not a part/, "node_modules is no toolkit's part");
    assert.match(js, /export\{\w+ as register\}/);
    assert.match(fs.readFileSync(path.join(out, "index.css"), "utf8"), /\.demo-view/);
    assert.deepEqual(
      fs.readdirSync(kit).sort(),
      ["node_modules", "src", "toolkit.toml"],
      "nothing left in the toolkit's folder",
    );

    // the parts run: each one's register(host), with stand-ins for what the page shares
    const stub = path.join(tmp, "stub");
    write(path.join(stub, "react.js"), "export const useState = (v) => [v];\n");
    write(path.join(stub, "jsx.js"), "export const jsx = () => null, jsxs = () => null;\n");
    write(path.join(stub, "plot.js"), "export const ImageInstrument = () => null;\n");
    const runnable = path.join(tmp, "run.mjs");
    fs.writeFileSync(
      runnable,
      js
        .replace(/from"react"/g, `from"${path.join(stub, "react.js")}"`)
        .replace(/from"react\/jsx-runtime"/g, `from"${path.join(stub, "jsx.js")}"`)
        .replace(/from"@paperboatlab\/ui\/plot"/g, `from"${path.join(stub, "plot.js")}"`),
    );
    const kinds = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(runnable)}); const k = []; m.register({ registerInstrument: (n) => k.push(n) }); console.log(k.sort().join(","));`,
      ],
      { encoding: "utf8" },
    );
    assert.equal(kinds.trim(), "demo-gauge,demo-view");

    // no web part: no web-dist, and one left from before goes
    const bare = path.join(tmp, "engine/toolkit/bare");
    write(path.join(bare, "toolkit.toml"), 'name = "bare"\n');
    write(path.join(tmp, "bare-out/web-dist/index.js"), "old\n");
    execFileSync(SCRIPT, [bare, path.join(tmp, "bare-out/web-dist")], {
      env: { ...process.env, ESBUILD },
      stdio: "pipe",
    });
    assert.equal(fs.existsSync(path.join(tmp, "bare-out/web-dist")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
