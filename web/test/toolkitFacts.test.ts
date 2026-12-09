// QA B1: the Board's Install… for a face that wasn't there (a toolkit a station's module links from Paperboat's build
// image) opened Run › Toolkits, whose registry row only offered to install it, a compile on this computer, and named the
// engine by the station's module ("Simplicial engine 0.2.0", the build image's SDK). The row says where the face comes
// from first, and the dialog names this Simplicial's engine, which a toolkit installed here builds against.
import assert from "node:assert/strict";
import { test } from "node:test";
import { registryFacts, toolkitsEngine } from "../src/toolkitFacts.ts";

const opencv = { name: "opencv", repo: "paperboatlab/simplicial-toolkit-opencv", installed: false, required: true };

test("a toolkit the Board asked about says its face comes with the station's module, then what Install does", () => {
  const facts = registryFacts(opencv, "opencv")!;
  assert.match(facts[0], /comes with the station's module, built in Paperboat's build image/);
  assert.match(facts[1], /Load again/);
  assert.match(facts[2], /compiles it on this computer/);
  assert.deepEqual(registryFacts(opencv, undefined), ["missing: this station needs it"], "from the menu: as before");
  assert.equal(registryFacts({ ...opencv, installed: true }, "opencv"), undefined);
});

test("the dialog's engine is this Simplicial's, not the version a station's module was built with", () => {
  assert.equal(toolkitsEngine("0.4.0", "0.2.0"), "0.4.0");
  assert.equal(toolkitsEngine("", "0.3.0"), "0.3.0", "a page with no version of its own (a test page): the station's");
});
