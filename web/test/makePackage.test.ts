// Make a package from these… (paperboat#259, P7, #282): Simplicial's part of the kit's MakePackage (#340). The flow
// and its shared words (what takes each file, what it becomes, the name taken, Add files…) are the kit's and tested there
// (paperboat-ui test/makeFlow.test.ts); here, what Simplicial gives it: Needs from each .pss's own toolkits, the menu item
// with Simplicial's why, the lead and the licence's hint. The whole flow in the page: web/e2e/makePackage.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAKE_LEAD, makeItem, makeLicenceHint, makeNeeds } from "../src/make.ts";

test("Needs: each toolkit a .pss uses, once, with the files that use it", () => {
  assert.deepEqual(
    makeNeeds([
      { path: "lib/level-controller.pss", toolkits: [{ name: "control", version: "^0.3.1" }] },
      { path: "lib/tank.pss", toolkits: [{ name: "control", version: "^0.3.1" }, { name: "meshop" }] },
      { path: "lib/mixer.pss" },
    ]),
    [
      { what: "control ^0.3.1", from: "from level-controller.pss, tank.pss" },
      { what: "meshop", from: "from tank.pss" },
    ],
  );
});

test("the menu item and the palette's: how many files; none chosen, it says how to choose them", () => {
  const run = () => {};
  assert.deepEqual(makeItem(["lib/tank.pss", "lib/level-controller.pss"], run), {
    id: "make-package",
    label: "Make a package from these…",
    meta: "2 files",
    run,
  });
  assert.deepEqual(makeItem(["lib/tank.pss"], run), {
    id: "make-package",
    label: "Make a package from these…",
    meta: "1 file",
    run,
  });
  assert.deepEqual(makeItem([], run), {
    id: "make-package",
    label: "Make a package from these…",
    run,
    disabled: true,
    why: "choose files in Show files first: Shift or Ctrl click",
  });
});

test("the words Simplicial gives the dialog: its lead, and the licence's hint for a subsystems package alone", () => {
  assert.equal(MAKE_LEAD, "From Simplicial: the subsystems you selected. Add files of other kinds if you like.");
  assert.equal(makeLicenceHint(["subsystem-library"]), "subsystems: CC-BY-4.0; free, always");
  assert.equal(makeLicenceHint(["subsystem-library", "julia-package"]), undefined, "a mix: the kit's own words");
  assert.equal(makeLicenceHint([]), undefined);
});
