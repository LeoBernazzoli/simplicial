// What the last run marks on the Flow canvas (src/flow/runMarks.ts): the blocks whose latest value is on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { litKey } from "../src/flow/runMarks.ts";

test("a block is lit when its latest value is a number above 0.5; strings and series never are", () => {
  assert.equal(litKey({ lamp: 1, dim: 0.5, off: 0, word: "1", series: [1, 1] }), "lamp");
  assert.equal(litKey({ a: 0.51, b: 2 }), "a\nb");
  assert.equal(litKey({}), "");
});
