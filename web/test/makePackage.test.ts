// Make a package from these… (paperboat#259, P7, #282): the files chosen in the hub tree go to the kit's
// MakePackageDialog. What it shows comes from `paperboat package make --dry-run` (each file and what takes it, the
// add-ons) and from each .pss's own toolkits (Needs); the menu item and the palette's say how many files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addedFiles, becomesOf, filesOf, makeItem, makeNeeds, othersToAsk, takenFrom, type Dry } from "../src/make.ts";

const dry: Dry = {
  name: "mytools", folder: "/hub/packages/mytools",
  files: [
    { file: "/hub/lib/level-controller.pss", kind: "subsystem-library", label: "Subsystems", by: "app simplicial" },
    { file: "/hub/lib/tank.pss", kind: "subsystem-library", label: "Subsystems", by: "app simplicial" },
    { file: "/hub/data/flow.csv", kind: null, label: null, by: null },
  ],
  addons: [{ kind: "subsystem-library", name: "mytools", files: ["/hub/lib/level-controller.pss", "/hub/lib/tank.pss"] }],
};

test("the files: each with what takes it, in the folder's words; one nothing takes is greyed, never chosen", () => {
  assert.deepEqual(filesOf(dry, "/hub"), [
    { path: "lib/level-controller.pss", takes: "Subsystems", chosen: true },
    { path: "lib/tank.pss", takes: "Subsystems", chosen: true },
    { path: "data/flow.csv", takes: null, chosen: false },
  ]);
});

test("it becomes: the shelf's names under the package's (mytools/tank), from 2 .pss, going to Subsystems · Simplicial", () => {
  const files = filesOf(dry, "/hub");
  assert.deepEqual(becomesOf(dry, files, "/hub", { simplicial: "Simplicial" }), [
    { goesTo: "Subsystems · Simplicial", name: "mytools/level-controller, mytools/tank", from: "2 .pss" },
  ]);
  // a file taken away: what it becomes follows the dry run asked again, a single file named
  const one: Dry = { ...dry, addons: [{ kind: "subsystem-library", name: "mytools", files: ["/hub/lib/tank.pss"] }] };
  assert.deepEqual(becomesOf(one, files, "/hub", {}), [{ goesTo: "Subsystems · simplicial", name: "mytools/tank", from: "tank.pss" }]);
  // another kind (a runtime's module): its own name
  const jl: Dry = { ...dry, addons: [{ kind: "julia-package", name: "Mytools", files: ["/hub/src/fit.jl"] }],
    files: [{ file: "/hub/src/fit.jl", kind: "julia-package", label: "Julia package", by: "runtime julia" }] };
  assert.deepEqual(becomesOf(jl, filesOf(jl, "/hub"), "/hub", {}), [{ goesTo: "Julia package · julia", name: "Mytools", from: "fit.jl" }]);
});

test("Needs: each toolkit a .pss uses, once, with the files that use it", () => {
  assert.deepEqual(makeNeeds([
    { path: "lib/level-controller.pss", toolkits: [{ name: "control", version: "^0.3.1" }] },
    { path: "lib/tank.pss", toolkits: [{ name: "control", version: "^0.3.1" }, { name: "meshop" }] },
    { path: "lib/mixer.pss" },
  ]), [
    { what: "control ^0.3.1", from: "from level-controller.pss, tank.pss" },
    { what: "meshop", from: "from tank.pss" },
  ]);
});

test("the menu item and the palette's: how many files; none chosen, it says how to choose them", () => {
  const run = () => {};
  assert.deepEqual(makeItem(["lib/tank.pss", "lib/level-controller.pss"], run), { id: "make-package", label: "Make a package from these…", meta: "2 files", run });
  assert.deepEqual(makeItem(["lib/tank.pss"], run), { id: "make-package", label: "Make a package from these…", meta: "1 file", run });
  assert.deepEqual(makeItem([], run), { id: "make-package", label: "Make a package from these…", run, disabled: true, why: "choose files in Show files first: Shift or Ctrl click" });
});

test("the name taken: where the package of that name you have comes from, for the warning; none, or the name not yet asked, no warning", () => {
  const ask = (installed: Dry["installed"], name = "control"): Dry => ({ ...dry, name, installed });
  assert.equal(takenFrom(ask({ name: "control", source: "index:paperboat-index", hub: null }), "control"), "paperboat-index");
  assert.equal(takenFrom(ask({ name: "control", source: "/home/me/Pump study/packages/control", hub: "Pump study" }), "control"), "hub Pump study");
  assert.equal(takenFrom(ask({ name: "control", source: "https://github.com/me/control#v1", hub: null }), "control"), "https://github.com/me/control#v1");
  assert.equal(takenFrom(ask(null), "control"), undefined);
  assert.equal(takenFrom(ask(undefined), "control"), undefined);
  // the dry run that came back was for another name (asked before the last key, or the placeholder while yours isn't one)
  assert.equal(takenFrom(ask({ name: "package", source: "index:paperboat-index", hub: null }, "package"), "My Tools"), undefined);
  assert.equal(takenFrom(null, "control"), undefined);
});

test("Add files…: the folder's other files asked of the dry run, then those something takes added unticked, after yours", () => {
  const chosen = filesOf(dry, "/hub").slice(0, 2);
  const entries = [{ path: "lib", kind: "folder" }, { path: "lib/tank.pss", kind: "file" }, { path: "src/fit.jl", kind: "file" },
    { path: "data/flow.csv", kind: "file" }, { path: "loop.psf", kind: "file" }] as const;
  // what to ask: files only, none listed already
  assert.deepEqual(othersToAsk(entries, chosen), ["src/fit.jl", "data/flow.csv", "loop.psf"]);
  assert.deepEqual(othersToAsk(entries.slice(0, 2), chosen), []);
  // what the dry run said of them: those something takes, unticked; nothing takes the rest, so they aren't added
  const more: Dry = { name: "package", folder: "/x/package", addons: [],
    files: [{ file: "/hub/src/fit.jl", kind: "julia-package", label: "Julia package", by: "runtime julia" },
      { file: "/hub/data/flow.csv", kind: null, label: null, by: null }, { file: "/hub/loop.psf", kind: null, label: null, by: null }] };
  assert.deepEqual(addedFiles(chosen, more, "/hub"), [...chosen, { path: "src/fit.jl", takes: "Julia package", chosen: false }]);
  // asked twice: never twice in the list
  assert.deepEqual(addedFiles(addedFiles(chosen, more, "/hub"), more, "/hub"), [...chosen, { path: "src/fit.jl", takes: "Julia package", chosen: false }]);
});
