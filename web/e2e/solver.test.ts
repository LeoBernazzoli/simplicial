// End to end: the run's solver reaches the trace. The solver station (engine/tests/solver-station: a spring that is a
// Model, on a Scope) runs on RK45; a loose relative tolerance and a tight one draw different traces, and the same
// tolerance twice draws the same one. SIMPLICIAL_E2E_SHOTS=<folder> keeps a screenshot of each.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, BUILD, connect, ENGINE, missing, port, ROOT, sleep } from "./harness.ts";

const SOLVER = path.join(BUILD, "tests/paperboat_solver_station");

test("changing rtol changes the plotted trace", { skip: missing || (!fs.existsSync(SOLVER) && "no solver station (PAPERBOAT_BUILD_TESTS)"), timeout: 180_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-solver-"));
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
    const { cmd, run, until, click, key } = page;
    const shots = process.env.SIMPLICIAL_E2E_SHOTS;
    const shot = async (name: string) => {
      if (!shots) return;
      const { result } = await cmd("Page.captureScreenshot", { format: "png" }) as { result?: { data?: string } };
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(result?.data ?? "", "base64"));
    };
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${web}/`); break; } catch { await sleep(250); } }
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}` });
    await until("the station's starter", `document.querySelector('.dock .key:not([disabled])')?.textContent.includes("Run")`, 40000);
    await key("3", "Digit3", 51, 1);  // Alt 3: the Board
    await until("the Scope", `document.querySelector(".pg-board .scope")`);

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
      await click(".dock .key", "Run");
      await until("the run done", `document.querySelector(".dock .run-status.status-done")`, 60000);
      // the Scope redraws on the next frames: wait until its picture stops changing
      let last = "", same = 0;
      for (let i = 0; i < 100 && same < 4; i++) {
        await sleep(100);
        const now = await run<string>(`document.querySelector(".pg-board .scope canvas").toDataURL()`);
        same = now === last ? same + 1 : 0;
        last = now;
      }
      await shot(`rtol-${value}`);
      return last;
    };
    const loose = await runAt("0.01");
    const tight = await runAt("1e-9");
    assert.notEqual(loose, tight, "a tight tolerance draws another trace than a loose one");
    assert.equal(await runAt("0.01"), loose, "the same tolerance draws the same trace");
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
});
