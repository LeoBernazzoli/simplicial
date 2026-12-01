// The block library's lookups (BlockLibrary.tsx), pure: the palette groups in their order, a block's kind in
// words, a search over names first, then descriptions, ports and params, and the toolkits on their shelves.
import type { ReactNode } from "react";
import type { BlockDef, ToolkitStatus } from "../protocol.ts";
import { hasStepPorts } from "./flowModel.ts";

/** The order the library prefers for groups it knows; any other group follows by name. Only an order: which packages are
 *  built in, the station says (its built-in toolkit's `packages`); these only when it names none. */
const ORDER = ["base", "signal", "continuous", "discrete", "math", "board", "step", "string", "group", "list"];

export const groupOf = (b: BlockDef) => b.group ?? "other";

export function groupsOf(blocks: BlockDef[]): string[] {
  const rank = (g: string) => (ORDER.includes(g) ? ORDER.indexOf(g) : ORDER.length);
  return [...new Set(blocks.map(groupOf))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** What the card's tag says: a step block is "step", else the station's kind. */
export const kindWord = (b: BlockDef) => (hasStepPorts(b) ? "step" : b.kind);

/** Best matches first: the name starting with the query, a word of it, the name containing it, then the rest. */
export function findBlocks(blocks: BlockDef[], query: string): BlockDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return blocks;
  const score = (b: BlockDef) => {
    const name = `${b.label} ${b.type}`.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s_-]+/).some((w) => w.startsWith(q))) return 1;
    if (name.includes(q)) return 2;
    const rest = [b.description, b.group, kindWord(b), ...b.inputs.map((p) => p.id), ...b.outputs.map((p) => p.id), ...b.params.map((p) => p.id)];
    return rest.join(" ").toLowerCase().includes(q) ? 3 : -1;
  };
  return blocks.map((b) => [score(b), b] as const).filter(([s]) => s >= 0).sort((a, b) => a[0] - b[0]).map(([, b]) => b);
}

/** The library's shelves, in order: the headings of its toolkit list. The User toolkit is kept a place for the blocks a
 *  person imports (simplicial#82); nothing lands there yet. */
export const SHELVES = ["Built in", "This station", "Installed", "User toolkit", "Not installed"] as const;
export type Shelf = (typeof SHELVES)[number];

/** A toolkit in the library's list (the kit's Toolkit): a palette group the station offers, or an optional toolkit not
 *  installed. `count` is how many of its blocks the station offers. */
export type LibraryToolkit = {
  name: string;
  kind: string;
  installed: boolean;
  group: Shelf;
  count: number;
  description?: string;
  repo?: string;
  version?: string;
  blocks?: string[];
  /** Its own icon in place of the kit's mark (the kit's Toolkit.art): none yet. For the User toolkit (#82) and a toolkit
   *  that ships an icon (its toolkit.toml), once the station says so. */
  art?: ReactNode;
};

/** Every palette group as a toolkit on its shelf: the built-in packages, the station's own blocks, the optional toolkits
 *  installed; then the optional toolkits not installed. In the shelves' order, each shelf in groupsOf's. */
export function libraryToolkits(blocks: BlockDef[], toolkits: ToolkitStatus[]): LibraryToolkit[] {
  const optional = new Map(toolkits.filter((t) => !t.builtin).map((t) => [t.name, t]));
  const sent = toolkits.find((t) => t.builtin && t.packages)?.packages;
  // a station from before #195 names none: the preferred order's packages, as before
  const builtIn = new Set(sent ?? ORDER);
  const known = (v?: string) => (v && v !== "unknown" ? v : undefined);
  const offered = groupsOf(blocks).map((g): LibraryToolkit => {
    const count = blocks.filter((b) => groupOf(b) === g).length;
    const t = optional.get(g);
    if (builtIn.has(g)) return { name: g, kind: "built in", installed: true, group: "Built in", count };
    if (t) return { name: g, kind: "optional", installed: true, group: "Installed", count, description: t.description, repo: t.repo, version: known(t.version) };
    return { name: g, kind: "this station", installed: true, group: "This station", count };
  });
  const absent = [...optional.values()].filter((t) => !t.installed && !offered.some((o) => o.name === t.name)).map((t): LibraryToolkit => ({
    name: t.name, kind: "optional", installed: false, group: "Not installed", count: 0, description: t.description, repo: t.repo, version: t.default ?? t.versions?.[0], blocks: t.blocks,
  }));
  return [...offered, ...absent].map((t, i) => [t, i] as const)
    .sort(([a, i], [b, j]) => SHELVES.indexOf(a.group) - SHELVES.indexOf(b.group) || i - j).map(([t]) => t);
}
