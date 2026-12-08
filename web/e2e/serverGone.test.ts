// End to end (#395, QA of paperboat 0.5.0 U2): a window whose session stopped, and another session took its ports: its
// page server's and its station's, another Paperboat home's. The window doesn't carry on with them: it says Simplicial
// stopped, with Reload, and what it asks of the page server now is refused there (409). Run it in a private network
// namespace to use the real ports as the reviewer did (`unshare -rn`); here they are the harness's.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browser, connect, ENGINE, missing, port, ROOT, sleep, STATION } from "./harness.ts";

test("a window whose session stopped doesn't carry on with another home's server and station", { skip: missing, timeout: 180_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.SIMPLICIAL_E2E_TMP ?? os.tmpdir(), "simplicial-e2e-gone-"));
  const profile = path.join(tmp, "profile");
  const [station, web, debug] = [port(), port(), port()];
  // a session of the app in a home: its page server and its station (the scratchpad), as `app open` starts them
  const session = (home: string) => {
    const folder = path.join(tmp, home, "project");
    fs.mkdirSync(folder, { recursive: true });
    const env = { ...process.env, PAPERBOAT_HOME: path.join(tmp, home, ".paperboat"), PAPERBOAT_ROOT: ROOT, PAPERBOAT_BIN: "/bin/false" };
    return [
      spawn(STATION, ["--port", String(station)], { cwd: folder, env, stdio: "ignore" }),
      spawn(ENGINE, ["web", "start", "--port", String(web), "--host", "127.0.0.1", "--folder", folder], { cwd: folder, env, stdio: "ignore" }),
    ];
  };
  const up = async () => {
    for (let i = 0; i < 120; i++) { try { await fetch(`http://127.0.0.1:${web}/`); return; } catch { await sleep(250); } }
    assert.fail("the page server didn't start");
  };
  const gone = async (kids: ChildProcess[]) => {
    for (const k of kids) k.kill();
    await Promise.all(kids.map((k) => k.exitCode !== null || k.signalCode !== null ? undefined : new Promise((r) => k.once("exit", r))));
  };
  const u = session("u");
  const kids: ChildProcess[] = [...u];
  const [bin, pre] = browser()!;
  const flatpak = bin === "flatpak" ? [`--filesystem=${tmp}`] : [];
  kids.push(spawn(bin, [...pre.slice(0, 1), ...flatpak, ...pre.slice(1), "--headless=new", "--disable-gpu", ...(process.env.CI ? ["--no-sandbox"] : []), `--remote-debugging-port=${debug}`,
    `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" }));
  let page: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    page = await connect(debug);
    const { cmd, run, until } = page;
    await up();
    await cmd("Page.navigate", { url: `http://127.0.0.1:${web}/?station=ws://localhost:${station}` });
    const flowHead = `document.querySelector(".pg-flow .sum")?.textContent ?? ""`;
    await until("the page on u's station", `(${flowHead}).includes("block")`, 40000);
    const dialog = `document.querySelector(".dialog h2")?.textContent ?? ""`;
    assert.equal(await run<string>(dialog), "", "nothing said while its own server is there");

    // u's session stops (`paperboat session stop`): its server and station end, the window stays
    await gone(u);
    await sleep(1500);
    // another home's session takes both ports
    kids.push(...session("f"));
    await up();
    await until("the window to say its Simplicial stopped", `(${dialog}) === "Simplicial stopped"`, 20000);
    const keys = await run<string[]>(`[...document.querySelectorAll(".dialog-actions button")].map((b) => b.textContent)`);
    assert.ok(keys.includes("Reload"), `Reload offered: ${keys}`);
    // it asks f's page server nothing: refused there, as another server's page (409), and not sent at all from now on
    const asked = await run<string>(`fetch("/__paperboat/variables.remote", { headers: { "X-Paperboat-Server": "u's" } }).then((r) => String(r.status))`);
    assert.equal(asked, "409", "a request naming another server is refused");
    assert.deepEqual(page.errors, []);
  } finally {
    await Promise.race([page?.cmd("Browser.close"), sleep(2000)]);
    page?.close();
    for (const k of kids) k.kill();  // by its own pid: the browser ends its children
    await sleep(500);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
