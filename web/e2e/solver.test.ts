// End to end: a run on the solver station (engine/tests/solver-station: a spring that is a Model, on a Scope, on RK45).
// The solver reaches the trace: a loose relative tolerance and a tight one draw different traces, the same one twice
// the same trace. A run goes as fast as it can, then replays on the timeline: scrubbing moves the Scope; paced at 2×,
// a run takes half its sim time. SIMPLICIAL_E2E_SHOTS=<folder> keeps a screenshot of each step.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, BUILD, connect, ENGINE, missing, port, ROOT, sleep } from "./harness.ts";

const SOLVER = path.join(BUILD, "tests/paperboat_solver_station");
const skip = missing || (!fs.existsSync(SOLVER) && "no solver station (PAPERBOAT_BUILD_TESTS)");

/** The solver station, the page's server and a browser on the station's starter, its Board shown. */
async function onStation(name: string, body: (page: Awaited<ReturnType<typeof connect>>, shot: (name: string) => Promise<void>) => Promise<void>, before = "") {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), `simplicial-e2e-${name}-`));
  const folder = path.join(tmp, "flows"), profile = path.join(tmp, "profile");
  fs.mkdirSync(folder);
  const env = { ...process.env, PAPERBOAT_HOME: path.join(tmp, "home"), PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: "/bin/false" };
  const [station, web, debug] = [port(), port(), port()];
  const kids: ChildProcess[] = [
    spawn(SOLVER, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
    spawn(ENGINE, ["web", "start", "--port", String(web), "--host", "127.0.0.1", "--folder", folder], { cwd: folder, env, stdio: "ignore" }),
  ];
  const [bin, pre] = browser()!;
  const flatpak = bin === "flatpak" ? [`--filesystem=${tmp}`] : [];
  kids.push(spawn(bin, [...pre.slice(0, 1), ...flatpak, ...pre.slice(1), "--headless=new", "--disable-gpu", ...(process.env.CI ? ["--no-sandbox"] : []), `--remote-debugging-port=${debug}`,
    `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" }));
  let page: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    page = await connect(debug);
    const { cmd, until, key } = page;
    const shots = process.env.SIMPLICIAL_E2E_SHOTS;
    const shot = async (what: string) => {
      if (!shots) return;
      const { result } = await cmd("Page.captureScreenshot", { format: "png" }) as { result?: { data?: string } };
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${what}.png`), Buffer.from(result?.data ?? "", "base64"));
    };
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${web}/`); break; } catch { await sleep(250); } }
    if (before) await cmd("Page.addScriptToEvaluateOnNewDocument", { source: before });
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}` });
    await until("the station's starter", `document.querySelector('.dock .key:not([disabled])')?.textContent.includes("Run")`, 40000);
    await key("3", "Digit3", 51, 1);  // Alt 3: the Board
    await until("the Scope", `document.querySelector(".pg-board .scope")`);
    await body(page, shot);
    assert.deepEqual(page.errors, []);
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    await sleep(300);
    fs.rmSync(path.join("/tmp/paperboat-runtime", `station-${station}.json`), { force: true });  // a station stopped leaves its own (simplicial#97)
    // a loaded machine's Chromium may still be writing its profile: retry, and never fail a passed test on it (as bar.test.ts)
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.error(`left ${tmp}: ${e}`); }
  }
}

