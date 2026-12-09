import assert from "node:assert/strict";
import { test } from "node:test";
import { news } from "../src/news.ts";

const open = { connection: "open" as const, engine: "cartpole", run: null, failed: [] };
const running = { ...open, run: { id: "r1", progress: 0.5, status: "running" as const } };

test("the first hello says nothing: the splash showed it", () => {
  assert.deepEqual(news({ ...open, connection: "connecting", engine: "" }, open), []);
});

test("losing the station is working until it is back", () => {
  assert.deepEqual(
    news(open, { ...open, connection: "closed" }).map((n) => [n.about, n.state]),
    [["station", "working"]],
  );
  assert.deepEqual(
    news({ ...open, connection: "connecting" }, open).map((n) => [n.about, n.state]),
    [["station", "done"]],
  );
  assert.deepEqual(news({ ...open, connection: "connecting" }, { ...open, connection: "closed" }), []); // a retry that missed
});

test("a run that ends in a fault names the block; done and cancelled say nothing", () => {
  const [n] = news(running, { ...running, run: { ...running.run, status: "failed" }, failed: ["pid"] });
  assert.equal(n.state, "failed");
  assert.match(n.detail!, /^pid failed · see the Console/);
  assert.deepEqual(news(running, { ...running, run: { ...running.run, status: "done" } }), []);
  assert.deepEqual(news(running, { ...running, run: { ...running.run, status: "cancelled" } }), []);
});

test("a run lost with the station fails as well; a saved failed run opened does not", () => {
  const lost = news(running, { ...running, connection: "closed", run: { ...running.run, status: "failed" } });
  assert.deepEqual(
    lost.map((n) => n.about),
    ["station", "run"],
  );
  assert.match(lost[1].detail!, /went away/);
  assert.deepEqual(news(open, { ...open, run: { id: "record", progress: 1, status: "failed" } }), []);
});

// paperboat#258: a toolkit installed, updated or removed anywhere
const cart = {
  ...open,
  engine: "cart",
  toolkits: [
    { name: "control", repo: "", installed: true, required: true },
    { name: "optimization", repo: "", installed: true },
  ],
};
const change = (c: Partial<NonNullable<typeof cart & { toolkitChange: unknown }>["toolkitChange"]> & object) =>
  ({ added: [], removed: [], package: null, from: "launcher", ...c }) as never;

test("a toolkit this station uses, updated anywhere: Restart station or Later; the old blocks run until then", () => {
  const [n] = news(cart, {
    ...cart,
    toolkitChange: change({
      added: [{ name: "control", version: "0.3.1" }],
      package: { name: "control", version: "0.3.1", was: "0.3.0" },
    }),
  });
  assert.deepEqual(
    { about: n.about, title: n.title, detail: n.detail, restart: n.restart, state: n.state },
    {
      about: "toolkit",
      title: "Toolkit control updated to 0.3.1",
      detail: 'the station "cart" runs the old blocks until it restarts · from the Launcher',
      restart: true,
      state: "warning",
    },
  );
});

test("a toolkit it doesn't use: said, nothing to restart; the same change twice says it once", () => {
  const c = change({
    added: [{ name: "mpc", version: "0.1.2" }],
    package: { name: "mpc", version: "0.1.2", was: "" },
    from: "terminal",
  });
  const [n] = news(cart, { ...cart, toolkitChange: c });
  assert.equal(n.title, "Toolkit mpc 0.1.2 installed");
  assert.equal(n.detail, "a station that uses it loads it when it starts · from the terminal");
  assert.equal(n.restart, undefined);
  assert.deepEqual(news({ ...cart, toolkitChange: c }, { ...cart, toolkitChange: c }), []);
});

test("a toolkit the station needs, removed: said missing, and no Restart (it couldn't start without it)", () => {
  const [gone] = news(cart, {
    ...cart,
    toolkitChange: change({ removed: [{ name: "control", version: "0.3.1" }], from: "julix" }),
  });
  assert.deepEqual(
    { title: gone.title, detail: gone.detail, restart: gone.restart, state: gone.state },
    {
      title: "Toolkit control removed",
      detail: 'the station "cart" needs control to start again; it keeps the blocks it loaded until then · from Julix',
      restart: undefined,
      state: "warning",
    },
  );
  // one it doesn't need, removed: a plain note
  const [other] = news(cart, { ...cart, toolkitChange: change({ removed: [{ name: "mpc", version: "0.1.2" }] }) });
  assert.deepEqual(
    [other.detail, other.restart],
    ["a station that used it needs it again to start · from the Launcher", undefined],
  );
});

// an error line the engine said with its catalogue id (session.cpp): a toast with Learn more on its page; a run's
// own failure says it once (the run's toast), and a line without an id stays in the Console
test("an engine error with its message's id is a toast that links the message; others stay in the Console", () => {
  const line = {
    level: "error",
    text: "invalid variables: level: not a number",
    msg: "simplicial.msg.invalid-variables",
  };
  const [n] = news({ ...open, logs: [] }, { ...open, logs: [line] });
  assert.deepEqual(
    [n.about, n.title, n.state, n.msg, n.help],
    [
      "engine",
      line.text,
      "failed",
      line.msg,
      "https://paperboatlab.org/docs/simplicial/next/help/simplicial.msg.invalid-variables.html",
    ],
  );
  assert.deepEqual(
    news({ ...open, logs: [] }, { ...open, logs: [{ level: "error", text: "pid: division by zero" }] }),
    [],
  );
  assert.deepEqual(news({ ...running, logs: [] }, { ...running, logs: [line] }), []);
});
