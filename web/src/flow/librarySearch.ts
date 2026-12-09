// The block library's lookups (BlockLibrary.tsx), pure: the palette groups in their order, a block's kind in
// words, a search over names first, then descriptions, ports and params, and the toolkits on their shelves; and the
// subsystems packages installed (paperboat#259, P7, #282), a card each under the package's name (mytools/tank).
import { rank } from "@paperboatlab/ui";
import type { ReactNode } from "react";
import type { BlockDef, SubsystemFile, ToolkitStatus } from "../protocol.ts";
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

/** Best matches first (the kit's rank): the name starting with the query, a word of it, the name containing it, then
 *  the rest (description, group, kind, ports and params). */
export function findBlocks(blocks: BlockDef[], query: string): BlockDef[] {
  return rank(blocks, query, (b) => [
    `${b.label} ${b.type}`,
    [
      b.description,
      b.group,
      kindWord(b),
      ...b.inputs.map((p) => p.id),
      ...b.outputs.map((p) => p.id),
      ...b.params.map((p) => p.id),
    ].filter((x): x is string => !!x),
  ]);
}

/** The library's shelves, in order: the headings of its toolkit list. The User toolkit is kept a place for the blocks a
 *  person imports (simplicial#82); nothing lands there yet. */
export const SHELVES = [
  "Built in",
  "This station",
  "Installed",
  "User toolkit",
  "Subsystems",
  "Not installed",
] as const;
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
export function libraryToolkits(
  blocks: BlockDef[],
  toolkits: ToolkitStatus[],
  subsystems: SubsystemCard[] = [],
): LibraryToolkit[] {
  const optional = new Map(toolkits.filter((t) => !t.builtin).map((t) => [t.name, t]));
  const sent = toolkits.find((t) => t.builtin && t.packages)?.packages;
  // a station from before #195 names none: the preferred order's packages, as before
  const builtIn = new Set(sent ?? ORDER);
  const known = (v?: string) => (v && v !== "unknown" ? v : undefined);
  const offered = groupsOf(blocks).map((g): LibraryToolkit => {
    const count = blocks.filter((b) => groupOf(b) === g).length;
    const t = optional.get(g);
    if (builtIn.has(g)) return { name: g, kind: "built in", installed: true, group: "Built in", count };
    if (t)
      return {
        name: g,
        kind: "optional",
        installed: true,
        group: "Installed",
        count,
        description: t.description,
        repo: t.repo,
        version: known(t.version),
      };
    return { name: g, kind: "this station", installed: true, group: "This station", count };
  });
  const absent = [...optional.values()]
    .filter((t) => !t.installed && !offered.some((o) => o.name === t.name))
    .map(
      (t): LibraryToolkit => ({
        name: t.name,
        kind: "optional",
        installed: false,
        group: "Not installed",
        count: 0,
        description: t.description,
        repo: t.repo,
        version: t.default ?? t.versions?.[0],
        blocks: t.blocks,
      }),
    );
  const packages = [...new Set(subsystems.map((c) => c.package))].map(
    (p): LibraryToolkit => ({
      name: p,
      kind: "subsystems",
      installed: true,
      group: "Subsystems",
      count: subsystems.filter((c) => c.package === p).length,
    }),
  );
  return [...offered, ...packages, ...absent]
    .map((t, i) => [t, i] as const)
    .sort(([a, i], [b, j]) => SHELVES.indexOf(a.group) - SHELVES.indexOf(b.group) || i - j)
    .map(([t]) => t);
}

/** A .pss a package installed, as the page server gives it (/__paperboat/subsystems: the `subsystem-library` add-on's
 *  files, $PAPERBOAT_HOME/subsystems/<package>/). */
export type ShelfPss = { package: string; file: string; pss: SubsystemFile };

/** One on the Subsystems shelf: `id` is its name under the package's (mytools/tank), never a block's type. */
export type SubsystemCard = {
  id: string;
  package: string;
  file: string;
  label: string;
  note?: string;
  ports: string;
  pss: SubsystemFile;
};

/** Its In or Out blocks: those at its top, not a nested group's. */
function portsOf(f: SubsystemFile, type: string) {
  const nested = new Set((f.flow.groups ?? []).flatMap((g) => g.nodes));
  return (
    f.flow.nodes
      .filter((n) => n.type === type && !nested.has(n.id))
      .map((n) => n.id)
      .join(", ") || "–"
  );
}

/** The cards, by package and then name. */
export const subsystemCards = (shelf: ShelfPss[]): SubsystemCard[] =>
  shelf
    .map((s) => ({
      id: `${s.package}/${s.file.replace(/\.pss$/i, "")}`,
      package: s.package,
      file: s.file,
      label: s.pss.label ?? s.pss.name,
      ...(s.pss.note ? { note: s.pss.note } : {}),
      ports: `${portsOf(s.pss, "inport")} → ${portsOf(s.pss, "outport")}`,
      pss: s.pss,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

/** Best matches first, as findBlocks: its name under the package's and its label, then its note and ports. */
export const findSubsystems = (cards: SubsystemCard[], query: string): SubsystemCard[] =>
  rank(cards, query, (c) => [`${c.id} ${c.label}`, [c.note, c.ports].filter((x): x is string => !!x)]);
