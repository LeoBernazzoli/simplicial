// The workflow's dialogs (src/state/workflow.ts): each shown while it holds what it asks for, shut with null.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_WORKFLOW, workflowReducer, workflowSetters, type WorkflowAction } from "../src/state/workflow.ts";

test("the page opens with no workflow dialog, and Open file… offers flows and stations", () => {
  assert.equal(NO_WORKFLOW.filePick, null);
  assert.equal(NO_WORKFLOW.ask, null);
  assert.deepEqual(NO_WORKFLOW.openTypes, ["psf", "pst"]);
});

test("a dialog shows what it holds and shuts with null; the same again changes nothing", () => {
  const picking = workflowReducer(NO_WORKFLOW, { type: "workflow/show", dialog: "filePick", holds: "save" });
  assert.equal(picking.filePick, "save");
  assert.equal(workflowReducer(picking, { type: "workflow/show", dialog: "filePick", holds: "save" }), picking);
  assert.deepEqual(workflowReducer(picking, { type: "workflow/show", dialog: "filePick", holds: null }), NO_WORKFLOW);
});

test("each setter shows its own dialog", () => {
  const sent: WorkflowAction[] = [];
  const set = workflowSetters((a) => sent.push(a));
  const then = () => {};
  set.setAsk("connect-open");
  set.setUnsaved({ closing: "the hub", then });
  set.setOpenTypes(["pst"]);
  set.setMaking(["a.psf"]);
  set.setSwitcher(null);
  const s = sent.reduce(workflowReducer, NO_WORKFLOW);
  assert.equal(s.ask, "connect-open");
  assert.deepEqual(s.unsaved, { closing: "the hub", then });
  assert.deepEqual(s.openTypes, ["pst"]);
  assert.deepEqual(s.making, ["a.psf"]);
  assert.equal(s.switcher, null);
  assert.deepEqual(
    sent.map((a) => a.dialog),
    ["ask", "unsaved", "openTypes", "making", "switcher"],
  );
});
