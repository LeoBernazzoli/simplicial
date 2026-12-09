// End to end: focus mode (paperboat-ui#67). With the focus on the Flow's canvas, Ctrl Shift F collapses every drawer
// of every view mode (Navigator's Variables, Commander's Board drawer) while the page rail and the bar stay, View ›
// Focus mode is checked, and the key does nothing else: the canvas never gets it (no block added, none removed), no
// command sends the station or the page server anything, no menu, dialog or search opens; a mode switched to is
// focused too. The same key opens them all again as they were, every panel at the same place and size.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

type Box = { name: string; cls: string; x: number; y: number; w: number; h: number };
const BOXES = `[...document.querySelectorAll(".panel, .page-rail, .bay")].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect();
  return { name: e.getAttribute("aria-label") ?? e.className, cls: e.className, x: r.x, y: r.y, w: r.width, h: r.height }; })`;
const CTRL = 2,
  SHIFT = 8,
  ALT = 1;

test("Ctrl Shift F on the canvas: every drawer collapses, in every view mode, and comes back as it was", {
  skip: missing,
  timeout: 180_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-focus-"));
  const folder = path.join(tmp, "work"),
    profile = path.join(tmp, "profile"),
    home = path.join(tmp, "home");
  fs.mkdirSync(home);
  fs.mkdirSync(folder);
  fs.writeFileSync(
    path.join(folder, "one.psf"),
    `${JSON.stringify({ paperboat: 1, station: { name: "scratchpad" }, flow: { nodes: [], edges: [] } })}\n`,
  );
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ version: 1, theme: "light", scale: 1 }));
  const env = { ...process.env, HOME: home, PAPERBOAT_HOME: home, PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: "/bin/false" };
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
    const { run, until, key, mouse, click } = page;
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    await page.cmd("Page.navigate", {
      url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:one.psf`,
    });
    await until(
      "the flow",
      `document.querySelector(".pg-flow .sum")?.textContent.startsWith("one.psf") && document.querySelector(".react-flow__pane")`,
      40000,
    );
    const mode = () => run<string>(`document.querySelector(".win").dataset.mode`);
    const boxes = () => run<Box[]>(BOXES);
    const at = (bs: Box[], n: string) => bs.find((b) => b.name === n)!;
    const hidden = (bs: Box[], n: string) => /\bhidden\b/.test(at(bs, n)?.cls ?? "");
    const blocks = () => run<number>(`document.querySelectorAll(".react-flow__node").length`);
    const focusChecked = async () => {
      await click(".menu-title", "View");
      await until(
        "the View menu",
        `[...document.querySelectorAll('[role="menuitemcheckbox"]')].some((i) => i.textContent.includes("Focus mode"))`,
      );
      const c = await run<string>(
        `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find((i) => i.textContent.includes("Focus mode")).getAttribute("aria-checked")`,
      );
      await key("Escape", "Escape", 27);
      return c === "true";
    };
    assert.equal(await mode(), "navigator");
    await sleep(900); // the drawers' slide
    const before = await boxes(),
      n = await blocks();
    assert.ok(!hidden(before, "Variables"), "the Variables open to start");
    assert.ok(!(await focusChecked()));

    // every command the page sends, whatever sent it: the station's messages and the page server's writes
    await run(`(() => { window.sent = []; const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (d) { window.sent.push("ws " + (String(d).match(/"type":"([^"]*)"/)?.[1] ?? String(d).slice(0, 60))); return send.call(this, d); };
      const f = window.fetch; window.fetch = (u, o) => { if (o?.method && o.method !== "GET") window.sent.push(o.method + " " + u); return f(u, o); }; })()`);
    // on the canvas, as a person: its pane pressed, then the key
    await mouse(`document.querySelector(".react-flow__pane")`);
    await sleep(300);
    await run(`window.sent.length = 0`);
    await key("F", "KeyF", 70, CTRL | SHIFT);
    await sleep(900);
    assert.deepEqual(await run<string[]>(`window.sent`), [], "no command sent anything");
    assert.equal(
      await run<number>(`document.querySelectorAll('[role="dialog"], [role="menu"], .cm-search').length`),
      0,
      "no dialog, menu or search",
    );
    const on = await boxes();
    assert.ok(hidden(on, "Variables") && at(on, "Variables").w <= 40, "the Variables collapsed to their slim bar");
    assert.ok(
      await run<boolean>(
        `document.querySelector(".page-rail:not(.aside)")?.getBoundingClientRect().width > 40 && !!document.querySelector(".frame > .bar .menu-title")`,
      ),
      "the page rail and the bar stay",
    );
    assert.equal(await blocks(), n, "the canvas never got the key");
    assert.ok(await focusChecked(), "View › Focus mode checked");

    // Commander (Alt M): focused too, its Board drawer collapsed
    await key("m", "KeyM", 77, ALT);
    await until("Commander", `document.querySelector(".win").dataset.mode === "commander"`);
    await sleep(900);
    assert.ok(hidden(await boxes(), "Board"), "Commander's Board drawer collapsed");
    assert.ok(await focusChecked());
    await key("m", "KeyM", 77, ALT);
    await key("m", "KeyM", 77, ALT);
    await until("Navigator again", `document.querySelector(".win").dataset.mode === "navigator"`);

    // the same key: as it was, in Navigator and in Commander
    await mouse(`document.querySelector(".react-flow__pane")`);
    await key("F", "KeyF", 70, CTRL | SHIFT);
    await sleep(900);
    const after = await boxes();
    assert.deepEqual(
      after.map((b) => [b.name, b.cls]),
      before.map((b) => [b.name, b.cls]),
    );
    for (const [i, b] of before.entries())
      for (const k of ["x", "y", "w", "h"] as const)
        assert.ok(Math.abs(after[i][k] - b[k]) < 0.5, `${b.name} ${k}: ${b[k]} → ${after[i][k]}`);
    assert.ok(!(await focusChecked()));
    await key("m", "KeyM", 77, ALT);
    await until("Commander", `document.querySelector(".win").dataset.mode === "commander"`);
    await sleep(900);
    assert.ok(!hidden(await boxes(), "Board"), "Commander's Board drawer open again");
    assert.equal(await blocks(), n);
    assert.deepEqual(page.errors, []);
  } finally {
    page?.close();
    for (const k of kids) k.kill("SIGKILL");
    await sleep(300);
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      console.error(`left ${tmp}: ${e}`);
    }
  }
});
