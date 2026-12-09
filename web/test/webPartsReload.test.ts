// QA B1: on a fresh home, example 08's first open loaded the web parts before its module's build placed opencv's in
// web-parts/, so its image views said "opencv's face isn't installed" until a reload. The page loads them again when a
// station says hello (its module built, its toolkits' parts placed) and when a toolkit is installed, taking only the
// parts it doesn't have yet, and the Board draws again with them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { webPartsLoader } from "../src/board/webParts.ts";

const origin = "http://127.0.0.1:47811";

test("parts placed after the page loaded are taken when asked again, each once, and the Board is told", async () => {
  let listed: { name: string; js: string }[] = [];
  const registered: string[] = [];
  const imported: string[] = [];
  const parts = webPartsLoader({
    list: "/__paperboat/toolkits",
    host: { registerInstrument: (kind: string) => registered.push(kind) },
    origin,
    fetch: async () => new Response(JSON.stringify(listed)),
    load: async (url: string) => {
      imported.push(url);
      const name = url.split("/").at(-2)!;
      return {
        register: (host: { registerInstrument: (kind: string) => void }) => host.registerInstrument(`${name}-face`),
      };
    },
  });
  let told = 0;
  parts.subscribe(() => told++);
  // the page's start: no part yet (the module isn't built)
  assert.deepEqual(await parts.load(), []);
  const before = parts.version();
  // the build placed opencv's part; the station's hello: loaded now
  listed = [{ name: "opencv", js: "/__paperboat/toolkits/opencv/index.js" }];
  assert.deepEqual(await parts.load(), [{ name: "opencv" }]);
  assert.deepEqual(registered, ["opencv-face"]);
  assert.ok(parts.version() > before, "the Board draws again");
  assert.equal(told, 1);
  // another hello (a reconnect): nothing imported or registered again
  listed = [...listed, { name: "control", js: "/__paperboat/toolkits/control/index.js" }];
  await Promise.all([parts.load(), parts.load()]);
  assert.deepEqual(imported, [
    `${origin}/__paperboat/toolkits/opencv/index.js`,
    `${origin}/__paperboat/toolkits/control/index.js`,
  ]);
  assert.deepEqual(registered, ["opencv-face", "control-face"]);
  assert.equal(told, 2);
  await parts.load();
  assert.equal(told, 2, "nothing new: no draw");
});