type Page = Awaited<ReturnType<typeof connect>>;
const SCOPE = `document.querySelector(".pg-board .scope canvas").toDataURL()`;
/** The Scope's picture once it stops changing (it redraws on the next frames). */
async function settled(page: Page) {
  let last = "", same = 0;
  for (let i = 0; i < 100 && same < 4; i++) {
    await sleep(100);
    const now = await page.run<string>(SCOPE);
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return last;
}
/** Runs, and gives how long the run took on the wall clock, s: from Run to done. */
async function timedRun(page: Page, ms = 60000) {
  await page.click(".dock .key", "Run");
  const start = Date.now();
  await page.until("the run started", `!document.querySelector(".dock .run-status.status-done")`, 5000).catch(() => {});
  await page.until("the run done", `document.querySelector(".dock .run-status.status-done")`, ms);
  return (Date.now() - start) / 1000;
}
/** The dock's speed or the replay bar's: a select set as a person picks an option. */
const pick = (page: Page, label: string, value: string) => page.run(`(() => {
  const s = document.querySelector('select[aria-label="${label}"]');
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ${JSON.stringify(value)});
  s.dispatchEvent(new Event("change", { bubbles: true }));
})()`);

test("changing rtol changes the plotted trace", { skip, timeout: 180_000 }, () => onStation("solver", async (page, shot) => {
  const { cmd, run, until, click, key } = page;
  const rtol = `document.querySelector('input[aria-label="Relative tolerance"]')`;
  /** Sets the relative tolerance in Run settings, runs, and gives the Scope's picture once it has drawn the run. */
  const runAt = async (value: string) => {
    await click(".menubar .menu-title", "Run");
    await click(".menu .menu-item", "Run settings");
    await until("Run settings", rtol);
    assert.equal(await run<string>(`document.querySelector('select[aria-label="Solver"]').value`), "rk45");
    await run(`${rtol}.select()`);
    await cmd("Input.insertText", { text: value });
    await key("Tab", "Tab", 9);
    await key("Escape", "Escape", 27);
    await until("Run settings closed", `!${rtol}`);
    await timedRun(page);
    const picture = await settled(page);
    await shot(`rtol-${value}`);
    return picture;
  };
  const loose = await runAt("0.01");
  const tight = await runAt("1e-9");
  assert.notEqual(loose, tight, "a tight tolerance draws another trace than a loose one");
  assert.equal(await runAt("0.01"), loose, "the same tolerance draws the same trace");
}));

test("a run goes as fast as it can, then replays and scrubs; paced at 2× it takes half its sim time", { skip, timeout: 180_000 }, () => onStation("replay", async (page, shot) => {
  const { run, until, cmd } = page;
  // as fast as it can, the default: 20 s of sim time in a fraction of it
  assert.equal(await run<string>(`document.querySelector('.dock select[aria-label="Speed"]').value`), "0");
  const fast = await timedRun(page);
  assert.ok(fast < 5, `20 s of sim time ran in ${fast} s`);
  const end = await settled(page);
  await until("the replay bar", `document.querySelector('.replay-bar [role=slider]')`);
  const now = () => run<number>(`Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow"))`);
  assert.equal(await now(), 20, "it stands at the run's end");

  // scrub: a quarter of the way along the line is 5 s, and the Scope draws the run up to there
  const at = await run<[number, number]>(`(() => { const b = document.querySelector('.replay-bar [role=slider]').getBoundingClientRect(); return [b.x + b.width / 4, b.y + b.height / 2]; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
  await until("the playhead at 5 s", `Math.abs(Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow")) - 5) < 0.3`);
  const scrubbed = await settled(page);
  assert.notEqual(scrubbed, end, "the Scope follows the playhead");
  await shot("replay-scrubbed");

  // the Station follows the playhead too, even after a run at max: x = cos 5 at 5 s, cos 15 at 15 s
  await page.key("1", "Digit1", 49, 1);  // Alt 1: the Station
  await until("the Station's view", `document.querySelector(".pg-station canvas")`);
  const station = async () => {
    await sleep(600);  // a frame or two of the 3D view
    const box = await run<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector(".pg-station canvas").getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
    const { result } = await cmd("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } }) as { result?: { data?: string } };
    return result?.data ?? "";
  };
  const at5 = await station();
  await shot("replay-station-5s");
  const seek = async (fraction: number) => {
    const p = await run<[number, number]>(`(() => { const b = document.querySelector('.replay-bar [role=slider]').getBoundingClientRect(); return [b.x + b.width * ${fraction}, b.y + b.height / 2]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await cmd("Input.dispatchMouseEvent", { type, x: p[0], y: p[1], button: "left", clickCount: 1 });
  };
  await seek(0.75);
  await until("the playhead at 15 s", `Math.abs(Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow")) - 15) < 0.3`);
  const at15 = await station();
  await shot("replay-station-15s");
  assert.notEqual(at15, at5, "the Station follows the playhead");
  await seek(0.25);  // back to 5 s for what follows (the 3D view isn't pixel-for-pixel the same twice)
  await until("the playhead back at 5 s", `Math.abs(Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow")) - 5) < 0.3`);
  await page.key("3", "Digit3", 51, 1);  // back to the Board
  await until("the Scope", `document.querySelector(".pg-board .scope")`);

  // loop on, then play at 10×: the playhead moves on, and goes round past the end (loop first: at
  // 10× a slow machine reaches the end, and stops there, before a click after Play lands)
  await pick(page, "Replay speed", "10");
  await page.mouse(`document.querySelector('.replay-bar .key[aria-pressed]')`);  // loop
  await until("loop on", `document.querySelector('.replay-bar .key[aria-pressed="true"]')`);
  await page.click(".replay-bar .key", "");  // the first key: Play
  await until("the playhead moving", `Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow")) > 8`, 5000);
  await until("round the loop", `Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow")) < 5`, 8000);
  await shot("replay-playing");
  await page.click(".replay-bar .key", "");  // pause
  await page.click(".replay-bar .key", "Done");
  await until("back to the run's end", `Number(document.querySelector('.replay-bar [role=slider]').getAttribute("aria-valuenow")) === 20`);
  assert.equal(await settled(page), end);

  // realtime ×2: a 4 s run takes about 2 s
  await run(`document.querySelector('.dock input[aria-label^="Run length"]').select()`);
  await cmd("Input.insertText", { text: "4" });
  await page.key("Enter", "Enter", 13);
  await pick(page, "Speed", "2");
  const paced = await timedRun(page);
  assert.ok(paced > 1.6 && paced < 3.2, `4 s of sim time at 2× ran in ${paced} s`);
  await shot("paced-2x");
}));

// No WebGL (#102: no GPU, a VM, remote desktop): canvases get no WebGL context, as Chromium's when it can't start one.
const NO_WEBGL = `{ const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : get.call(this, kind, ...rest); }; }`;

test("without WebGL only the 3D view says so: the Board's Scope draws a run", { skip, timeout: 180_000 }, () => onStation("no-webgl", async (page, shot) => {
  const { run, until } = page;
  await timedRun(page);
  await until("the Scope's trace", `document.querySelector(".pg-board .scope canvas")`);
  await settled(page);
  await page.key("1", "Digit1", 49, 1);  // Alt 1: the Station
  await until("the 3D view's message", `document.querySelector(".pg-station [role=status]")?.textContent.includes("3D view unavailable: WebGL could not start")`);
  assert.equal(await run<boolean>(`!!document.querySelector(".pg-station canvas")`), false);
  await sleep(800);  // the page slides in
  await shot("no-webgl-station");
}, NO_WEBGL));
