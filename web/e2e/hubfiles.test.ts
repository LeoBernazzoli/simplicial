// End to end (paperboat-ui#129, #223): the well's Files key opens the hub tree over the bay (Simplicial has no Files
// panel), the run notch moves past it, Esc closes it; Ctrl Shift E opens it again, and a file another app opens (a .md,
// apps.toml `opens`) morphs the window into that app at the file. The real engine and page in a headless Chromium,
// driven over CDP; a stand-in CLI and a stand-in Malachite page. `npm run e2e` (SIMPLICIAL_BUILD=<engine build folder>).
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

test("the Files key opens the hub tree over the bay, past the run notch; a .md in it morphs into its app", {
  skip: missing,
  timeout: 180_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-hub-"));
  const folder = path.join(tmp, "lab"),
    profile = path.join(tmp, "profile"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
  fs.writeFileSync(
    path.join(folder, "loop.psf"),
    `${JSON.stringify({ paperboat: 1, station: { name: "scratchpad" }, flow: { nodes: [], edges: [] } }, null, 2)}\n`,
  );
  fs.writeFileSync(path.join(folder, "notes", "step.md"), "# Step\n");
  const malachite = http
    .createServer((_q, r) => r.end("<!doctype html><title>Malachite</title><p>Malachite</p>"))
    .listen(0, "127.0.0.1");
  await new Promise((r) => malachite.once("listening", r));
  const there = `http://127.0.0.1:${(malachite.address() as { port: number }).port}`;
  fs.writeFileSync(
    cli,
    `#!/bin/sh
case "$1 $2" in
  "app list") echo '[{"name":"malachite","label":"Malachite","installed":{},"opens":["md"]},{"name":"simplicial","label":"Simplicial","installed":{},"opens":["psf","pst"]}]' ;;
  "session list") echo '[]' ;;
  "app open") echo '{"url":"${there}"}' ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
  const env = { ...process.env, PAPERBOAT_HOME: path.join(tmp, "home"), PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: cli };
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
    const { cmd, run, until, key, mouse } = page;
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:loop.psf` });
    await until(
      "the flow to open",
      `(document.querySelector(".pg-flow .sum")?.textContent ?? "").startsWith("loop.psf")`,
      40000,
    );

    // the well's Files key: the tree over the bay, the hub's files in it, the focus on its open file
    await mouse(`document.querySelector(".ws-files")`);
    await until("the hub tree", `document.querySelector(".pages.bay > .hub-fly .files-tree")`);
    await until(
      "its files",
      `[...document.querySelectorAll(".hub-fly .file-row")].map((r) => r.textContent).join("|").includes("loop.psf")`,
    );
    assert.ok(
      await run<boolean>(
        `[...document.querySelectorAll(".hub-fly .file-row")].some((r) => r.textContent.includes("notes"))`,
      ),
    );
    await until(
      "the focus in the tree",
      `document.activeElement?.closest(".hub-fly") && document.activeElement.classList.contains("file-row")`,
    );
    assert.equal(await run<string>(`document.querySelector(".ws-files").getAttribute("aria-expanded")`), "true");
    // the run notch fits beside it, not under it
    // the tree from the bay's top to its foot; the run notch fits beside it, not under it, at a width where the notch's
    // own place (the bay's middle) is under the tree
    assert.ok(
      await run<boolean>(`(() => { const f = document.querySelector(".hub-fly").getBoundingClientRect(), b = document.querySelector(".pages.bay").getBoundingClientRect();
      return f.height > b.height - 80; })()`),
      "the tree is the bay's height",
    );
    await cmd("Emulation.setDeviceMetricsOverride", { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
    const clear = `(() => { const f = document.querySelector(".hub-fly").getBoundingClientRect(), n = document.querySelector(".notch-peek")?.getBoundingClientRect();
      return !!n && n.width > 0 && (n.left >= f.right || n.right <= f.left); })()`;
    await until("the notch past the tree", clear);

    // Esc closes it, the focus back on the Files key; the key again opens it, and a second press closes it
    await key("Escape", "Escape", 27);
    await until("the tree gone", `!document.querySelector(".hub-fly")`);
    await until("the focus on the Files key", `document.activeElement?.classList.contains("ws-files")`);
    await mouse(`document.querySelector(".ws-files")`);
    await until("the tree open", `document.querySelector(".hub-fly .file-row")`);
    await mouse(`document.querySelector(".ws-files")`);
    await until(
      "the tree closed by its key",
      `!document.querySelector(".hub-fly") && document.querySelector(".ws-files").getAttribute("aria-expanded") === "false"`,
    );
    await sleep(300);
    assert.ok(await run<boolean>(`!document.querySelector(".hub-fly")`), "it stays closed");
    await key("E", "KeyE", 69, 2 | 8);
    await until("the tree again", `document.querySelector(".hub-fly .file-row")`);

    // a .md: Malachite's (apps.toml opens), so the window morphs there, at the file, saying where it came from
    // folders start closed (a big hub draws only its top), but those holding the open file
    assert.ok(
      await run<boolean>(
        `![...document.querySelectorAll(".hub-fly .file-row")].some((r) => r.textContent.includes("step.md"))`,
      ),
      "notes/ starts closed",
    );
    await mouse(`[...document.querySelectorAll(".hub-fly .file-row")].find((r) => r.textContent.includes("notes"))`);
    await until(
      "the folder's file",
      `[...document.querySelectorAll(".hub-fly .file-row")].some((r) => r.textContent.includes("step.md"))`,
    );
    await mouse(`[...document.querySelectorAll(".hub-fly .file-row")].find((r) => r.textContent.includes("step.md"))`);
    await until(
      "Malachite's page",
      `location.href.startsWith(${JSON.stringify(`${there}/?open=notes%2Fstep.md&morph=malachite&back=`)})`,
      20000,
    );
    const back = JSON.parse(new URL(await run<string>("location.href")).searchParams.get("back")!);
    assert.equal(back.app, "simplicial");
    assert.equal(new URL(back.url).port, String(web));
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    malachite.close();
    spawnSync("pkill", ["-f", "--", `--user-data-dir=${profile}`]);
    await sleep(500);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
