// End to end (#235): a subsystem's parameters (its mask) and Save as .pss. Tick a param inside: the group's card shows
// it as its field, labelled; Save as .pss refuses a param bound to the flow's variable and lists it, Expose makes it
// the group's, and the file is written beside the flow, self-contained. A run fills the group's parameters in, so
// the station never sees the names.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

const FLOW = {
  paperboat: 1, station: { name: "scratchpad" },
  variables: [{ name: "g", type: "number", value: 3 }],
  flow: {
    nodes: [
      { id: "sine", type: "sine", pos: [0, 40] },
      { id: "in1", type: "inport", pos: [200, 40] },
      { id: "gain1", type: "gain", params: { k: 2 }, pos: [300, 40] },
      { id: "gain2", type: "gain", params: { k: { var: "g" } }, pos: [420, 40] },
      { id: "out1", type: "outport", pos: [540, 40] },
      { id: "scope", type: "scope", pos: [760, 40] },
    ],
    edges: [
      { from: ["sine", "y"], to: ["in1", "outer"] }, { from: ["in1", "y"], to: ["gain1", "u"] }, { from: ["gain1", "y"], to: ["gain2", "u"] },
      { from: ["gain2", "y"], to: ["out1", "u"] }, { from: ["out1", "outer"], to: ["scope", "a"] },
    ],
    groups: [{ id: "ctl", kind: "subsystem", label: "Controller", nodes: ["in1", "gain1", "gain2", "out1"], pos: [180, 0] }],
  },
  run: { duration: 0.5 },
};

test("a subsystem's parameters on its card, Save as .pss refusing the flow's variable, then saved self-contained, and a run", { skip: missing, timeout: 180_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-pss-"));
  const folder = path.join(tmp, "flows"), profile = path.join(tmp, "profile");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "ctl.psf"), JSON.stringify(FLOW));
  const env = { ...process.env, PAPERBOAT_HOME: path.join(tmp, "home"), PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: "/bin/false" };
  const [station, web, debug] = [port(), port(), port()];
  const kids: ChildProcess[] = [
    spawn(STATION, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
    spawn(ENGINE, ["web", "start", "--port", String(web), "--host", "127.0.0.1", "--folder", folder], { cwd: folder, env, stdio: "ignore" }),
  ];
  const [bin, pre] = browser()!;
  const flatpak = bin === "flatpak" ? [`--filesystem=${tmp}`] : [];
  kids.push(spawn(bin, [...pre.slice(0, 1), ...flatpak, ...pre.slice(1), "--headless=new", "--disable-gpu", ...(process.env.CI ? ["--no-sandbox"] : []), `--remote-debugging-port=${debug}`,
    `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" }));
  let page: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    page = await connect(debug);
    const { cmd, run, until, click, key, mouse } = page;
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${web}/`); break; } catch { await sleep(250); } }
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:ctl.psf` });
    await until("the flow", `document.querySelector(".pg-flow .sum")?.textContent.startsWith("ctl.psf")`, 40000);
    await key("2", "Digit2", 50, 1);  // Alt 2: the Flow
    const card = `document.querySelector('.react-flow__node[data-id="ctl"]')`;
    await until("the subsystem's card", card);
    await sleep(1500);  // the opened flow settles (projectSession.ts)

    // its parameters: tick gain1's k, label it
    await mouse(`[...${card}.querySelectorAll(".key")].find((k) => k.textContent.trim() === "params")`);
    await until("the mask dialog", `document.querySelector(".mask-dialog")`);
    const tick = (block: string, param: string) => `[...[...document.querySelectorAll(".mask-inside > div")].find((d) => d.querySelector("h4").textContent.includes(${JSON.stringify(block)}))`
      + `.querySelectorAll("label")].find((l) => l.textContent.startsWith(${JSON.stringify(param)})).querySelector("input")`;
    await mouse(tick("gain1", "k"));
    await until("k in the table", `document.querySelector('.mask-table input[aria-label="k label"]')`);
    await run(`(() => { const i = document.querySelector('.mask-table input[aria-label="k label"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Gain"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await until("the card's Gain field", `[...${card}.querySelectorAll(".param-label")].some((l) => l.textContent.trim() === "Gain")`);

    // Save as .pss: gain2's k is the flow's g, so it is refused and listed; Expose, and it saves
    await click(".mask-dialog .key", "Save as .pss");
    await until("the refusal", `document.querySelector(".mask-refused")?.textContent.includes("the flow")`);
    assert.match(await run<string>(`document.querySelector(".mask-refused").textContent`), /gain2 · k\s*g\s*the flow/);
    assert.ok(!fs.existsSync(path.join(folder, "controller.pss")), "written though refused");
    await click(".mask-refused .key", "Expose");
    await until("the refusal gone", `!document.querySelector(".mask-refused")`);
    await click(".mask-dialog .key", "Save as .pss");
    await until("the dialog closed", `!document.querySelector(".mask-dialog")`);
    const saved = JSON.parse(fs.readFileSync(path.join(folder, "controller.pss"), "utf8"));
    assert.equal(saved.kind, "subsystem");
    assert.deepEqual(saved.params.map((p: { name: string; label?: string; value?: number }) => [p.name, p.label, p.value]), [["k", "Gain", 2], ["g", undefined, 3]]);
    assert.deepEqual(saved.flow.nodes.map((n: { id: string; params?: object }) => [n.id, n.params]),
      [["in1", { name: "" }], ["gain1", { k: { var: "k" } }], ["gain2", { k: { var: "g" } }], ["out1", { name: "" }]]);
    assert.equal(saved.flow.edges.length, 3, "the wires from outside are left out");

    // a run: the station gets the group's values, not its names (an unknown k would fail it)
    await key(".", "Period", 190, 2);
    await click(".notch-full .key", "Run");
    await until("the run done", `document.querySelector('.run-state[data-status="done"]')`, 30000);
    assert.deepEqual(page.errors, []);
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    spawnSync("pkill", ["-f", "--", `--user-data-dir=${profile}`]);
    await sleep(500);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
