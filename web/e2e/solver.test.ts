// End to end: a run on the solver station (engine/tests/solver-station: a spring that is a Model, on a Scope, on RK45).
// The solver reaches the trace: a loose relative tolerance and a tight one draw different traces, the same one twice
// the same trace. A run goes as fast as it can, then replays on the timeline: scrubbing moves the Scope; paced at 2×,
// a run takes half its sim time. On the scratchpad: Run settings disables what changes nothing (no block there follows the
// solver), a Sine into a Scope follows the solver's steps (#126), and with a continuous Integrator installed, max step and
// sub-steps change the trace. The Scope's time axis follows the run, a window of it slides along a paced run and a replay's
// playhead, and a finished run fits whole (#206).
// SIMPLICIAL_E2E_SHOTS=<folder> keeps a screenshot of each step.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, BUILD, choose, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

const SOLVER = path.join(BUILD, "tests/paperboat_solver_station");
const skip = missing || (!fs.existsSync(SOLVER) && "no solver station (PAPERBOAT_BUILD_TESTS)");

// The scratchpad with a toolkit installed whose Integrator is in continuous form, as the control toolkit's (tests/plugins/continuous.cpp).
const TOOLKITS = path.join(BUILD, "tests/e2e-toolkits");
const skipScratch = missing || (!fs.existsSync(TOOLKITS) && "no e2e toolkit (PAPERBOAT_BUILD_TESTS, shared libraries)");

/** A station (the solver station, or the scratchpad on `flow`), the page's server and a browser on it, its Board shown. */
async function onStation(
  name: string,
  body: (page: Awaited<ReturnType<typeof connect>>, shot: (name: string) => Promise<void>) => Promise<void>,
  on: { bin?: string; flow?: object; env?: Record<string, string>; before?: string; noScope?: boolean } = {},
) {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), `simplicial-e2e-${name}-`));
  const folder = path.join(tmp, "flows"),
    profile = path.join(tmp, "profile");
  fs.mkdirSync(folder);
  if (on.flow)
    fs.writeFileSync(
      path.join(folder, "flow.psf"),
      JSON.stringify({ paperboat: 1, station: { name: "scratchpad" }, ...on.flow }),
    );
  const env = {
    ...process.env,
    PAPERBOAT_HOME: path.join(tmp, "home"),
    PAPERBOAT_ROOT: ROOT,
    PAPERBOAT_BIN: "/bin/false",
    ...on.env,
  };
  const [station, web, debug] = [port(), port(), port()];
  const kids: ChildProcess[] = [
    spawn(on.bin ?? SOLVER, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
    spawn(ENGINE, ["web", "start", "--port", String(web), "--host", "127.0.0.1", "--folder", folder], {
      cwd: folder,
      env,
      stdio: "ignore",
    }),
  ];
  const [bin, pre] = browser()!;
  const flatpak = bin === "flatpak" ? [`--filesystem=${tmp}`] : [];
  kids.push(
    spawn(
      bin,
      [
        ...pre.slice(0, 1),
        ...flatpak,
        ...pre.slice(1),
        "--headless=new",
        "--disable-gpu",
        ...(process.env.CI ? ["--no-sandbox"] : []),
        `--remote-debugging-port=${debug}`,
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "about:blank",
      ],
      { stdio: "ignore" },
    ),
  );
  let page: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    page = await connect(debug);
    const { cmd, until, key } = page;
    const shots = process.env.SIMPLICIAL_E2E_SHOTS;
    const shot = async (what: string) => {
      if (!shots) return;
      const { result } = (await cmd("Page.captureScreenshot", { format: "png" })) as { result?: { data?: string } };
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${what}.png`), Buffer.from(result?.data ?? "", "base64"));
    };
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    if (on.before) await cmd("Page.addScriptToEvaluateOnNewDocument", { source: on.before });
    await cmd("Page.navigate", {
      url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}${on.flow ? "&open=:flow.psf" : ""}`,
    });
    // the station's starter (a flow of the test's own is waited for next: it may leave Run disabled)
    if (!on.flow)
      await until(
        "the station's starter",
        `document.querySelector('.notch-content .key:not([disabled])')?.textContent.includes("Run")`,
        40000,
      );
    if (on.flow)
      await until("the flow", `document.querySelector(".pg-flow .sum")?.textContent.startsWith("flow.psf")`, 40000);
    if (!on.noScope) {
      // a flow with no Scope (#289) has none on the Board to wait for
      await key("3", "Digit3", 51, 1); // Alt 3: the Board
      await until("the Scope", `document.querySelector(".pg-board .scope")`);
    }
    await body(page, shot);
    assert.deepEqual(page.errors, []);
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    await sleep(300);
    fs.rmSync(path.join("/tmp/paperboat-runtime", `station-${station}.json`), { force: true }); // a station stopped leaves its own (simplicial#97)
    // a loaded machine's Chromium may still be writing its profile: retry, and never fail a passed test on it (as bar.test.ts)
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      console.error(`left ${tmp}: ${e}`);
    }
  }
}

