// End to end (#261): a station started on a format 1 flow file (`paperboat open f.psf`: the station gets `--psf`, the
// page only `?station=`). The page opens the file on the station's starter as File › Open does: the spring's x0 = 2
// override is on the Station and in the run (a Display on x shows about 2, not the starter's 1), and it says it opened.
// The station started again (a toolkit install restarts it, --psf kept) sends the file again: the page, reconnected,
// doesn't open it again over what the user did since, and keeps its flow and its Station: x0 = 2 is still in the run (#298).
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, BUILD, connect, ENGINE, missing, port, ROOT, sleep } from "./harness.ts";

const SOLVER = path.join(BUILD, "tests/paperboat_solver_station");
const skip = missing || (!fs.existsSync(SOLVER) && "no solver station (PAPERBOAT_BUILD_TESTS)");

test("a station started on a format 1 flow file opens it with its overrides applied", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-served-"));
  const folder = path.join(tmp, "flows"),
    profile = path.join(tmp, "profile");
  fs.mkdirSync(folder);
  const file = path.join(folder, "pulled.psf");
  fs.writeFileSync(
    file,
    `${JSON.stringify(
      {
        paperboat: 1,
        station: { name: "solver-station" },
        overrides: { objects: { "spring-1": { props: { x0: 2 } } } },
        flow: {
          nodes: [
            { id: "spring-1", type: "spring", pos: [0, 0] },
            { id: "d1", type: "display", params: {}, pos: [300, 0] },
          ],
          edges: [{ from: ["spring-1", "x"], to: ["d1", "in"] }],
        },
        run: { duration: 0.01 },
      },
      null,
      2,
    )}\n`,
  );
  const env = {
    ...process.env,
    PAPERBOAT_HOME: path.join(tmp, "home"),
    PAPERBOAT_ROOT: ROOT,
    PAPERBOAT_BIN: "/bin/false",
  };
  const [station, web, debug] = [port(), port(), port()];
  // again: as station.restart starts it again, the same server (its id kept, #395), so the page carries on with it
  const start = (again?: string) =>
    spawn(SOLVER, ["--port", String(station), "--psf", file], {
      cwd: folder,
      env: again ? { ...env, PAPERBOAT_SERVER_ID: again } : env,
      stdio: "ignore",
    });
  const kids: ChildProcess[] = [
    start(),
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
    const { cmd, run, until, key } = page;
    const flowHead = `document.querySelector(".pg-flow .sum")?.textContent ?? ""`;
    const display = `document.querySelector(".display output")?.textContent.trim() ?? ""`;
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}` });
    await until("the file's flow", `(${flowHead}).includes("2 blocks")`, 40000);
    await until(
      "the word it opened",
      `[...document.querySelectorAll(".toast, [role=status]")].some((t) => t.textContent.includes("Opened pulled"))`,
    );
    await key("r", "KeyR", 82, 2); // Ctrl R
    await until(
      "the run to end",
      `document.querySelector(".run-status.status-done, .run-status.status-failed")`,
      40000,
    );
    assert.equal(await run<boolean>(`!!document.querySelector(".run-status.status-done")`), true);
    await until("the Display", `(${display}) !== ""`);
    const x = Number((await run<string>(display)).replace("−", "-"));
    assert.ok(x > 1.9 && x <= 2, `x = ${x}: the override x0 = 2 is in the run`);

    // the station started again: the page reconnects, runs on it, and never says it opened the file again
    await run(`(() => { window.__opened = 0; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
      if (n.textContent?.includes("Opened pulled")) window.__opened++; }))).observe(document.body, { childList: true, subtree: true }); })()`);
    const first = kids[0];
    const id = (await fetch(`http://127.0.0.1:${station}/`)).headers.get("X-Paperboat-Server") ?? undefined;
    assert.ok(id, "the station says who it is");
    first.kill();
    await new Promise((r) => first.once("exit", r));
    await until("the station gone", `!document.querySelector(".run-status.status-done")`, 20000).catch(() => {});
    kids.push(start(id));
    await sleep(3000);
    await until("the page back on the station", `(${flowHead}).includes("2 blocks")`, 40000);
    await key("r", "KeyR", 82, 2);
    await until(
      "a run on it to end",
      `document.querySelector(".run-status.status-done, .run-status.status-failed")`,
      40000,
    );
    await sleep(1000);
    assert.equal(await run<number>("window.__opened"), 0, "the file was opened again over the page's flow");
    // and the page kept its flow (the file's Display, not the starter's Scope) and its Station, the file's x0 = 2 with
    // it, rather than the restarted station's starter (#298)
    assert.equal(
      await run<boolean>(`!!document.querySelector(".run-status.status-done")`),
      true,
      "the run after the restart",
    );
    await until("the Display after the restart", `(${display}) !== ""`);
    const after = Number((await run<string>(display)).replace("−", "-"));
    assert.ok(after > 1.9 && after <= 2, `x = ${after} after the restart: the page's Station (x0 = 2) is kept`);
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
