// A monitor whose instrument kind nothing registered (Board.tsx's Fallback): since 0.3.0 a C++ station runs from its
// module with its optional toolkits linked in from Paperboat's build image, so the toolkit's web part (example 08's
// opencv `image` instrument) isn't there. A picture it sends still shows as one, never as its data URL in text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackView, missingPart } from "../src/board/fallback.ts";

const JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7";

test("a picture a monitor received shows as a picture, whatever its kind", () => {
  assert.deepEqual(fallbackView(JPEG), { picture: JPEG });
  assert.deepEqual(fallbackView("data:image/png;base64,iVBORw0KGgo="), {
    picture: "data:image/png;base64,iVBORw0KGgo=",
  });
});

test("any other value shows as text, as before: a number, a word, a list, nothing yet", () => {
  assert.deepEqual(fallbackView(0.25), { text: "0.25" });
  assert.deepEqual(fallbackView("armed"), { text: "armed" });
  assert.deepEqual(fallbackView([1, 2]), { text: "[1,2]" });
  assert.deepEqual(fallbackView(undefined), { text: "–" });
  assert.deepEqual(fallbackView("data:text/plain;base64,aGk="), { text: "data:text/plain;base64,aGk=" });
});

// paperboat#452 (D): a monitor of an optional toolkit whose face isn't here names that toolkit, and offers Install when
// the toolkit isn't installed (a station module links it from the build image); a built-in package's or a domain's
// monitor names none.
test("a monitor from an optional toolkit whose face isn't loaded names the toolkit, Install when it isn't installed", () => {
  const toolkits = [
    { name: "builtin", repo: "", installed: true, builtin: true, packages: ["board", "signal"] },
    { name: "opencv", repo: "", installed: false, blocks: ["view", "blur"] },
    { name: "control", repo: "", installed: true },
  ];
  assert.deepEqual(missingPart("opencv", toolkits), { toolkit: "opencv", installed: false });
  assert.deepEqual(missingPart("control", toolkits), { toolkit: "control", installed: true });
  assert.equal(missingPart("board", toolkits), undefined, "a built-in package's");
  assert.equal(missingPart("builtin", toolkits), undefined);
  assert.equal(missingPart("crane", toolkits), undefined, "a domain's own");
  assert.equal(missingPart(undefined, toolkits), undefined);
  assert.equal(missingPart("opencv", []), undefined, "no toolkit list yet");
});
