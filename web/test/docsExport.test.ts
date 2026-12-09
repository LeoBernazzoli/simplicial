// The docs export and the help ids (paperboat-ui docs/export.md): every id the page or the engine uses is exported and
// every exported id is used; the page's toasts and the engine's refusals and error logs take their words from the
// catalogue (web/src/messages.ts; the C++ through engine/core/include/paperboat/core/said.hpp, made from it),
// never inline; docs/export/ and the header are as the code makes them, and --check says when they aren't. The F1 key
// itself: web/e2e/f1.test.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { MESSAGES, say } from "../src/messages.ts";
import { DOCS_HOME, INTERFACE, docsUrl, failed, toast } from "../src/docs.ts";

const root = path.join(import.meta.dirname, "../..");
const read = (dir: string, ext: RegExp) =>
  fs
    .readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => ext.test(f))
    .map((f) => ({ file: `${dir}/${f}`, text: fs.readFileSync(path.join(root, dir, f), "utf8") }));
// the engine's servers (a station's, serve.cpp; the page's, web/) and its sessions: what the page hears from it (the run
// core's lines are the blocks')
const page = read("web/src", /\.tsx?$/),
  engine = read("engine/core/src", /^((serve|session)\.cpp|web[\\/].*\.[ch]pp)$/);
const HPP = path.join(root, "engine/core/include/paperboat/core/said.hpp");

