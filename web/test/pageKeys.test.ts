// The page's own keys (src/pageKeys.ts): Esc cancels a run, else leaves a replay; / is quick add.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pageKey, type PageKeyState } from "../src/pageKeys.ts";

const idle: PageKeyState = { booted: true, running: false, replay: false, search: false };
const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({
  key,
  defaultPrevented: false,
  target: null,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...more,
});

test("Esc cancels a run first, else leaves a replay; else it is nothing of the page's", () => {
  assert.equal(pageKey(press("Escape"), { ...idle, running: true, replay: true }), "cancel");
  assert.equal(pageKey(press("Escape"), { ...idle, replay: true }), "leave-replay");
  assert.equal(pageKey(press("Escape"), idle), null);
});

test("/ is quick add, unless the search is open", () => {
  assert.equal(pageKey(press("/"), idle), "quick-add");
  assert.equal(pageKey(press("/"), { ...idle, search: true }), null);
  assert.equal(pageKey(press("a"), idle), null);
});

test("no page key before the splash hands over, with a modifier, or once something took it", () => {
  assert.equal(pageKey(press("/"), { ...idle, booted: false }), null);
  for (const m of ["ctrlKey", "metaKey", "altKey", "defaultPrevented"] as const)
    assert.equal(pageKey(press("/", { [m]: true }), idle), null, m);
});

test("a field or the menus keep their keys", () => {
  const field = { tagName: "INPUT", closest: () => null } as unknown as EventTarget;
  const menu = {
    tagName: "DIV",
    closest: (s: string) => (s === "[data-own-keys]" ? {} : null),
  } as unknown as EventTarget;
  assert.equal(pageKey(press("/", { target: field }), idle), null);
  assert.equal(pageKey(press("Escape", { target: menu }), { ...idle, running: true }), null);
});
