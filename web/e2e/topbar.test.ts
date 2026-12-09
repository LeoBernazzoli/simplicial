// End to end: the bar in a narrow window (the owner's choice 2026-12-08, option B, icons only; the kit's useBarFit after
// the bar's own steps). At 720 and 560 px, in a Paperboat window (its window keys), every key of the bar is inside
// it and the bar never takes the page past the window; the menus are one Menu key that Alt opens, and an icon-only key
// names itself in the kit's tooltip. At 1440 px the full bar. SIMPLICIAL_E2E_SHOTS=<folder>: the bar at each width.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

const WINDOW = `window.paperboatWindow = { platform: "linux", minimize() {}, toggleMaximize() {}, close() {}, setZoom() {}, onMaximized(fn) { fn(false); return () => {}; } };`;

/** The bar's keys in view past its inner edge or the window's (the window keys over their room); how far the bar takes the page past the window. */
const MEASURE = `(() => {
  const bar = document.querySelector(".win > .bar"), r = bar.getBoundingClientRect(), s = getComputedStyle(bar);
  const edge = Math.min(r.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight), innerWidth) + 0.5;
  const keys = [...bar.querySelectorAll("button, .window-keys-room"), ...document.querySelectorAll(".window-keys button")].filter((k) => k.checkVisibility());
  const past = keys.filter((k) => k.getBoundingClientRect().right > edge).map((k) => k.getAttribute("aria-label") || k.textContent.trim() || k.className);
  const parts = [...bar.querySelectorAll(":scope > *, :scope > .bend > *")].map((e) => e.getBoundingClientRect().right);
  return { past, over: Math.max(0, bar.scrollWidth - bar.clientWidth, Math.ceil(Math.max(r.right, ...parts) - document.documentElement.clientWidth)), fit: bar.dataset.fit ?? "" };
})()`;

test("narrow windows: the bar's keys show their icons only and every one is in the bar, at 720 and 560 px", {
  skip: missing,
  timeout: 180_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-topbar-"));
  const folder = path.join(tmp, "pendulum"),
    profile = path.join(tmp, "profile"),
    home = path.join(tmp, "home");
  fs.mkdirSync(home);
  fs.mkdirSync(folder);
  fs.writeFileSync(
    path.join(folder, "pendulum.psf"),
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
    const { cmd, run, until, key } = page;
    await cmd("Page.addScriptToEvaluateOnNewDocument", { source: WINDOW });
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(`http://127.0.0.1:${web}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
    const size = async (width: number) => {
      await cmd("Emulation.setDeviceMetricsOverride", { width, height: 640, deviceScaleFactor: 1, mobile: false });
      await sleep(900);
    };
    const shot = async (name: string, width: number, height = 60) => {
      if (!process.env.SIMPLICIAL_E2E_SHOTS) return;
      const s = (await cmd("Page.captureScreenshot", { clip: { x: 0, y: 0, width, height, scale: 1 } })) as {
        result?: { data?: string };
      };
      fs.writeFileSync(
        path.join(process.env.SIMPLICIAL_E2E_SHOTS, `simplicial-topbar-${name}.png`),
        Buffer.from(s.result!.data!, "base64"),
      );
    };
    const measure = () => run<{ past: string[]; over: number; fit: string }>(MEASURE);

    await size(1440);
    await cmd("Page.navigate", {
      url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}&open=:pendulum.psf`,
    });
    await until(
      "the flow and the window keys",
      `document.querySelector(".pg-flow .sum")?.textContent.startsWith("pendulum.psf") && document.querySelector(".window-keys") && document.querySelector(".ws-well")`,
      40000,
    );
    await run("document.fonts.ready.then(() => true)");
    await sleep(3000); // every transition done: the PR's wide screenshots compare pixel for pixel
    await shot("1440", 1440);
    assert.deepEqual(await measure(), { past: [], over: 0, fit: "" }, "at 1440 the full bar");

    // 560 px is its least width (the owner, 2026-12-08): a Paperboat window is never under 960 px of page, so less is a browser tab
    for (const width of [720, 560]) {
      await size(width);
      await shot(`${width}`, width);
      const m = await measure();
      assert.deepEqual(m.past, [], `at ${width} every key is inside the bar (${m.fit})`);
      assert.equal(m.over, 0, `at ${width} the bar takes the page no wider than the window`);
    }

    // the page rail, a tab bar under the pages below 860 px: its tabs in the middle of the window
    await size(720);
    assert.ok(
      await run<boolean>(`(() => { const r = [...document.querySelectorAll(".page-rail-item")].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
      return Math.abs((Math.min(...r.map((b) => b.left)) + Math.max(...r.map((b) => b.right))) / 2 - document.documentElement.clientWidth / 2) <= 1; })()`),
      "the rail's tabs centred",
    );

    // the tooltips: the Console key's name and keys, no native title; the well names its folder
    assert.match(await run<string>(`document.querySelector(".win > .bar").dataset.fit`), /\bicons\b/);
    const hover = async (sel: string) => {
      const at = await run<[number, number]>(
        `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
      );
      await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
      await sleep(900);
    };
    await hover(".bar-key[aria-pressed]");
    assert.equal(
      await run(`document.querySelector(".bar-tip")?.textContent ?? null`),
      "ConsoleCtrl `",
      "the Console key's tooltip",
    );
    assert.equal(
      await run(`document.querySelector(".bar-key[aria-pressed]").hasAttribute("title")`),
      false,
      "no native title beside it",
    );
    await sleep(400); // its fade in
    await shot("720-tip", 720, 110);
    await hover(".ws-well");
    assert.match(await run<string>(`document.querySelector(".bar-tip")?.textContent ?? ""`), /^Folder: pendulum/);
    await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 300, y: 400 });

    // the menus are one Menu key; Alt opens it
    await run(`document.querySelector(".pg-flow")?.focus?.(), true`);
    await cmd("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18 });
    await cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18 });
    await until("the Menu key's menu", `document.querySelector('.pop-float .menu[aria-label="Menu"]')`, 3000);
    await key("Escape", "Escape", 27);

    // wide again: the full bar, the view switch's names
    await size(1440);
    assert.deepEqual(await measure(), { past: [], over: 0, fit: "" });
    assert.equal(
      await run(
        `[...document.querySelectorAll(".modes .bar-label")].filter((n) => n.getBoundingClientRect().width > 1).map((n) => n.textContent).join(" ")`,
      ),
      "Navigator Commander Lookout",
    );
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
