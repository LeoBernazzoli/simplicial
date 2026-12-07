// Make a package from these… (paperboat#259, P7, #282): the files chosen in the hub tree go to the kit's
// MakePackageDialog. What it shows comes from `paperboat package make --dry-run` (each file and what takes it, the
// add-ons) and from each .pss's own toolkits (Needs); the menu item and the palette's say how many files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { becomesOf, filesOf, makeItem, makeNeeds, type Dry } from "../src/make.ts";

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
