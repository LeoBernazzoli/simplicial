// End to end (#395, QA of paperboat 0.5.0 U2): a window whose session stopped, and another session took its ports: its
// page server's and its station's, another Paperboat home's. The window doesn't carry on with them: it says Simplicial
// stopped, with Reload, and what it asks of the page server now is refused there (409). Run it in a private network
// namespace to use the real ports as the reviewer did (`unshare -rn`); here they are the harness's.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  missing,
  sleep,
  spawnServer,
  spawnStation,
  startApp,
  stopAll,
  tempDir,
  testEnv,
  waitFor,
  waitForServer,
} from "./harness.ts";

test("a window whose session stopped doesn't carry on with another home's server and station", {
  skip: missing,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("gone");
  // a session of the app in a home: its page server and its station (the scratchpad), as `app open` starts them
  const session = (home: string) => {
    const folder = path.join(tmp, home, "project");
    fs.mkdirSync(folder, { recursive: true });
    return { folder, env: testEnv(tmp, { PAPERBOAT_HOME: path.join(tmp, home, ".paperboat") }) };
  };
  const u = session("u");
  const app = await startApp(tmp, u);
  const { page, station, web } = app;
  try {
    const { cmd, run, until } = page;
    await cmd("Page.navigate", { url: app.url() });
    const flowHead = `document.querySelector(".pg-flow .sum")?.textContent ?? ""`;
    await until("the page on u's station", `(${flowHead}).includes("block")`, 40000);
    const dialog = `document.querySelector(".dialog h2")?.textContent ?? ""`;
    assert.equal(await run<string>(dialog), "", "nothing said while its own server is there");
    // Julix shares k with u's page server (as server/share.ts does); the page hands it to its station
    const julix = new WebSocket(`ws://127.0.0.1:${web}/__paperboat/share`);
    await new Promise((ok, no) => {
      julix.onopen = ok;
      julix.onerror = no;
    });
    julix.send(
      JSON.stringify({
        type: "variables.set",
        source: "julix",
        variables: [{ name: "k", type: "number", value: 2.5 }],
      }),
    );
    const stationVars = async () => {
      try {
        return (
          (await (await fetch(`http://127.0.0.1:${station}/variables.remote`)).json()) as {
            variables: { name: string }[];
          }
        ).variables.map((v) => v.name);
      } catch {
        return [];
      }
    };
    await waitFor("u's station to have the page's k", async () => (await stationVars()).includes("k"));

    // u's session stops (`paperboat session stop`): its server and station end, the window stays
    const [uStation, uServer] = app.kids;
    await stopAll([uStation, uServer]);
    await sleep(1500); // the window sees its session end before another takes the ports
    // another home's session takes both ports
    const f = session("f");
    app.kids.push(spawnStation(station, f.folder, f.env), spawnServer(web, f.folder, f.env));
    await waitForServer(web);
    await until("the window to say its Simplicial stopped", `(${dialog}) === "Simplicial stopped"`, 20000);
    const keys = await run<string[]>(
      `[...document.querySelectorAll(".dialog-actions button")].map((b) => b.textContent)`,
    );
    assert.ok(keys.includes("Reload"), `Reload offered: ${keys}`);
    // it asks f's page server nothing: refused there, as another server's page (409), and not sent at all from now on
    const asked = await run<string>(
      `fetch("/__paperboat/variables.remote", { headers: { "X-Paperboat-Server": "u's" } }).then((r) => String(r.status))`,
    );
    assert.equal(asked, "409", "a request naming another server is refused");
    // and the page gave f's station nothing of its own (it sends only once a station said it is its own)
    await sleep(2500); // what the page would send lands in this time: nothing must
    assert.deepEqual(await stationVars(), [], "f's station never had the page's k");
    assert.deepEqual(page.errors, []);

    // Reload: the window opens Simplicial again from what is there now, f's, and carries on with it
    await run(
      `window.beforeReload = true; [...document.querySelectorAll(".dialog-actions button")].find((b) => b.textContent === "Reload").click()`,
    );
    await until("the reloaded page on f's station", `!window.beforeReload && (${flowHead}).includes("block")`, 40000);
    await sleep(2500); // a word the page would say about its server comes in this time: none must
    assert.equal(await run<string>(dialog), "", "nothing said: the page is f's now");
    assert.ok(
      await run<boolean>(
        `fetch("/__paperboat/variables.remote").then((r) => r.ok && !!r.headers.get("X-Paperboat-Server"))`,
      ),
      "f's page server answers it",
    );
    julix.close();
  } finally {
    await app.stop();
  }
});
