// A monitor whose instrument kind nothing registered (Board.tsx's Fallback): since 0.3.0 a C++ station runs from its
// module with its optional toolkits linked in from Paperboat's build image, so the toolkit's web part (example 08's
// opencv `image` instrument) isn't there. A picture it sends still shows as one, never as its data URL in text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackView } from "../src/board/fallback.ts";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7";

test("a picture a monitor received shows as a picture, whatever its kind", () => {
  assert.deepEqual(fallbackView(JPEG), { picture: JPEG });
  assert.deepEqual(fallbackView("data:image/png;base64,iVBORw0KGgo="), { picture: "data:image/png;base64,iVBORw0KGgo=" });
});

test("any other value shows as text, as before: a number, a word, a list, nothing yet", () => {
  assert.deepEqual(fallbackView(0.25), { text: "0.25" });
  assert.deepEqual(fallbackView("armed"), { text: "armed" });
  assert.deepEqual(fallbackView([1, 2]), { text: "[1,2]" });
  assert.deepEqual(fallbackView(undefined), { text: "–" });
  assert.deepEqual(fallbackView("data:text/plain;base64,aGk="), { text: "data:text/plain;base64,aGk=" });
});
