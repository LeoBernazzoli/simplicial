// End to end (#400): the web part of a toolkit installed beside a release loads before the Board draws. The page server
// runs as a release's (no engine sources: toolkits live in PAPERBOAT_HOME/toolkits), and a stand-in toolkit is
// installed there as `toolkit install` leaves one: its bundle in web-dist/, React and the kit kept external. Its
// `display` face draws the flow's Display with the page's own React (a hook) and the kit's frame (through the import
// map), its CSS applies, and a second toolkit whose bundle fails is named in the console while the page goes on.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

// what bundle_web (engine/toolkit/src/installer.cpp) makes of a toolkit's web/index.tsx: ESM, minified, its imports of
// React and the kit left bare
const STANDIN = `import { useState } from "react";
import { jsx } from "react/jsx-runtime";
import { Instrument } from "@paperboatlab/ui/plot";
function Face({ name, idle }) {
  const [n] = useState(7);
  return jsx(Instrument, { name, idle, children: jsx("div", { className: "standin-face", children: "stand-in " + n }) });
}
export function register(host) { host.registerInstrument("display", Face, { size: "compact", order: 0 }); }
`;

test("an installed toolkit's web part registers its face before the Board draws, on the page's React and kit", { skip: missing, timeout: 180_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-webparts-"));
  const folder = path.join(tmp, "flows"), home = path.join(tmp, "home"), release = path.join(tmp, "release"), profile = path.join(tmp, "profile");
  // a release's folder: no engine sources, the SDK's CMake package, the page built
  fs.mkdirSync(path.join(release, "engine/toolkit"), { recursive: true });
  fs.mkdirSync(path.join(release, "lib/cmake/Paperboat"), { recursive: true });
  fs.mkdirSync(path.join(release, "web"));
  fs.copyFileSync(path.join(ROOT, "commands.toml"), path.join(release, "commands.toml"));
  fs.writeFileSync(path.join(release, "lib/cmake/Paperboat/PaperboatConfig.cmake"), "");
  fs.symlinkSync(path.join(ROOT, "web/dist"), path.join(release, "web/dist"));
  // the toolkits installed there
  const part = (name: string, js: string, css?: string) => {
    const dist = path.join(home, "toolkits", name, "web-dist");
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(home, "toolkits", name, "toolkit.toml"), `name = "${name}"\n`);
    fs.writeFileSync(path.join(dist, "index.js"), js);
    if (css) fs.writeFileSync(path.join(dist, "index.css"), css);
  };
  part("standin", STANDIN, ".standin-face { outline: 3px solid rgb(1, 2, 3); }\n");
  part("broken", 'import { Nothing } from "@paperboatlab/ui/no-such-face";\nexport function register() {}\n');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "flow.psf"), JSON.stringify({ paperboat: 1, station: { name: "scratchpad" },
    flow: { nodes: [{ id: "k", type: "constant", pos: [0, 0] }, { id: "readout", type: "display", pos: [300, 0] }], edges: [{ from: ["k", "y"], to: ["readout", "in"] }] } }));
  const env = { ...process.env, PAPERBOAT_HOME: home, PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: "/bin/false" };
  const [station, web, debug] = [port(), port(), port()];
  const kids: ChildProcess[] = [
    spawn(STATION, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
    spawn(ENGINE, ["web", "start", "--port", String(web), "--host", "127.0.0.1", "--folder", folder], { cwd: folder, env: { ...env, PAPERBOAT_ROOT: release }, stdio: "ignore" }),
  ];
  const [bin, pre] = browser()!;
  const flatpak = bin === "flatpak" ? [`--filesystem=${tmp}`] : [];
  kids.push(spawn(bin, [...pre.slice(0, 1), ...flatpak, ...pre.slice(1), "--headless=new", "--disable-gpu", ...(process.env.CI ? ["--no-sandbox"] : []), `--remote-debugging-port=${debug}`,
    `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" }));
  let page: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${web}/`); break; } catch { await sleep(250); } }
    const listed = await (await fetch(`http://127.0.0.1:${web}/__paperboat/toolkits`)).json() as { name: string }[];
    assert.deepEqual(listed.map((t) => t.name).sort(), ["broken", "standin"], "the server lists the toolkits installed in PAPERBOAT_HOME");
    page = await connect(debug);
    const { cmd, run, until, key } = page;
    // what the page tells the console, kept for the test; and the Board's first draw of the Display, whatever drew it
    await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `window.warned = []; { const w = console.warn; console.warn = (...a) => { window.warned.push(a.join(" ")); w(...a); }; }` });
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:flow.psf` });
    await until("the flow", `document.querySelector(".pg-flow .sum")?.textContent.startsWith("flow.psf")`, 40000);
    await key("3", "Digit3", 51, 1);  // Alt 3: the Board
    await until("the stand-in's face on the Board", `document.querySelector(".pg-board .standin-face")`, 20000);
    assert.equal(await run<string>(`document.querySelector(".pg-board .standin-face").textContent`), "stand-in 7", "its hook ran on the page's React");
    assert.ok(await run<boolean>(`!!document.querySelector(".pg-board .standin-face").closest("figure.instrument")`), "in the kit's frame");
    assert.equal(await run<string>(`getComputedStyle(document.querySelector(".pg-board .standin-face")).outlineColor`), "rgb(1, 2, 3)", "its CSS is linked");
    assert.deepEqual(await run<string[]>(`[...document.querySelectorAll("link[data-web-part]")].map((l) => l.dataset.webPart)`), ["standin"]);
    assert.ok((await run<string[]>(`window.warned`)).some((w) => w.includes('"broken"')), "the toolkit that failed is named");
    assert.deepEqual(page.errors, []);
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    await sleep(300);
    fs.rmSync(path.join("/tmp/paperboat-runtime", `station-${station}.json`), { force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.error(`left ${tmp}: ${e}`); }
  }
});