test("every panel, page and dialog id is used by the page, and every one the page uses is exported", () => {
  const used = new Set<string>();
  for (const { file, text } of page) {
    if (file === "web/src/docs.ts") continue;
    for (const m of text.matchAll(/HELP(?:\.([a-z]+)|\["([a-z-]+)"\])/g)) used.add(m[1] ?? m[2]);
    // an id is always HELP.<name>, never typed out
    assert.doesNotMatch(text, /"simplicial\.(panel|page|dialog)\./, `${file} types an id out: use HELP`);
  }
  const names = new Set(INTERFACE.map((e) => e.id.split(".")[2]));
  assert.deepEqual(
    [...used].filter((n) => !names.has(n)),
    [],
    "used, not in INTERFACE",
  );
  assert.deepEqual(
    [...names].filter((n) => !used.has(n)),
    [],
    "in INTERFACE, used nowhere",
  );
});

test("every message id the page or the engine uses is in the catalogue, from where it is said, and every one in it is used", () => {
  const from = new Map<string, string>(MESSAGES.map((m) => [m.id, m.from]));
  const used = new Set<string>();
  for (const [files, side] of [
    [page, "page"],
    [engine, "server"],
  ] as const) {
    for (const { file, text } of files) {
      if (file === "web/src/messages.ts") continue;
      for (const m of text.matchAll(/"(simplicial\.msg\.[a-z0-9-]+)"/g)) {
        assert.ok(from.has(m[1]), `${file}: ${m[1]} isn't in web/src/messages.ts`);
        // the engine says only its own (the header holds those)
        if (side === "server") assert.equal(from.get(m[1]), "server", `${file}: ${m[1]} is the page's`);
        used.add(m[1]);
      }
    }
  }
  assert.deepEqual(
    [...from.keys()].filter((id) => !used.has(id)),
    [],
    "in the catalogue, used nowhere",
  );
});

test("the catalogue: ids of the form, said once, meaning and fix, every {value} declared and used; the engine's in one line", () => {
  const seen = new Set<string>();
  for (const m of MESSAGES) {
    assert.match(m.id, /^simplicial\.msg\.[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(!seen.has(m.id), `${m.id} twice`);
    seen.add(m.id);
    assert.ok(m.meaning.length > 10 && m.fix.length > 5, `${m.id}: meaning and fix`);
    const holes = new Set([...`${m.title} ${"detail" in m ? m.detail : ""}`.matchAll(/\{(\w+)\}/g)].map((x) => x[1]));
    const params = new Set(Object.keys(("params" in m ? m.params : undefined) ?? {}));
    assert.deepEqual([...holes].sort(), [...params].sort(), `${m.id}: its {values} and params`);
    // the C++ fills the title only
    if (m.from === "server") assert.ok(!("detail" in m), `${m.id}: an engine message's words are its title`);
  }
  assert.deepEqual(say("simplicial.msg.saved", { name: "pid.psf" }), {
    id: "simplicial.msg.saved",
    title: "Saved pid.psf",
  });
  // a value given as null leaves out the detail it is in (the kit's way)
  assert.equal(
    say("simplicial.msg.flow-station-changed", { station: "cart 0.2.0", file: "pid", fit: null }).detail,
    undefined,
  );
});

test("a toast of the catalogue links its message's page; a failure the engine refused links the engine's message", () => {
  const t = toast("simplicial.msg.saved", { name: "pid.psf" });
  assert.deepEqual(
    [t.title, t.state, t.msg, t.help],
    [
      "Saved pid.psf",
      "done",
      "simplicial.msg.saved",
      "https://paperboatlab.org/docs/simplicial/next/help/simplicial.msg.saved.html",
    ],
  );
  const plain = failed("simplicial.msg.not-saved", new Error("disk full"), { name: "pid.psf" });
  assert.deepEqual(
    [plain.title, plain.detail, plain.state, plain.help],
    ["Can't save pid.psf", "disk full", "failed", docsUrl("simplicial.msg.not-saved")],
  );
  const refused = Object.assign(new Error("no such folder"), {
    msg: "simplicial.msg.no-folder",
    help: docsUrl("simplicial.msg.no-folder"),
  });
  assert.equal(
    failed("simplicial.msg.workspace-not-changed", refused).help,
    "https://paperboatlab.org/docs/simplicial/next/help/simplicial.msg.no-folder.html",
  );
  assert.equal(DOCS_HOME, "https://paperboatlab.org/docs/simplicial/next/");
});

test("no inline words left where the messages come from: toasts, failures, the engine's refusals and error lines", () => {
  for (const { file, text } of page) {
    // a toast is a catalogue message (toast(id, …), failed(id, e)), or one said with its id (news(said))
    assert.doesNotMatch(text, /\bshow\(\{[^)]*\btitle:\s*[`"']/, `${file}: a toast with its own words`);
    assert.doesNotMatch(text, /\bfailed\(\s*[`"'](?!simplicial\.msg\.)/, `${file}: a failure titled in its own words`);
  }
  for (const { file, text } of engine) {
    assert.doesNotMatch(
      text,
      /respond\(\s*[45]\d\d,\s*"text\/plain",\s*"/,
      `${file}: a refusal with its own words (refuse(status, say(id)))`,
    );
    assert.doesNotMatch(text, /log\("error",/, `${file}: an error line with its own words (log(say(id)))`);
  }
});

test("docs/export and the engine's header are as the code makes them, hold every id, and --check fails when stale", () => {
  const run = (...a: string[]) =>
    execFileSync(process.execPath, [path.join(root, "web/scripts/docs-export.ts"), ...a], { cwd: root, stdio: "pipe" });
  run("--check");
  const dir = path.join(root, "docs/export");
  const help = JSON.parse(fs.readFileSync(path.join(dir, "help-ids.json"), "utf8"));
  assert.equal(help.schema, "paperboat-help-ids/1");
  assert.equal(help.app, "simplicial");
  const ids = help.ids.map((e: { id: string }) => e.id);
  assert.deepEqual(
    ids.slice(0, INTERFACE.length),
    INTERFACE.map((e) => e.id),
    "the interface first, in window order",
  );
  for (const m of MESSAGES) assert.ok(ids.includes(m.id), m.id);
  for (const k of ["kit.msg.failed", "kit.msg.copied"]) assert.ok(ids.includes(k), k);
  const keys = JSON.parse(fs.readFileSync(path.join(dir, "keys.json"), "utf8")).keys as {
    keys: string;
    command: string;
    from?: string;
    does?: string;
  }[];
  assert.ok(keys.some((k) => k.keys === "Ctrl R" && k.command === "run.run"));
  assert.ok(keys.some((k) => k.keys === "Ctrl N" && k.from === "kit"));
  const f1 = keys.find((k) => k.keys === "F1");
  assert.equal(f1?.command, "help.docs");
  assert.match(
    f1?.does ?? "",
    /On a panel or dialog: its page in the Interface reference\. Elsewhere: Simplicial's docs/,
  );
  const commands = JSON.parse(fs.readFileSync(path.join(dir, "commands.json"), "utf8")).commands as { id: string }[];
  assert.ok(commands.some((c) => c.id === "run.station") && commands.some((c) => c.id === "file.save"));
  // the settings Simplicial shows: General and its own; no Editor page (no code editor)
  const settings = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).settings as {
    key: string;
    page: string;
  }[];
  assert.deepEqual([...new Set(settings.map((s) => s.page))], ["General", "Simplicial"]);
  const messages = JSON.parse(fs.readFileSync(path.join(dir, "messages.json"), "utf8")).messages as {
    id: string;
    from: string;
  }[];
  assert.ok(
    messages.some((m) => m.from === "server") &&
      messages.some((m) => m.from === "page") &&
      messages.some((m) => m.from === "kit"),
  );
  // the header: every engine message, in its words
  const hpp = fs.readFileSync(HPP, "utf8");
  for (const m of MESSAGES.filter((x) => x.from === "server"))
    assert.ok(hpp.includes(`{${JSON.stringify(m.id)}, ${JSON.stringify(m.title)}}`), m.id);

  // stale: a changed file, a missing one, a leftover and a changed header each fail --check; the export puts them right
  const file = path.join(dir, "keys.json"),
    was = fs.readFileSync(file, "utf8"),
    extra = path.join(dir, "old.json");
  try {
    fs.writeFileSync(file, was.replace('"run.run"', '"run.runs"'));
    assert.throws(() => run("--check"));
    fs.rmSync(file);
    assert.throws(() => run("--check"));
    run();
    assert.equal(fs.readFileSync(file, "utf8"), was);
    fs.writeFileSync(extra, "{}");
    assert.throws(() => run("--check"));
    fs.rmSync(extra);
    fs.writeFileSync(HPP, hpp.replace('no such folder"', 'no folder"'));
    assert.throws(() => run("--check"));
    run();
    assert.equal(fs.readFileSync(HPP, "utf8"), hpp);
  } finally {
    fs.writeFileSync(file, was);
    fs.writeFileSync(HPP, hpp);
    fs.rmSync(extra, { force: true });
  }
  run("--check");
});
