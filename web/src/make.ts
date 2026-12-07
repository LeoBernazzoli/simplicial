// Make a package from these… (paperboat#259, P7, #282): the words the kit's MakePackageDialog shows for the files chosen
// in the hub tree. Pure: what takes each file and what it becomes come from `paperboat package make --dry-run` (the page
// server's /__paperboat/package/make), Needs from each .pss's own toolkits. MakePackage.tsx draws it.
import type { MakeBecomes, MakeFile } from "@paperboatlab/ui/packages";
import type { MenuItem } from "@paperboatlab/ui";

/** `package make --dry-run --json`: each file and the kind that takes it (null: nothing does), the add-ons, the folder. */
export type Dry = {
  name: string; folder: string;
  files: { file: string; kind: string | null; label: string | null; by: string | null }[];
  addons: { kind: string; name: string; files: string[] }[];
  /** The page server's, on a dry run: the package of that name you have (`package list`'s row), or null. */
  installed?: { name: string; source: string; hub: string | null } | null;
};

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const ext = (p: string) => /\.[^./]+$/.exec(p)?.[0] ?? "";
/** A path in the folder or hub (`root`), as the tree names it. */
const inRoot = (abs: string, root: string) => (abs.startsWith(`${root.replace(/\/+$/, "")}/`) ? abs.slice(root.replace(/\/+$/, "").length + 1) : abs);

/** The dialog's Files: each with what takes it; a file nothing takes is greyed and never chosen. */
export const filesOf = (dry: Dry, root: string): MakeFile[] =>
  dry.files.map((f) => ({ path: inRoot(f.file, root), takes: f.label, chosen: !!f.kind }));

/** Add files…: the folder's files not listed yet, to ask the dry run what takes them (at most 500: what the server takes). */
export const othersToAsk = (entries: readonly { path: string; kind: string }[], files: readonly MakeFile[]): string[] =>
  entries.filter((e) => e.kind === "file" && !files.some((f) => f.path === e.path)).map((e) => e.path).slice(0, 500);

/** Add files…: those the dry run says something takes, unticked, after the files listed; a file nothing takes isn't added. */
export const addedFiles = (files: readonly MakeFile[], dry: Dry, root: string): MakeFile[] =>
  [...files, ...filesOf(dry, root).filter((f) => f.takes && !files.some((g) => g.path === f.path)).map((f) => ({ ...f, chosen: false }))];

/** It becomes: one row per add-on. A subsystem library's names are the shelf's (`mytools/tank`); another's, the CLI's. */
export function becomesOf(dry: Dry, files: MakeFile[], root: string, apps: Readonly<Record<string, string>>): MakeBecomes[] {
  return dry.addons.map((a) => {
    const of = a.files.map((f) => inRoot(f, root));
    const first = dry.files.find((f) => a.files.includes(f.file));
    const takes = files.find((f) => f.path === of[0])?.takes ?? first?.label ?? a.kind;
    const [, who] = (first?.by ?? "").split(" ");
    const by = who ? apps[who] ?? who : "";
    const exts = new Set(of.map(ext));
    return {
      goesTo: by ? `${takes} · ${by}` : takes,
      name: a.kind === "subsystem-library" ? of.map((p) => `${dry.name}/${base(p).replace(/\.pss$/i, "")}`).join(", ") : a.name || of.map(base).join(", "),
      from: of.length > 1 && exts.size === 1 ? `${of.length} ${[...exts][0]}` : of.map(base).join(", "),
    };
  });
}

/** The name taken (the kit's warning, "from …"): where the package of that name you have comes from: its index, its hub,
 *  or its folder or git URL. None when you have none, or when the dry run was asked for another name than `name`. */
export function takenFrom(dry: Dry | null, name: string): string | undefined {
  const have = dry?.name === name ? dry.installed : null;
  if (!have) return undefined;
  if (have.hub) return `hub ${have.hub}`;
  return /^index:(\S+)/.exec(have.source)?.[1] ?? (have.source || "elsewhere");
}

/** Needs: each toolkit the chosen .pss files use (at the range they were saved with), once, with the files using it. */
export function makeNeeds(pss: { path: string; toolkits?: { name: string; version?: string }[] }[]): { what: string; from: string }[] {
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

export const MAKE_LABEL = "Make a package from these…";
export const MAKE_WHY = "choose files in Show files first: Shift or Ctrl click";

/** The files menu's item (and the palette's): how many files, or why it can't yet. */
export function makeItem(files: readonly string[], run: () => void): MenuItem {
  return files.length
    ? { id: "make-package", label: MAKE_LABEL, meta: `${files.length} file${files.length === 1 ? "" : "s"}`, run }
    : { id: "make-package", label: MAKE_LABEL, run, disabled: true, why: MAKE_WHY };
}
