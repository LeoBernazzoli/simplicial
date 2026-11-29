// End to end: Choose a station when Simplicial starts with no file (#88). The page then tries its own host, the page's
// server, which takes Julix's WebSocket (#84) but isn't a station: it closes the page's, and the page asks. Picking a
// station from the list opens it, and so does Open .pst… on a station package. A window opened on a .psf goes to the
// flow's station and never asks.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

/** A port the picker looks on (51301–51312) that nothing listens on: the owner's scratchpad may hold 51301. */
async function pickerPort() {
  for (let p = 51312; p > 51301; p--) {
    const free = await new Promise<boolean>((ok) => {
      const s = net.createServer().once("error", () => ok(false)).listen(p, "127.0.0.1", () => s.close(() => ok(true)));
    });
    if (free) return p;
  }
  throw new Error("no free port in 51302–51312");
}

async function start(t: string) {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), `simplicial-e2e-${t}-`));
  const folder = path.join(tmp, "flows"), profile = path.join(tmp, "profile");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "one.psf"), `${JSON.stringify({
    paperboat: 1, station: { name: "scratchpad" },
    flow: { nodes: [{ id: "c1", type: "constant", params: {}, pos: [0, 0] }], edges: [] },
  }, null, 2)}\n`);
  // HOME too: a .pst the page starts unpacks into ~/.paperboat/stations
  const env = { ...process.env, HOME: path.join(tmp, "home"), PAPERBOAT_HOME: path.join(tmp, "home"), PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: "/bin/false" };
  const [station, web, debug] = [await pickerPort(), port(), port()];
  const kids: ChildProcess[] = [
    spawn(STATION, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
    spawn(ENGINE, ["web", "start", "--port", String(web), "--host", "127.0.0.1", "--folder", folder], { cwd: folder, env, stdio: "ignore" }),
  ];
  const [bin, pre] = browser()!;
  const flatpak = bin === "flatpak" ? [`--filesystem=${tmp}`] : [];
  kids.push(spawn(bin, [...pre.slice(0, 1), ...flatpak, ...pre.slice(1), "--headless=new", "--disable-gpu", ...(process.env.CI ? ["--no-sandbox"] : []), `--remote-debugging-port=${debug}`,
    `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" }));
  const stop = async (page?: Awaited<ReturnType<typeof connect>>) => {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();
    spawnSync("pkill", ["-f", "--", `--user-data-dir=${profile}`]);
    spawnSync("pkill", ["-f", "--", `start ${folder}/`]);  // a station the page started (Open .pst…), and its host
    for (let i = 0; i < 40 && spawnSync("pgrep", ["-f", "--", `${tmp}/home/.paperboat/stations/`]).status === 0; i++) await sleep(250);
    spawnSync("pkill", ["-9", "-f", "--", `${tmp}/home/.paperboat/stations/`]);
    await sleep(500);
    // a station stopped leaves its record: ours, and one the page started from the test's folder
    for (const f of fs.readdirSync(RECORDS)) {
      const at = path.join(RECORDS, f);
      try { if (f === `station-${station}.json` || JSON.parse(fs.readFileSync(at, "utf8")).cwd?.startsWith(tmp)) fs.rmSync(at, { force: true }); } catch { /* not ours */ }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  let page;
  try { page = await connect(debug); } catch (e) { await stop(); throw e; }
  const base = `http://127.0.0.1:${web}`;
  for (let i = 0; i < 80; i++) { try { await fetch(`${base}/`); break; } catch { await sleep(250); } }
  return { page, base, station, folder, env, stop: () => stop(page) };
}

const RECORDS = path.join(process.platform === "win32" ? os.tmpdir() : "/tmp", "paperboat-runtime");
const picker = `[...document.querySelectorAll("[role=dialog], dialog")].find((d) => d.textContent.includes("Choose a station"))`;

test("with no file, Choose a station shows, and picking one opens it", { skip: missing, timeout: 120_000 }, async () => {
  const { page, base, station, stop } = await start("picker");
  try {
    const { cmd, run, until } = page;
    // as `paperboat app open simplicial` and the Launcher's Open: the page's server's address, nothing more
    await cmd("Page.navigate", { url: `${base}/` });
    await until("Choose a station", picker, 20000);
    const row = `.stations-row .stations-url`;
    await until("our station in the list", `[...document.querySelectorAll("${row}")].some((e) => e.textContent === "localhost:${station}")`, 20000);
    await run(`[...document.querySelectorAll(".stations-row")].find((b) => b.textContent.includes("localhost:${station}")).click()`);
    await until("the station to open", `location.search.includes("station=ws") && !document.querySelector(".splash") && !(${picker})`, 30000);
    assert.equal(new URLSearchParams(await run<string>("location.search")).get("station"), `ws://localhost:${station}`);
  } finally { await stop(); }
});

test("opening a .psf goes to its flow and never asks for a station", { skip: missing, timeout: 120_000 }, async () => {
  const { page, base, station, stop } = await start("psf");
  try {
    const { cmd, run, until } = page;
    const flowHead = `document.querySelector(".pg-flow .sum")?.textContent ?? ""`;
    // watch the whole way in: the picker never shows, not even for a frame
    await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `addEventListener("DOMContentLoaded", () => new MutationObserver(() => {
      if (${picker}) sessionStorage.setItem("asked", "1"); }).observe(document.body, { childList: true, subtree: true }))` });
    // where opening a .psf lands (switchTo, after the flow's station is found): its station and the file. Not ?open= alone:
    // the find by name would take whatever scratchpad runs on this machine first, the owner's too
    await cmd("Page.navigate", { url: `${base}/?station=ws://localhost:${station}&open=:one.psf` });
    await until("the flow to open", `(${flowHead}).startsWith("one.psf")`, 40000);
    await sleep(1500);
    assert.equal(await run<boolean>(`!!sessionStorage.getItem("asked") || !!(${picker})`), false, "no Choose a station");
    assert.equal(new URLSearchParams(await run<string>("location.search")).get("station"), `ws://localhost:${station}`, "on the flow's station");
  } finally { await stop(); }
});

// A python station's runtime comes from paperboatd (as remote_test.cpp's): none on CI's runners.
const daemon = !!process.env.PAPERBOATD || (process.env.PATH ?? "").split(path.delimiter).some((d) => fs.existsSync(path.join(d, "paperboatd")));

test("with no file, Open .pst… on a station package opens its station", { skip: missing || (!daemon && "no paperboatd: install Paperboat or set PAPERBOATD"), timeout: 240_000 }, async () => {
  const { page, base, folder, env, stop } = await start("pst");
  try {
    const { cmd, run, until, click, key } = page;
    // a .pst as Articula's Export station… makes one: the remote test station (python), packed
    const pst = path.join(folder, "remote-python-0.1.0.pst");
    const packed = spawnSync(ENGINE, ["pack", path.join(ROOT, "engine/tests/remote-stations/python")], { cwd: folder, env, encoding: "utf8" });
    assert.ok(fs.existsSync(pst), `pack: ${packed.stdout}${packed.stderr}`);
    await cmd("Page.navigate", { url: `${base}/` });
    await until("Choose a station", picker, 20000);
    await click(".stations-window .key", "Open .pst");
    // no hub and no Paperboat window here: the path typed
    await until("the path to type", `document.querySelector('input[aria-label$="path"]')`);
    await run(`document.querySelector('input[aria-label$="path"]').select()`);
    await cmd("Input.insertText", { text: pst });
    await key("Enter", "Enter", 13);
    await until("the station to open", `location.search.includes("station=ws") && !document.querySelector(".splash") && !(${picker})`, 180000);
    await until("remote-python's hello", `document.body.innerText.includes("remote-python")`, 20000);
    // and the picker lists it next time, as a .pst opened lately
    await cmd("Page.navigate", { url: `${base}/` });
    await until("Choose a station again", picker, 20000);
    await until("the recent .pst", `[...document.querySelectorAll(".stations-row")].some((b) => b.title === ${JSON.stringify(pst)})`, 10000);
  } finally { await stop(); }
});
