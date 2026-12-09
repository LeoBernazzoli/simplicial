// A block picked from elsewhere (the Console, the Station, the Board): selected alone on the canvas, on its level.
// Pure, so it is tested; App.tsx shows it (the Flow page, the view fitted round it).
import type { FlowNode } from "./flowModel.ts";

/** The canvas with `id` the one node selected; the nodes whose selection doesn't change kept as they were. */
export const selectOnly = (ns: FlowNode[], id: string): FlowNode[] =>
  ns.map((x) => (x.id === id ? { ...x, selected: true } : x.selected ? { ...x, selected: false } : x));

/** The level `n` is shown on: its parent when that is a subsystem or story (a visual frame is not a level), else the
 *  top (null). */
export const shownLevel = (n: FlowNode, nodes: FlowNode[]): string | null =>
  n.parentId &&
  nodes.some(
    (g) => g.id === n.parentId && g.type === "frame" && (g as FlowNode & { type: "frame" }).data.kind !== "visual",
  )
    ? n.parentId
    : null;
