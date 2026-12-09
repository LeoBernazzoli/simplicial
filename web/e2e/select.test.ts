// End to end: every dropdown on the page is the kit Select (a well, a chevron, the kit Menu), Simplicial's own and
// the kit's parts alike. The whole page is searched for a native <select> in each state that shows a dropdown: the run
// notch, a block card's enum and variable params (the kit's ParamRow), the Scope's trigger, Run settings, a variable's
// type and an enum variable's value. A native one read as a text field in its well (the 'at max' pacing field).
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

/** "" when the page has no native select and every kit Select shows its chevron (unless read-only); else what is wrong. */
const SELECTS = `(() => {
  const bad = [...document.querySelectorAll("select")].map((s) => "a native select: " + (s.getAttribute("aria-label") || s.outerHTML.slice(0, 80)));
  for (const b of document.querySelectorAll("button.select"))
    if (!b.classList.contains("well") || (!b.classList.contains("read-only") && !b.querySelector(".chev"))) bad.push("an unstyled Select: " + b.getAttribute("aria-label"));
  return bad.join("; ");
})()`;

test("no native or unstyled select anywhere on the page: dock, block params, Scope trigger, Run settings, Variables", {
  skip: missing,
  timeout: 180_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-select-"));
  const folder = path.join(tmp, "flows"),
    profile = path.join(tmp, "profile");
  fs.mkdirSync(folder);
  fs.writeFileSync(
    path.join(folder, "pick.psf"),
    JSON.stringify({
      paperboat: 1,
      station: { name: "scratchpad" },
      flow: {
        nodes: [
          { id: "sine", type: "sine", pos: [0, 0] },
          { id: "scope", type: "scope", pos: [300, 0] },
          { id: "cmp", type: "compare", pos: [0, 200] },
          { id: "v1", type: "variable", params: { name: "mode" }, pos: [300, 200] },
        ],
        edges: [
          { from: ["sine", "y"], to: ["scope", "a"] },
          { from: ["sine", "y"], to: ["cmp", "a"] },
          { from: ["sine", "y"], to: ["cmp", "b"] },
        ],
      },
      variables: [{ name: "mode", type: "enum", options: ["slow", "fast"], value: "slow" }],
      run: { duration: 1 },
    }),
  );
  const env = {
    ...process.env,
    PAPERBOAT_HOME: path.join(tmp, "home"),
    PAPERBOAT_ROOT: ROOT,
    PAPERBOAT_BIN: "/bin/false",
  };
  const [station, web, debug] = [port(), port(), port()];
  const kids: ChildProcess[] = [
    spawn(STATION, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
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
    const { cmd, run, until, click, key, mouse } = page;
    let shots = 0;
    const clean = async (where: string, kit: string) => {
      await until(where, kit);
      assert.equal(await run<string>(SELECTS), "", where);
      if (!process.env.SIMPLICIAL_E2E_SHOTS) return; // SIMPLICIAL_E2E_SHOTS=<folder>: a picture of each state
      const { result } = (await cmd("Page.captureScreenshot", { format: "png" })) as { result?: { data?: string } };
      fs.mkdirSync(process.env.SIMPLICIAL_E2E_SHOTS, { recursive: true });
      fs.writeFileSync(
        path.join(process.env.SIMPLICIAL_E2E_SHOTS, `select-${++shots}.png`),
        Buffer.from(result?.data ?? "", "base64"),
      );
    };
    const plate = (id: string) => `document.querySelector('.react-flow__node[data-id="${id}"] .plate')`;
    const param = (id: string, name: string) =>
      `document.querySelector('.react-flow__node[data-id="${id}"] button.select[aria-label="${name}"]')`;
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:pick.psf` });
    await until("the flow", `document.querySelector(".pg-flow .sum")?.textContent.startsWith("pick.psf")`, 40000);
    await key("2", "Digit2", 50, 1); // Alt 2: the Flow

    await key(".", "Period", 190, 2); // Ctrl .: the run notch opens, its focus in
    await clean(
      "the run notch's speed",
      `document.querySelector('.notch[data-open] .notch-full button.select[aria-label="Speed"]')`,
    );
    await mouse(plate("cmp"), 2);
    await clean("Compare's op", param("cmp", "op"));
    await mouse(param("cmp", "op"));
    await clean("Compare's op, open", `document.querySelector(".select-menu")`);
    // the keys are the dropdown's (paperboat-ui#100): ↓ in its menu, then Delete on its well, never move or delete the block
    const where = `document.querySelector('.react-flow__node[data-id="cmp"]').style.transform`;
    const before = await run<string>(where);
    await key("ArrowDown", "ArrowDown", 40);
    await key("ArrowDown", "ArrowDown", 40);
    await key("Escape", "Escape", 27); // the menu closes; focus is back on the well
    await until("the menu closed", `!document.querySelector(".select-menu")`);
    await key("Delete", "Delete", 46);
    await sleep(300);
    assert.equal(await run<string>(where), before, "arrows in the op menu moved the Compare");
    assert.match(
      await run<string>(`document.querySelector(".pg-flow .sum").textContent`),
      /4 blocks/,
      "Delete on the op well deleted the Compare",
    );
    await key("Escape", "Escape", 27);
    await mouse(plate("v1"), 2);
    await clean("the Variable block's variable", param("v1", "name"));
    await key("Escape", "Escape", 27);

    await click(".notch-full .key", "Run");
    await until("the run done", `document.querySelector('.run-state[data-status="done"]')`, 30000);
    await key("3", "Digit3", 51, 1); // Alt 3: the Board
    await until(
      "the Board in view",
      `!document.querySelector(".pg-board").inert && document.querySelector(".pg-board").getBoundingClientRect().top < 200`,
    );
    await sleep(700); // the page's slide
    await mouse(`document.querySelector('.pg-board .scope button[aria-label="More"]')`); // a small Scope: trigger is under More
    await until("More", `[...document.querySelectorAll(".scope-pop .opt")].find((b) => b.textContent === "trigger")`);
    await mouse(`[...document.querySelectorAll(".scope-pop .opt")].find((b) => b.textContent === "trigger")`);
    await clean("the Scope's trigger source", `document.querySelector('button.select[aria-label="Trigger source"]')`);
    await key("Escape", "Escape", 27);

    await click(".menubar .menu-title", "Run");
    await click(".menu .menu-item", "Run settings");
    await clean(
      "Run settings",
      `document.querySelector('.run-settings button.select[aria-label="Solver"]') && document.querySelector('.run-settings button.select[aria-label="Speed"]')`,
    );
    await key("Escape", "Escape", 27);

    await mouse(`[...document.querySelectorAll(".var-row-head")].find((h) => h.textContent.includes("mode"))`);
    await clean(
      "a variable's type and an enum's value",
      `document.querySelector('button.select[aria-label="Type"]') && document.querySelector('button.select[aria-label="mode value"]')`,
    );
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
