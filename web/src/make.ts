// Make a package from these… (paperboat#259, P7, #282): Simplicial's words for the kit's MakePackage (#340), which has
// the flow and the words every app shares (what takes each file, what it becomes, the name taken, Add files…): the lead,
// the licence's hint, the menu item's why, and Needs, each .pss's own toolkits. Pure; MakePackage.tsx gives them.
import { MAKE_LABEL, makeItem as kitMakeItem } from "@paperboatlab/ui/packages";
import type { MenuItem } from "@paperboatlab/ui";

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** Over the dialog's fields. */
export const MAKE_LEAD = "From Simplicial: the subsystems you selected. Add files of other kinds if you like.";

/** Beside the licence: a subsystems package alone is CC-BY-4.0; another mix, the kit's own words. */
export const makeLicenceHint = (kinds: string[]) =>
  kinds.length === 1 && kinds[0] === "subsystem-library" ? "subsystems: CC-BY-4.0; free, always" : undefined;

/** Needs: each toolkit the chosen .pss files use (at the range they were saved with), once, with the files using it. */
export function makeNeeds(
  pss: { path: string; toolkits?: { name: string; version?: string }[] }[],
): { what: string; from: string }[] {
  const by = new Map<string, { what: string; files: string[] }>();
  for (const f of pss)
    for (const t of f.toolkits ?? []) {
      const what = t.version ? `${t.name} ${t.version}` : t.name;
      const row = by.get(what) ?? { what, files: [] };
      row.files.push(base(f.path));
      by.set(what, row);
    }
  return [...by.values()].map((r) => ({ what: r.what, from: `from ${r.files.join(", ")}` }));
}

export { MAKE_LABEL };
export const MAKE_WHY = "choose files in Show files first: Shift or Ctrl click";

/** The files menu's item (and the palette's): how many files, or why it can't yet (the kit's, with Simplicial's why). */
export const makeItem = (files: readonly string[], run: () => void): MenuItem => kitMakeItem(files, run, MAKE_WHY);
