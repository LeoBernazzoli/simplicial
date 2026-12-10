// node web/scripts/results-read.ts <file.pbr>...: a run's results, written by the engine (paperboat::pbr), read back
// by the kit's TypeScript reader (@paperboatlab/ui/results, simplicial#465): the container whole, its hashes right,
// every table's rows as its manifest counts them and as wide as its columns, and its events, parameters and log.
// The page's kit pin has no results reader yet (stage 11 raises it), so the reader's sources are fetched at KIT into
// build/kit-results and run as they are (node strips their types). CI runs it on engine/bench/results/*.pbr.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const KIT = "68523da53ae7dbbb93dc99357c8ea282dbc548dc"; // paperboat-ui: results, a copy's media type (#329)
const root = path.join(import.meta.dirname, "../..");
const kit = path.join(root, "build", "kit-results");

function fetchKit(): void {
  const at = fs.existsSync(path.join(kit, ".git"))
    ? execFileSync("git", ["-C", kit, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()
    : "";
  if (at === KIT) return;
  fs.rmSync(kit, { recursive: true, force: true });
  fs.mkdirSync(kit, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-C", kit, ...args], { stdio: "inherit" });
  git("init", "-q");
  git("fetch", "-q", "--depth", "1", "https://github.com/paperboatlab/paperboat-ui.git", KIT);
  git("checkout", "-q", "FETCH_HEAD");
}

type Results = {
  opens: string;
  stopped: boolean;
  unknown: string[];
  pbr: { state: string; parts: { path: string; listed: boolean }[]; check(path: string): Promise<string> };
  tables: { id: string; rows?: number; signals: unknown[] }[];
  columns(id: string): unknown[];
  rows(id: string): AsyncGenerator<unknown[]>;
  events(): Promise<unknown[]>;
  parameters(): Promise<unknown[]>;
  log(): Promise<unknown[]>;
};

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: node web/scripts/results-read.ts <file.pbr>...");
  process.exit(2);
}
fetchKit();
const { readResults } = (await import(path.join(kit, "src", "results", "index.ts"))) as {
  readResults(from: Uint8Array): Promise<Results>;
};

let failed = false;
for (const file of files) {
  const fail = (why: string) => {
    console.error(`${file}: ${why}`);
    failed = true;
  };
  const r = await readResults(new Uint8Array(fs.readFileSync(file)));
  if (r.opens !== "kind") fail(`opens as a ${r.opens} only`);
  if (r.pbr.state !== "complete") fail(`its state is ${r.pbr.state}`);
  if (r.unknown.length > 0) fail(`a results 1.0 reader doesn't know: ${r.unknown.join(", ")}`);
  for (const part of r.pbr.parts) {
    if (!part.listed) continue;
    const hash = await r.pbr.check(part.path);
    if (hash !== "ok") fail(`${part.path}: its hash is ${hash}`);
  }
  if (r.tables.length === 0) fail("no table");
  let rows = 0;
  for (const t of r.tables) {
    const width = r.columns(t.id).length;
    let n = 0;
    for await (const row of r.rows(t.id)) {
      if (row.length !== width) fail(`${t.id}: a row of ${row.length} cells, not ${width}`);
      n++;
    }
    if (n === 0) fail(`${t.id}: no row`);
    if (t.rows !== undefined && t.rows !== n) fail(`${t.id}: ${n} rows, the manifest says ${t.rows}`);
    rows += n;
  }
  const events = await r.events();
  const parameters = await r.parameters();
  const log = await r.log();
  if (events.length === 0) fail("no event (a finished run has its stop)");
  if (parameters.length === 0) fail("no parameter");
  console.log(
    `${file}: ${r.tables.length} table(s), ${rows} rows, ${events.length} events, ${parameters.length} parameters, ` +
      `${log.length} log lines`,
  );
}
process.exit(failed ? 1 : 0);