type Page = Awaited<ReturnType<typeof connect>>;
const SCOPE = `document.querySelector(".pg-board .scope canvas").toDataURL()`;
/** The Scope's picture once it stops changing (it redraws on the next frames). */
async function settled(page: Page) {
  let last = "",
    same = 0;
  for (let i = 0; i < 100 && same < 4; i++) {
    await sleep(100);
    const now = await page.run<string>(SCOPE);
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return last;
}
/** The run notch open with its focus in, which holds it open (Ctrl ., or focus moved into it when it is open already). */
async function openNotch(page: Page) {
  const held = `document.querySelector(".notch[data-open]") && document.activeElement?.closest(".notch-content")`;
  for (let i = 0; i < 3 && !(await page.run<boolean>(`!!(${held})`)); i++) {
    if (await page.run<boolean>(`!!document.querySelector(".notch[data-open]")`))
      await page.run(`document.querySelector(".notch-content button:not(:disabled)")?.focus()`);
    else await page.key(".", "Period", 190, 2);
    await page.until("the run notch open", held, 3000).catch(() => {});
  }
  await page.until("the run notch open, its focus in", held);
  // and still: it rises, then widens, and its content slides in; a click aimed before then lands where a key was. A
  // page that slides (Alt 1, Alt 3) moves it too, after: the slide's end tells the notch to measure its room again
  // (pb:avoid, RunNotch), and its content glides there. Still while the page slides is not still: a click in the
  // few ms between the slide's end and the glide's start lands where a key was (the Replay speed's well, the
  // fidelity chip there now)
  const moving = `document.getAnimations().some((a) => a.playState === "running" && a.effect?.target?.closest?.(".notch, .pcol"))`;
  await page.until("the pages and the run notch still", `!(${moving})`, 5000);
  await page.run(`new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 50))`); // pb:avoid's glide begun
  await page.until("the run notch still", `!(${moving})`, 5000);
}
/** Runs, and gives how long the run took on the wall clock, s: from Run to done. */
async function timedRun(page: Page, ms = 60000) {
  await openNotch(page);
  await page.click(".notch-full .key", "Run");
  const start = Date.now();
  await page
    .until("the run started", `!document.querySelector('.run-state[data-status="done"]')`, 5000)
    .catch(() => {});
  await page.until("the run done", `document.querySelector('.run-state[data-status="done"]')`, ms);
  return (Date.now() - start) / 1000;
}

test("changing rtol changes the plotted trace", { skip, timeout: 180_000 }, () =>
  onStation("solver", async (page, shot) => {
    const { cmd, run, until, click, key } = page;
    const rtol = `document.querySelector('input[aria-label="Relative tolerance"]')`;
    /** Sets the relative tolerance in Run settings, runs, and gives the Scope's picture once it has drawn the run. */
    const runAt = async (value: string) => {
      await click(".menubar .menu-title", "Run");
      await click(".menu .menu-item", "Run settings");
      await until("Run settings", rtol);
      assert.equal(
        await run<string>(`document.querySelector('button.select[aria-label="Solver"]').dataset.value`),
        "rk45",
      );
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
  }),
);

test(
  "a run goes as fast as it can, then replays and scrubs; paced at 2× it takes half its sim time",
  { skip, timeout: 180_000 },
  () =>
    onStation("replay", async (page, shot) => {
      const { run, until, cmd } = page;
      // as fast as it can, the default: 20 s of sim time in a fraction of it
      assert.equal(
        await run<string>(`document.querySelector('.notch-full button.select[aria-label="Speed"]').dataset.value`),
        "0",
      );
      const fast = await timedRun(page);
      assert.ok(fast < 5, `20 s of sim time ran in ${fast} s`);
      const end = await settled(page);
      await until("the replay's line", `document.querySelector('.notch-full [role=slider]')`);
      await openNotch(page);
      const now = () =>
        run<number>(`Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow"))`);
      assert.equal(await now(), 20, "it stands at the run's end");

      // scrub: a quarter of the way along the line is 5 s, and the Scope draws the run up to there
      const at = await run<[number, number]>(
        `(() => { const b = document.querySelector('.notch-full [role=slider]').getBoundingClientRect(); return [b.x + b.width / 4, b.y + b.height / 2]; })()`,
      );
      for (const type of ["mousePressed", "mouseReleased"])
        await cmd("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
      await until(
        "the playhead at 5 s",
        `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 5) < 0.3`,
      );
      const scrubbed = await settled(page);
      assert.notEqual(scrubbed, end, "the Scope follows the playhead");
      await shot("replay-scrubbed");

      // the Station follows the playhead too, even after a run at max: x = cos 5 at 5 s, cos 15 at 15 s
      await page.key("1", "Digit1", 49, 1); // Alt 1: the Station
      await until("the Station's view", `document.querySelector(".pg-station canvas")`);
      const station = async () => {
        await sleep(600); // a frame or two of the 3D view
        const box = await run<{ x: number; y: number; width: number; height: number }>(
          `(() => { const b = document.querySelector(".pg-station canvas").getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`,
        );
        const { result } = (await cmd("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } })) as {
          result?: { data?: string };
        };
        return result?.data ?? "";
      };
      const at5 = await station();
      await shot("replay-station-5s");
      const seek = async (fraction: number) => {
        const p = await page.still(`document.querySelector('.notch-full [role=slider]')`, fraction);
        assert.ok(p, "the replay line");
        for (const type of ["mousePressed", "mouseReleased"])
          await cmd("Input.dispatchMouseEvent", { type, x: p[0], y: p[1], button: "left", clickCount: 1 });
      };
      await seek(0.75);
      await until(
        "the playhead at 15 s",
        `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 15) < 0.3`,
      );
      const at15 = await station();
      await shot("replay-station-15s");
      assert.notEqual(at15, at5, "the Station follows the playhead");
      await seek(0.25); // back to 5 s for what follows (the 3D view isn't pixel-for-pixel the same twice)
      await until(
        "the playhead back at 5 s",
        `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 5) < 0.3`,
      );
      await page.key("3", "Digit3", 51, 1); // back to the Board
      await until("the Scope", `document.querySelector(".pg-board .scope")`);

      // loop on, then play at 10×: the playhead moves on, and goes round past the end (loop first: at
      // 10× a slow machine reaches the end, and stops there, before a click after Play lands)
      await openNotch(page);
      await choose(page, "Replay speed", "10×");
      await page.mouse(`document.querySelector('.run-more .key')`); // ⋯: loop is there
      await page.mouse(`document.querySelector('.run-more-pop .run-loop')`); // loop
      await until("loop on", `document.querySelector('.run-more-pop .run-loop[aria-pressed="true"]')`);
      await page.mouse(`document.querySelector('.run-more .key')`); // ⋯ closes
      await page.click('.notch-full .key[aria-label="Replay the run"]'); // Play
      await until(
        "the playhead moving",
        `Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) > 8`,
        5000,
      );
      await until(
        "round the loop",
        `Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) < 5`,
        8000,
      );
      await shot("replay-playing");
      await page.click('.notch-full .key[aria-label="Pause the replay"]'); // pause
      assert.equal(
        await run<boolean>(
          `[...document.querySelectorAll(".notch-full .key")].some((k) => k.textContent.trim() === "Done")`,
        ),
        false,
        "no Done key",
      );
      await run(`document.activeElement?.blur()`);
      await page.key("Escape", "Escape", 27); // the first Esc closes the open notch (simplicial#211) ...
      await until("the notch closed", `!document.querySelector(".notch[data-open]")`);
      await page.key("Escape", "Escape", 27); // ... then, with it closed, Esc leaves the replay
      await until(
        "back to the run's end",
        `Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) === 20`,
      );
      assert.equal(await settled(page), end);
      assert.equal(
        await run<string>(`document.querySelector('.notch-full [aria-label="Replay speed"]').dataset.value`),
        "10",
        "the replay speed stays the one picked (#232)",
      );

      // the speed sits 16 px (--space-4) from the line, and takes one of the user's own: Custom… (0.1× to 100×)
      await openNotch(page);
      assert.equal(
        await run<number>(
          `document.querySelector('.notch-full .run-speed .select-wrap').getBoundingClientRect().left - document.querySelector('.notch-full [role=slider]').getBoundingClientRect().right`,
        ),
        16,
      );
      const well = `document.querySelector('.notch-full button.select[aria-label="Replay speed"]')`;
      await page.mouse(well);
      await until("the speed menu", `document.querySelector(".select-menu")`);
      await page.mouse(
        `[...document.querySelectorAll(".select-menu .menu-item")].find((i) => i.textContent.trim() === "Custom…")`,
      );
      await until("the custom field, focused", `document.activeElement?.matches(".select-custom input")`);
      await cmd("Input.insertText", { text: "7.5" }); // its value is selected: typing replaces it
      await page.key("Enter", "Enter", 13);
      await until("the custom speed set", `${well}.dataset.value === "7.5" && ${well}.textContent.trim() === "7.5×"`);
      await shot("replay-custom-speed");

      // realtime ×2: a 4 s run takes about 2 s
      await openNotch(page);
      await page.mouse(`document.querySelector('.run-more .key')`); // ⋯: the run's length is there
      await run(`document.querySelector('.run-more-pop input[aria-label^="Run length"]').select()`);
      await cmd("Input.insertText", { text: "4" });
      await page.key("Enter", "Enter", 13);
      await choose(page, "Speed", "2×", `document.querySelector(".run-more-pop")`); // the replay's speed is the player's own: the run's is here
      await page.mouse(`document.querySelector('.run-more .key')`); // ⋯ closes
      const paced = await timedRun(page);
      assert.ok(paced > 1.6 && paced < 3.2, `4 s of sim time at 2× ran in ${paced} s`);
      await shot("paced-2x");
    }),
);

test(
  "a flow with no Scope replays: the Station's moves are the timeline, and the Station follows the playhead (#289)",
  { skip, timeout: 180_000 },
  () =>
    onStation(
      "replay-no-scope",
      async (page, shot) => {
        const { run, until, cmd } = page;
        const now = () =>
          run<number>(`Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow"))`);
        assert.equal(await run<boolean>(`!!document.querySelector(".pg-board .scope")`), false, "nothing plots");
        await timedRun(page);
        // ▶ and the line, over the run's whole 20 s, though no monitor sampled anything
        await until("the replay's line", `document.querySelector('.notch-full [role=slider]')`);
        await openNotch(page);
        assert.equal(
          await run<string>(`document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuemax")`),
          "20",
        );
        assert.ok(
          await run<boolean>(`!!document.querySelector('.notch-full .key[aria-label="Replay the run"]')`),
          "▶ Replay the run",
        );
        await shot("no-scope-replay");

        // a quarter of the way along is 5 s; at 15 s the Station is elsewhere (x = cos t)
        await page.key("1", "Digit1", 49, 1); // Alt 1: the Station
        await until("the Station's view", `document.querySelector(".pg-station canvas")`);
        const station = async () => {
          await sleep(600); // a frame or two of the 3D view
          const box = await run<{ x: number; y: number; width: number; height: number }>(
            `(() => { const b = document.querySelector(".pg-station canvas").getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`,
          );
          const { result } = (await cmd("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } })) as {
            result?: { data?: string };
          };
          return result?.data ?? "";
        };
        await seek(page, 0.25);
        await until(
          "the playhead at 5 s",
          `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 5) < 0.3`,
        );
        const at5 = await station();
        await seek(page, 0.75);
        await until(
          "the playhead at 15 s",
          `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 15) < 0.3`,
        );
        const at15 = await station();
        assert.notEqual(at15, at5, "the Station follows the playhead");
        await shot("no-scope-station-15s");

        // → steps by the Station's own frames (no samples to step by)
        const before = await now();
        await run(`document.querySelector('.notch-full [role=slider]').focus()`);
        await page.key("ArrowRight", "ArrowRight", 39);
        await until(
          "a step on",
          `Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) > ${before}`,
          5000,
        );
        const step = (await now()) - before;
        assert.ok(step > 0 && step < 2, `→ stepped ${step} s`);

        // Play moves the playhead on
        await page.click('.notch-full .key[aria-label="Replay the run"]');
        await until(
          "the playhead moving",
          `Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) > ${before + step + 0.2}`,
          8000,
        );
        await page.click('.notch-full .key[aria-label="Pause the replay"]');
      },
      {
        flow: {
          station: { name: "solver-station" },
          flow: { nodes: [{ id: "spring-1", type: "spring", pos: [0, 0] }], edges: [] },
          run: { duration: 20 },
        },
        noScope: true,
      },
    ),
);

// No WebGL (#102: no GPU, a VM, remote desktop): canvases get no WebGL context, as Chromium's when it can't start one.
const NO_WEBGL = `{ const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : get.call(this, kind, ...rest); }; }`;

test("without WebGL only the 3D view says so: the Board's Scope draws a run", { skip, timeout: 180_000 }, () =>
  onStation(
    "no-webgl",
    async (page, shot) => {
      const { run, until } = page;
      await timedRun(page);
      await until("the Scope's trace", `document.querySelector(".pg-board .scope canvas")`);
      await settled(page);
      await page.key("1", "Digit1", 49, 1); // Alt 1: the Station
      await until(
        "the 3D view's message",
        `document.querySelector(".pg-station [role=status]")?.textContent.includes("3D view unavailable: WebGL could not start")`,
      );
      assert.equal(await run<boolean>(`!!document.querySelector(".pg-station canvas")`), false);
      await sleep(800); // the page slides in
      await shot("no-webgl-station");
    },
    { before: NO_WEBGL },
  ),
);

/** Opens Run settings, does `set` there, closes it, runs, and gives the Scope's picture once it has drawn the run. */
async function runWith(page: Page, set: () => Promise<void>) {
  await page.click(".menubar .menu-title", "Run");
  await page.click(".menu .menu-item", "Run settings");
  await page.until("Run settings", `document.querySelector(".run-settings")`);
  await set();
  await page.key("Escape", "Escape", 27);
  await page.until("Run settings closed", `!document.querySelector(".run-settings")`);
  await timedRun(page);
  return settled(page);
}
/** Sets a Run settings number field as a person types it. */
const typeIn = async (page: Page, label: string, value: string) => {
  await page.run(`document.querySelector('.run-settings input[aria-label="${label}"]').select()`);
  await page.cmd("Input.insertText", { text: value });
  await page.key("Tab", "Tab", 9);
};
const sineOn = (via: object[], edges: object[]) => ({
  flow: {
    nodes: [
      { id: "sine", type: "sine", params: { frequency: 0.5 }, pos: [0, 0] },
      ...via,
      { id: "scope", type: "scope", pos: [400, 0] },
    ],
    edges,
  },
  run: { duration: 4, dt: 0.2 },
});

test(
  "the scratchpad: max step and sub-steps change the trace of a block that follows the solver",
  { skip: skipScratch, timeout: 240_000 },
  () =>
    onStation(
      "scratch-solver",
      async (page, shot) => {
        const at = async (solver: string, label: string, value: string) => {
          const picture = await runWith(page, async () => {
            await choose(page, "Solver", solver, `document.querySelector(".run-settings")`);
            await page.until(label, `document.querySelector('.run-settings input[aria-label="${label}"]')`);
            await typeIn(page, label, value);
          });
          await shot(`scratch-${solver}-${label}-${value}`);
          return picture;
        };
        const coarse = await at("RK45", "Max step", "1"),
          fine = await at("RK45", "Max step", "0.05");
        assert.notEqual(coarse, fine, "a smaller max step draws another trace");
        const one = await at("Euler", "Sub-steps", "1"),
          many = await at("Euler", "Sub-steps", "20");
        assert.notEqual(one, many, "more sub-steps draw another trace");
        // nothing there is disabled: the run had something to integrate
        await runWith(page, async () =>
          assert.equal(await page.run<boolean>(`!!document.querySelector(".run-settings .solver-unused")`), false),
        );
      },
      {
        bin: STATION,
        env: { PAPERBOAT_TOOLKIT_PATH: TOOLKITS },
        flow: sineOn(
          [{ id: "int", type: "integrator", pos: [200, 0] }],
          [
            { from: ["sine", "y"], to: ["int", "u"] },
            { from: ["int", "y"], to: ["scope", "a"] },
          ],
        ),
      },
    ),
);

test(
  "the scratchpad: a Sine into a Scope follows the solver, so max step changes its trace (#126)",
  { skip: missing, timeout: 240_000 },
  () =>
    onStation(
      "scratch-sine",
      async (page, shot) => {
        const at = async (label: string, value: string) => {
          const picture = await runWith(page, async () => {
            await choose(page, "Solver", "RK45", `document.querySelector(".run-settings")`);
            await page.until(label, `document.querySelector('.run-settings input[aria-label="${label}"]')`);
            assert.equal(
              await page.run<boolean>(`!!document.querySelector(".run-settings .solver-unused")`),
              false,
              "the solver isn't disabled: the Sine follows it",
            );
            await typeIn(page, label, value);
          });
          await shot(`scratch-sine-${label}-${value}`);
          return picture;
        };
        const coarse = await at("Max step", "1"),
          fine = await at("Max step", "0.05");
        assert.notEqual(coarse, fine, "a smaller max step draws the Sine more finely");
        assert.equal(await at("Max step", "1"), coarse, "the same max step draws the same trace");
        // View › Sample times: the Sine outlined as continuous on the Flow, and a legend
        await page.key("2", "Digit2", 50, 1); // Alt 2: the Flow
        await page.until("the Flow", `document.querySelector('.react-flow__node[data-id="sine"]')`);
        await page.click(".menubar .menu-title", "View");
        await page.click(".menu .menu-item", "Sample times");
        await page.until("the legend", `document.querySelector(".sample-legend")?.textContent.includes("Continuous")`);
        assert.notEqual(
          await page.run<string>(
            `getComputedStyle(document.querySelector('.react-flow__node[data-id="sine"] > :first-child')).outlineStyle`,
          ),
          "none",
        );
        await sleep(800); // the page slides in
        await shot("scratch-sine-sample-times");
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "the scratchpad: Refine draws a Sine at RK45's max step more finely, and Output step at its multiples (#126)",
  { skip: missing, timeout: 240_000 },
  () =>
    onStation(
      "scratch-refine",
      async (page, shot) => {
        const at = async (label: string, value: string) => {
          const picture = await runWith(page, async () => {
            await choose(page, "Solver", "RK45", `document.querySelector(".run-settings")`);
            await page.until(label, `document.querySelector('.run-settings input[aria-label="${label}"]')`);
            await typeIn(page, label, value);
          });
          await shot(`scratch-refine-${label}-${value}`);
          return picture;
        };
        const one = await at("Refine", "1"),
          four = await at("Refine", "4");
        assert.notEqual(one, four, "Refine 4 draws the Sine inside each step");
        assert.notEqual(await at("Output step, s", "0.5"), four, "an output step of 0.5 s draws it coarser again");
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

/** The Scope's time axis, [from, to] s: where its A/B cursors land (a third and two thirds along it). */
async function xRange(page: Page): Promise<[number, number]> {
  const ab = `[...document.querySelectorAll(".pg-board .scope .pb-plot2d-btn")].find((b) => b.textContent.trim() === "A/B")`;
  await page.mouse(ab);
  await page.until("the cursors' readout", `document.querySelector(".pg-board .scope-readout")`);
  const [c1, c2] = await page.run<number[]>(
    `[...document.querySelectorAll(".pg-board .scope-readout span")].slice(0, 2).map((s) => parseFloat(s.textContent.split(" ")[1]))`,
  );
  await page.mouse(ab); // off again
  return [2 * c1 - c2, 2 * c2 - c1];
}
/** Clicks the run's line in the notch `fraction` along it: a replay's playhead there. */
async function seek(page: Page, fraction: number) {
  await openNotch(page);
  const at = await page.run<[number, number]>(
    `(() => { const b = document.querySelector('.notch-full [role=slider]').getBoundingClientRect(); return [b.x + b.width * ${fraction}, b.y + b.height / 2]; })()`,
  );
  for (const type of ["mousePressed", "mouseReleased"])
    await page.cmd("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
}
const playhead = (page: Page) =>
  page.run<number>(`Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow"))`);
/** Does `set` in the run notch's ⋯ (the run's length and speed are there), then closes it. */
async function inMore(page: Page, set: () => Promise<unknown>) {
  await openNotch(page);
  await page.mouse(`document.querySelector('.run-more .key')`);
  await page.until("the notch's ⋯", `document.querySelector(".run-more-pop")`);
  await set();
  await page.mouse(`document.querySelector('.run-more .key')`);
}
/** Types a run length into the run notch. */
const length = (page: Page, s: string) =>
  inMore(page, async () => {
    await page.run(`document.querySelector('.run-more-pop input[aria-label^="Run length"]').select()`);
    await page.cmd("Input.insertText", { text: s });
    await page.key("Enter", "Enter", 13);
  });
/** Leaves a replay: the first Esc closes the open notch, the next leaves the replay. */
async function leaveReplay(page: Page) {
  await page.run(`document.activeElement?.blur()`);
  await page.key("Escape", "Escape", 27);
  await page.until("the notch closed", `!document.querySelector(".notch[data-open]")`);
  await page.key("Escape", "Escape", 27);
}
const near = ([a, b]: [number, number], [x, y]: [number, number], what: string) =>
  assert.ok(
    Math.abs(a - x) < 0.2 && Math.abs(b - y) < 0.3,
    `${what}: the Scope shows ${a.toFixed(2)}…${b.toFixed(2)} s, not ${x}…${y} s`,
  );

test(
  "the scratchpad: the Scope's time axis follows the run, at any length, Refine and Output step, and in replay",
  { skip: missing, timeout: 240_000 },
  () =>
    onStation(
      "scratch-follow",
      async (page, shot) => {
        await timedRun(page);
        await settled(page);
        near(await xRange(page), [0, 4], "a 4 s run");
        await length(page, "20");
        await timedRun(page);
        await settled(page);
        await shot("follow-20s");
        near(await xRange(page), [0, 20], "then a 20 s run");
        await runWith(page, () => typeIn(page, "Refine", "4"));
        near(await xRange(page), [0, 20], "a 20 s run at Refine 4");
        await runWith(page, () => typeIn(page, "Output step, s", "0.5"));
        near(await xRange(page), [0, 20], "a 20 s run at an output step of 0.5 s");
        await length(page, "7");
        await timedRun(page);
        await settled(page);
        near(await xRange(page), [0, 7], "a shorter run after it");
        // replay: scrubbed to a quarter, the Scope shows the run up to the playhead
        await seek(page, 0.25);
        await page.until(
          "the playhead near 1.75 s",
          `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 1.75) < 0.3`,
        );
        await settled(page);
        near(await xRange(page), [0, await playhead(page)], "scrubbed in replay");
        await shot("follow-replay");
        await leaveReplay(page);
        // a pan on the result freezes it; the next run follows again
        const over = await page.run<[number, number]>(
          `(() => { const b = document.querySelector(".pg-board .scope .u-over").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`,
        );
        await page.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: over[0], y: over[1] });
        await page.cmd("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: over[0],
          y: over[1],
          button: "left",
          clickCount: 1,
        });
        await page.cmd("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: over[0] + 80,
          y: over[1],
          button: "left",
          buttons: 1,
        });
        await page.cmd("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: over[0] + 80,
          y: over[1],
          button: "left",
          clickCount: 1,
        });
        const panned = await xRange(page);
        assert.ok(panned[0] < -0.5, `the pan moved the axis: ${panned}`);
        await timedRun(page);
        await settled(page);
        near(await xRange(page), [0, 7], "the run after a pan");
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "the scratchpad: a Scope with a time window slides it along a paced run and a replay's playhead, and fits a finished run whole",
  { skip: missing, timeout: 240_000 },
  () =>
    onStation(
      "scratch-window",
      async (page, shot) => {
        await timedRun(page);
        // ⋯ › window 5 s
        await page.run(`document.querySelector('.pg-board .scope button[aria-label="More"]').click()`);
        await page.until("the Scope's menu", `document.querySelector(".pg-board .scope-pop")`, 5000);
        const win = `[...document.querySelectorAll(".pg-board .scope-pop label")].find((l) => l.textContent.trim().startsWith("window")).querySelector("input")`;
        await page.run(`${win}.select()`);
        await page.cmd("Input.insertText", { text: "5" });
        await page.run(`${win}.blur()`);
        await page.key("Escape", "Escape", 27);
        await length(page, "20");
        await timedRun(page);
        await settled(page);
        await shot("window-end");
        near(await xRange(page), [0, 20], "a finished 20 s run, window 5 s");
        // in replay the window slides with the playhead, as Simulink's Scope does
        await seek(page, 0.5);
        await page.until(
          "the playhead at 10 s",
          `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 10) < 0.3`,
        );
        await settled(page);
        await shot("window-replay");
        const at10 = await playhead(page);
        near(await xRange(page), [at10 - 5, at10], "scrubbed to 10 s in replay");
        await leaveReplay(page);
        // paced at 1×: the 5 s window slides along with the run
        await length(page, "12");
        await inMore(page, () => choose(page, "Speed", "1×", `document.querySelector(".run-more-pop")`));
        await openNotch(page);
        await page.click(".notch-full .key", "Run");
        await page.until("the run started", `document.querySelector('.run-state[data-status="running"]')`, 5000);
        await page.until(
          "8 s into the run",
          `parseFloat(document.querySelector(".notch-full .run-time")?.textContent ?? "0") >= 8`,
          20000,
        );
        const [from, to] = await xRange(page);
        await shot("window-paced");
        assert.ok(
          Math.abs(to - from - 5) < 0.3 && to > 7.5 && to < 11,
          `mid-run, the Scope shows ${from.toFixed(2)}…${to.toFixed(2)} s, not a 5 s window ending near 8 s`,
        );
        await page.until("the run done", `document.querySelector('.run-state[data-status="done"]')`, 30000);
        await settled(page);
        await shot("window-paced-end");
        near(await xRange(page), [0, 12], "the paced run, done");
        await seek(page, 0.75);
        await page.until(
          "the playhead at 9 s",
          `Math.abs(Number(document.querySelector('.notch-full [role=slider]').getAttribute("aria-valuenow")) - 9) < 0.3`,
        );
        await settled(page);
        await shot("window-paced-replay");
        const at9 = await playhead(page);
        near(await xRange(page), [at9 - 5, at9], "the paced run scrubbed to 9 s");
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "the scratchpad: with nothing for the solver, Run settings disables it and says why",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "scratch-unused",
      async (page) => {
        await timedRun(page);
        await runWith(page, async () => {
          await page.until("the reason", `document.querySelector(".run-settings .solver-unused")`);
          assert.match(
            await page.run<string>(`document.querySelector(".run-settings .solver-unused").textContent`),
            /nothing for the solver to integrate/,
          );
          assert.equal(
            await page.run<boolean>(
              `document.querySelector('.run-settings button.select[aria-label="Solver"]').disabled`,
            ),
            true,
          );
          assert.equal(
            await page.run<boolean>(
              `[...document.querySelectorAll(".run-settings .set-row input")].filter((i) => !i.closest(".set-row").textContent.match(/Length|Clock step|Refine|Output step/)).every((i) => i.disabled)`,
            ),
            true,
          );
        });
      },
      {
        bin: STATION, // a constant: nothing continuous in the flow
        flow: {
          flow: {
            nodes: [
              { id: "k", type: "constant", pos: [0, 0] },
              { id: "scope", type: "scope", pos: [400, 0] },
            ],
            edges: [{ from: ["k", "y"], to: ["scope", "a"] }],
          },
          run: { duration: 4, dt: 0.2 },
        },
      },
    ),
);

/**
 * Every visible control the open run notch covers (its painted shape too, not only its keys), or that covers one of
 * its own; and a strip under the cards, which the notch replaced (simplicial#204): "" when there is none.
 */
const OVERLAPS = `(() => {
  const notch = document.querySelector(".notch");
  const inNotch = (e) => !!notch?.contains(e);
  const hit = document.createElement("style");  // the shape takes no pointer; for this check its painted path does
  hit.textContent = ".notch svg path { pointer-events: visiblePainted !important; }";
  const sel = "button, input, select, a[href], [role=slider], [role=tab], [role=radio], [role=button], .key";
  const all = [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).pointerEvents !== "none"; });
  const points = (e) => { const r = e.getBoundingClientRect(); const i = Math.min(r.width, r.height) / 4;  // inside a round key too
    return [[r.x + r.width / 2, r.y + r.height / 2], [r.x + i, r.y + i], [r.right - i, r.y + i], [r.x + i, r.bottom - i], [r.right - i, r.bottom - i]]; };
  const name = (e) => (e.getAttribute("aria-label") || e.title || e.textContent.trim() || e.tagName).slice(0, 40);
  const bad = [];
  if (!notch) return "no run notch";
  if (!notch.hasAttribute("data-open")) return "the notch closed before the check";
  // a panel that scrolls keeps the notch's band at its end (the Board's grid): it is checked scrolled there. Decided
  // (simplicial#211): at its default scroll, the open notch may lie over its last row's foot while it is open, as a
  // popover would; it hides again, and the row scrolls clear of it
  for (const el of document.querySelectorAll(".pg .board-grid")) el.scrollTop = el.scrollHeight;
  // a control outside the notch that shows with the notch hidden, and is under it with it shown
  notch.style.visibility = "hidden";
  const shown = all.filter((e) => !inNotch(e) && points(e).some(([x, y]) => e.contains(document.elementFromPoint(x, y))));
  notch.style.visibility = "";
  document.head.append(hit);
  for (const e of shown) if (points(e).some(([x, y]) => inNotch(document.elementFromPoint(x, y)))) bad.push("under the notch: " + name(e));
  hit.remove();
  // the notch's own controls: each is what a click on it lands on, whole
  for (const e of all.filter(inNotch)) if (!points(e).every(([x, y]) => e.contains(document.elementFromPoint(x, y)))) bad.push("covered in the notch: " + name(e));
  // its content in its box, the box in its room, its fillets (8) clear of the bay's corners (a card's rounded foot)
  const bay = document.querySelector(".bay").getBoundingClientRect(), g = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gutter"));
  const content = notch.querySelector(".notch-content"), c = content.getBoundingClientRect(), room = notch.querySelector(".notch-full").getBoundingClientRect();
  if (content.scrollWidth > content.clientWidth + 1 || content.scrollHeight > content.clientHeight + 1) bad.push("the notch's content overflows it");
  if (c.left < room.left - 0.5 || c.right > room.right + 0.5) bad.push("the notch past its room");
  const corner = parseFloat(getComputedStyle(document.querySelector(".bay")).borderBottomLeftRadius);
  if (c.left - 8 < bay.left + corner - 0.5 || c.right + 8 > bay.right - corner + 0.5) bad.push("the notch into a card's rounded foot");
  // the cards in view reach the bay's foot, a gutter in: no strip of the dock's under them
  const feet = [...document.querySelectorAll(".pg > .panel")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0 && r.bottom > bay.top && r.top < bay.bottom).map((r) => r.bottom);
  const gap = bay.bottom - 1 - g - Math.max(...feet);
  if (gap > 1.5) bad.push("a strip under the cards: " + Math.round(gap) + " px");
  return bad.join("; ");
})()`;

test(
  "the run notch covers nothing and the cards keep the bay's height, down to 960×600 at 75, 100 and 125 %, in every view",
  { skip, timeout: 420_000 },
  () =>
    onStation("replay-layout", async (page, shot) => {
      const { cmd, run, until, key } = page;
      await timedRun(page);
      await until("the replay keys", `document.querySelector('.notch-full [role=slider]')`);
      // a Paperboat window at interface scale s zooms itself: a viewport of its size / s CSS px, s device px each
      for (const [w, h, s] of [960, 1440].flatMap((w) =>
        [600, 900].flatMap((h) => [0.75, 1, 1.25].map((s) => [w, h, s])),
      )) {
        const at = `${w}×${h} at ${s * 100} %`;
        await cmd("Emulation.setDeviceMetricsOverride", {
          width: Math.round(w / s),
          height: Math.round(h / s),
          deviceScaleFactor: s,
          mobile: false,
        });
        for (const mode of ["navigator", "commander", "lookout"]) {
          await run(`document.querySelector('.modes [role="radio"][aria-checked="true"]').focus()`);
          for (let i = 0; i < 3 && (await run<string>(`document.querySelector(".win").dataset.mode`)) !== mode; i++)
            await key("ArrowRight", "ArrowRight", 39);
          await until(mode, `document.querySelector(".win").dataset.mode === "${mode}"`);
          // in Navigator each page in turn: the Flow (its canvas tools and minimap at the foot), then the Board
          for (const pg of mode === "navigator" ? ["flow", "board"] : [mode]) {
            if (pg === "flow") {
              await key("2", "Digit2", 50, 1);
              await until("the Flow", `!document.querySelector(".pg-flow").inert`);
            }
            if (pg === "board") {
              await key("3", "Digit3", 51, 1);
              await until(
                "the Board",
                `!document.querySelector(".pg-board").inert && document.querySelector(".pg-board .scope")`,
              );
            }
            await sleep(700); // the mode's or the page's slide
            await openNotch(page);
            await sleep(600); // it rises, then widens; a yielding minimap steps aside
            await shot(`layout-${w}x${h}-${s * 100}-${pg}`);
            assert.equal(await run<string>(OVERLAPS), "", `${at}, ${pg}`);
          }
        }
      }
      await cmd("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }),
);

const running = `document.querySelector(".run-state").dataset.status === "running"`;

test(
  "Esc closes the run notch while it is open, even only hovered, and stops a run only once it is closed",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-esc",
      async (page, shot) => {
        const { run, until, key, cmd } = page;
        await openNotch(page);
        await page.click(".notch-content .key", "Run");
        await until("running", running);
        await run(`document.activeElement?.blur()`);
        // the pointer on it (a run's start opened it): Esc closes it, and the run goes on
        const at = await run<[number, number]>(
          `(() => { const b = document.querySelector(".notch-content").getBoundingClientRect(); return [b.x + 12, b.y + b.height / 2]; })()`,
        );
        await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
        await until("open under the pointer", `document.querySelector(".notch[data-open]")`);
        await key("Escape", "Escape", 27);
        await until("closed", `!document.querySelector(".notch[data-open]")`);
        await sleep(300);
        assert.equal(await run<boolean>(running), true, "Esc on the open notch stopped the run");
        await shot("notch-esc-closed");
        // closed, the pointer away: Esc stops the run, as before
        await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 300 });
        await key("Escape", "Escape", 27);
        await until("the run stopped", `document.querySelector(".run-state").dataset.status === "cancelled"`);
      },
      {
        bin: STATION,
        flow: {
          ...sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]),
          run: { duration: 60, dt: 0.2, speed: 1 },
        },
      },
    ),
);

test(
  "a failed run keeps its words in a narrow notch: the fidelity and the keys' words drop first (960×600 at 125 %)",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-failed-narrow",
      async (page, shot) => {
        const { cmd, run, until } = page;
        // a Paperboat window at 125 % zooms itself: 960×600 is 768×480 CSS px, 1.25 device px each
        await cmd("Emulation.setDeviceMetricsOverride", {
          width: 768,
          height: 480,
          deviceScaleFactor: 1.25,
          mobile: false,
        });
        await openNotch(page);
        await page.click(".notch-content .key.primary", "Run");
        // the variable block names a variable the station has none of: it fails, and the run with it
        await until("the run failed", `document.querySelector(".notch-full .notch-error")`, 40000);
        await openNotch(page);
        await sleep(600); // it rises, then widens
        const measure = () =>
          run<{
            sw: number;
            cw: number;
            drop: string;
            whole: boolean;
            fits: boolean;
            width: number;
            ch16: number;
            text: string;
          }>(`(() => {
    const c = document.querySelector(".notch-content"), f = c.querySelector(".notch-error");
    const probe = document.createElement("span");
    probe.style.cssText = "position: absolute; visibility: hidden; width: 16ch";
    f.append(probe);
    const ch16 = probe.offsetWidth;
    probe.remove();
    return { sw: c.scrollWidth, cw: c.clientWidth, drop: c.dataset.drop ?? "", whole: f.scrollWidth <= f.clientWidth + 1, fits: c.scrollWidth <= c.clientWidth + 1, width: f.clientWidth, ch16, text: f.textContent };
  })()`);
        await shot("notch-failed-narrow");
        // a block with a long name failed: its failure keeps 16 characters while the fidelity drops, never cut to "pi…"
        const fit = await measure();
        assert.equal(fit.text, "pid_controller_outer_loop failed", "the notch names the failed block");
        assert.equal(fit.fits, true, `the content fits its room: ${JSON.stringify(fit)}`);
        assert.match(fit.drop, /fidelity/, `the fidelity drops before the failure gives way: ${JSON.stringify(fit)}`);
        assert.ok(fit.width >= fit.ch16 - 1, `the failure keeps 16 characters: ${JSON.stringify(fit)}`);
        await cmd("Emulation.setDeviceMetricsOverride", {
          width: 1440,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
      },
      {
        bin: STATION,
        flow: {
          flow: {
            nodes: [
              { id: "pid_controller_outer_loop", type: "variable", params: { name: "nope" }, pos: [0, 0] },
              { id: "scope", type: "scope", pos: [400, 0] },
            ],
            edges: [{ from: ["pid_controller_outer_loop", "y"], to: ["scope", "a"] }],
          },
          run: { duration: 4, dt: 0.2 },
        },
      },
    ),
);

test(
  "Ctrl . with Run disabled puts focus in the run notch (its first enabled control), and again gives it back",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-disabled",
      async (page) => {
        const { run, until, key } = page;
        await until("Run disabled", `document.querySelector(".notch-content .key.primary")?.disabled`);
        await key("2", "Digit2", 50, 1); // Alt 2: the Flow, its canvas tools
        await until("the Flow", `!document.querySelector(".pg-flow").inert`);
        await sleep(700); // the page's slide
        const tool = `document.querySelector(".pg-flow .canvas-tools button")`;
        await run(`${tool}.focus()`);
        await until("a canvas tool focused", `document.activeElement === ${tool}`);
        await key(".", "Period", 190, 2);
        await until(
          "open, focus in it",
          `document.querySelector(".notch[data-open]") && document.activeElement?.closest(".notch-content") && !document.activeElement.disabled`,
        );
        await sleep(3000); // past the idle time: focus in it holds it open
        assert.equal(await run<boolean>(`!!document.querySelector(".notch[data-open]")`), true);
        await key(".", "Period", 190, 2);
        await until("closed", `!document.querySelector(".notch[data-open]")`);
        assert.equal(await run<boolean>(`document.activeElement === ${tool}`), true, "focus back where it came from");
      },
      {
        bin: STATION,
        flow: {
          flow: {
            nodes: [
              { id: "x", type: "no-such-block", pos: [0, 0] },
              { id: "scope", type: "scope", pos: [400, 0] },
            ],
            edges: [],
          },
        },
      },
    ),
);

test(
  "one Esc closes only the topmost layer: Run settings over the open run notch first, then the notch",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-dialog",
      async (page) => {
        const { run, until, key } = page;
        await openNotch(page);
        await run(`document.querySelector(".notch-content .run-fidelity").click()`); // the fidelity opens Run settings
        await until("Run settings", `document.querySelector(".run-settings")`);
        await key("Escape", "Escape", 27);
        await until("Run settings closed", `!document.querySelector(".run-settings")`);
        assert.equal(
          await run<boolean>(`!!document.querySelector(".notch[data-open]")`),
          true,
          "the notch under it closed too",
        );
        await key("Escape", "Escape", 27);
        await until("then the notch", `!document.querySelector(".notch[data-open]")`);
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "a morph lands in the focus panel with the run notch hidden till it is done",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-morph",
      async (page) => {
        const { run, until, cmd } = page;
        const url = await run<string>(`location.href`);
        await cmd("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}morph=simplicial` });
        // the arriving card holds while the station starts, then shrinks into the focus panel: the notch is there, hidden
        await until(
          "the card and the notch",
          `document.querySelector("body > .morph") && document.querySelector(".notch")`,
          40000,
        );
        assert.equal(await run<string>(`getComputedStyle(document.querySelector(".notch")).visibility`), "hidden");
        await until("landed", `!document.querySelector("body > .morph")`, 30000);
        assert.equal(await run<string>(`getComputedStyle(document.querySelector(".notch")).visibility`), "visible");
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "a narrow run notch keeps whatever still fits: the line gives first, a part drops only when it must (#299)",
  { skip, timeout: 240_000 },
  () =>
    onStation("notch-keeps", async (page, shot) => {
      const { cmd, run, until, key } = page;
      await timedRun(page);
      await until("the replay keys", `document.querySelector('.notch-full [role=slider]')`);
      await key("2", "Digit2", 50, 1); // Alt 2: the Flow, where the canvas tools narrow the room
      await until("the Flow", `!document.querySelector(".pg-flow").inert`);
      await sleep(1000); // its slide
      const shown = (sel: string) =>
        `(() => { const e = document.querySelector(".notch-content ${sel}"); return !!e && e.getClientRects().length > 0; })()`;
      // the release QA's widths (simplicial#299): what 0.1.8 showed there
      const speed = ".run-speed .select-wrap";
      for (const [w, want] of [
        [1030, [".run-word", ".run-time i", speed]],
        [1000, [".run-word", ".run-time i", speed]],
        [880, [".run-time", speed]],
      ] as const) {
        await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: 700, deviceScaleFactor: 1, mobile: false });
        await sleep(700); // the page lays itself out again
        await openNotch(page);
        await sleep(600); // it rises, then widens
        await shot(`notch-keeps-${w}`);
        const at =
          `${w}×700, ` +
          (await run<string>(
            `(() => { const c = document.querySelector(".notch-content"); return "dropped \\"" + (c.dataset.drop ?? "") + "\\", " + c.scrollWidth + " px in " + c.parentElement.clientWidth; })()`,
          ));
        for (const sel of want) assert.ok(await run<boolean>(shown(sel)), `${at}: ${sel} fits, and shows`);
        // what shows, shows whole: nothing scrolls out of the room
        assert.ok(
          await run<boolean>(
            `(() => { const c = document.querySelector(".notch-content"); return c.scrollWidth <= c.clientWidth + 1; })()`,
          ),
          `${at}: the content fits`,
        );
        // and as few parts went as let it fit: with the last one back, it doesn't
        assert.ok(
          await run<boolean>(`(() => {
      const c = document.querySelector(".notch-content"), d = (c.dataset.drop ?? "").split(" ").filter(Boolean);
      if (!d.length) return true;
      const was = c.dataset.drop;
      c.dataset.drop = d.slice(0, -1).join(" ");
      const over = c.scrollWidth > c.clientWidth + 1;
      c.dataset.drop = was;
      return over;
    })()`),
          `${at}: no part dropped that fits`,
        );
      }
      await cmd("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }),
);
