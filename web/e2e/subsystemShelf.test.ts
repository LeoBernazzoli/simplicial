// End to end (paperboat#259, P7, #282): a package's subsystems on the block library's Subsystems shelf. The engine's
// `library install` (what `paperboat package install` runs for a subsystem-library add-on) keeps the package's .pss
// files; the library lists the package on its shelf, a card each under the package's name (mytools/tank), found by a
// search too; picking one places a copy of it on the Flow.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

const TANK = {
  paperboat: 1,
  kind: "subsystem",
  name: "tank",
  note: "A tank's level from its flows",
  flow: {
    nodes: [
      { id: "in1", type: "inport", pos: [0, 0] },
      { id: "k", type: "gain", pos: [120, 0], params: { k: 2 } },
      { id: "out1", type: "outport", pos: [240, 0] },
    ],
    edges: [
      { from: ["in1", "y"], to: ["k", "u"] },
      { from: ["k", "y"], to: ["out1", "u"] },
    ],
  },
};

test("a package's subsystems: on the Subsystems shelf under its name, found by a search, placed as a copy", {
  skip: missing,
  timeout: 180_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-shelf-"));
  const folder = path.join(tmp, "flows"),
    profile = path.join(tmp, "profile"),
    addon = path.join(tmp, "mytools", "subsystem-library");
  fs.mkdirSync(folder);
  fs.mkdirSync(addon, { recursive: true });
  fs.writeFileSync(
    path.join(folder, "plant.psf"),
    JSON.stringify({ paperboat: 1, station: { name: "scratchpad" }, flow: { nodes: [], edges: [] } }),
  );
  fs.writeFileSync(path.join(addon, "tank.pss"), JSON.stringify(TANK));
  const env = {
    ...process.env,
    PAPERBOAT_HOME: path.join(tmp, "home"),
    PAPERBOAT_ROOT: ROOT,
    PAPERBOAT_BIN: "/bin/false",
  };
  const installed = spawnSync(ENGINE, ["library", "install", "mytools", "--path", addon], { env, encoding: "utf8" });
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(installed.stdout, "installed mytools: 1 subsystem on the library shelf (mytools/…)\n");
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
    const { cmd, run, until, click, key } = page;
    const flowHead = `document.querySelector(".pg-flow .sum")?.textContent ?? ""`;
    const library = `document.querySelector(".block-library")`;
    const cards = `[...document.querySelectorAll(".lib-cards .tk-block b")].map((b) => b.textContent)`;
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:plant.psf` });
    await until(
      "the flow to open",
      `(${flowHead}).startsWith("plant.psf") && (${flowHead}).includes("0 blocks")`,
      40000,
    );

    // the shelf: the package, its subsystem a card under its name
    await click(".pg-flow .key", "Add block");
    await until(
      "the Subsystems shelf",
      `document.querySelector('.lib-nav [role=group][aria-label="Subsystems"] .tk-row[data-toolkit="mytools"]')`,
      20000,
    );
    await click('.lib-nav .tk-row[data-toolkit="mytools"]');
    await until("its card alone", `JSON.stringify(${cards}) === '["mytools/tank"]'`);
    assert.match(
      await run<string>(`document.querySelector(".lib-cards .tk-block").textContent`),
      /A tank's level from its flows/,
    );

    // found by a search, among the blocks; Enter places a copy, and the library closes
    await run(`document.querySelector('.lib-nav .tk-row[data-toolkit="All"], .lib-nav .tk-row')?.click()`);
    await run(`document.querySelector('.block-library input')?.focus()`);
    await cmd("Input.insertText", { text: "tank" });
    await until(
      "tank first",
      `document.querySelector(".tk-block[aria-selected=true] b")?.textContent === "mytools/tank"`,
    );
    await key("Enter", "Enter", 13);
    await until(
      "placed, the library closed",
      `!${library} && document.body.textContent.includes("Placed a copy of mytools/tank")`,
    );
    assert.ok(await run<boolean>(`document.body.textContent.includes("From the package mytools: a copy")`));
    await until("its inside on the Flow", `(${flowHead}).includes("1 block")`);
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    spawnSync("pkill", ["-f", "--", `--user-data-dir=${profile}`]);
    await sleep(500);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
