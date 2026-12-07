// Make a package from these… (paperboat#259, P7, #282): the files chosen in the hub tree (Show files: Shift or Ctrl
// click) in the kit's MakePackageDialog. What takes each file and what it becomes are `paperboat package make --dry-run`'s;
// Needs are the .pss files' own toolkits; a name you have a package of already is warned of (the dry run's `installed`);
// Add files… lists the folder's other files something takes, unticked.
// Make runs `package make` (into the hub's packages/ when the page works in a hub, else a folder you choose), then
// `package install --from` it when Install it for me now is on; one toast says how it went, with Show in Packages and
// Save as .pbpkg… (`package pack`).
import { useEffect, useMemo, useState } from "react";
import { MakePackageDialog, defaultLicence, packageNameWhy, type MakeFile } from "@paperboatlab/ui/packages";
import type { useToasts } from "@paperboatlab/ui";
import { installMade, listHub, makePackage, openPackages, packPackage, readPss, type Root } from "./hubs.ts";
import { addedFiles, becomesOf, filesOf, makeNeeds, othersToAsk, takenFrom, type Dry } from "./make.ts";

type Show = ReturnType<typeof useToasts>["show"];
type NoteAction = NonNullable<Parameters<Show>[0]["actions"]>[number];

const FOLDER_KEY = "simplicial.make.folder";  // the last folder made into: a convenience of this browser only
const remembered = () => { try { return localStorage.getItem(FOLDER_KEY) || undefined; } catch { return undefined; } };
const remember = (f: string) => { try { localStorage.setItem(FOLDER_KEY, f); } catch { /* private window */ } };
/** A name the CLI takes for a package: what the dry run is asked with until yours is one. */
const askName = (n: string) => (packageNameWhy(n) === null ? n : "package");
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MakePackage({ paths, root, rootPath, hub, apps, show, pickFolder, onClose }: {
  /** The chosen files, as paths in the folder or hub. */
  paths: string[];
  root: Root;
  /** The folder or hub's folder on this computer: the dry run's paths are under it. */
  rootPath: string;
  /** The hub's name, when the page works in one: Where offers its packages/ first. */
  hub?: string;
  /** An app's label by its manifest name: "Subsystems · Simplicial". */
  apps: Readonly<Record<string, string>>;
  show: Show;
  /** A folder to make it in, or to save the .pbpkg in: the window's dialog, or the typed path in a browser. */
  pickFolder: (title: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [dry, setDry] = useState<Dry | null>(null);
  const [files, setFiles] = useState<MakeFile[]>(paths.map((p) => ({ path: p, takes: null, chosen: false })));
  const [needs, setNeeds] = useState<{ what: string; from: string }[]>([]);
  const [licence, setLicence] = useState<string | null>(null);  // null: what the kinds start with
  const [where, setWhere] = useState<"hub" | "folder">(hub ? "hub" : "folder");
  const [folder, setFolder] = useState(remembered);
  const [installNow, setInstallNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const chosen = files.filter((f) => f.chosen && f.takes).map((f) => f.path);

  // what takes each file: once, as they were chosen
  useEffect(() => {
    makePackage({ name: "package", files: paths, dry: true }).then((d) => setFiles(filesOf(d, rootPath)),
      (e) => show({ title: "Can't read the files", detail: words(e), state: "failed" }));
    void Promise.all(paths.filter((p) => p.toLowerCase().endsWith(".pss")).map((p) => readPss(root, p).then((f) => ({ path: p, toolkits: f.toolkits }), () => ({ path: p }))))
      .then((pss) => setNeeds(makeNeeds(pss)));
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  // what it becomes, named as make names it: asked again as the name and the files change
  useEffect(() => {
    if (!chosen.length) return void setDry(null);
    const t = setTimeout(() => void makePackage({ name: askName(name), files: chosen, dry: true }).then(setDry, () => {}), 250);
    return () => clearTimeout(t);
  }, [name, chosen.join("\n")]);  // eslint-disable-line react-hooks/exhaustive-deps
  // Add files…: the folder's other files something takes, unticked, after yours
  const addFiles = async () => {
    try {
      const ask = othersToAsk(await listHub(root), files);
      if (ask.length) { const more = await makePackage({ name: "package", files: ask, dry: true }); setFiles((fs) => addedFiles(fs, more, rootPath)); }
    } catch (e) {
      show({ title: "Can't read the files", detail: words(e), state: "failed" });
    }
  };
  const becomes = useMemo(() => (dry ? becomesOf({ ...dry, name: askName(name) }, files, rootPath, apps) : []), [dry, files, name]);  // eslint-disable-line react-hooks/exhaustive-deps
  const kinds = [...new Set((dry?.addons ?? []).map((a) => a.kind))];
  const lic = licence ?? defaultLicence(kinds);
  const inHub = where === "hub" && !!hub;

  const make = async () => {
    setBusy(true);
    let made: { folder: string };
    try {
      made = await makePackage({ name, files: chosen, license: lic, ...(inHub ? {} : { to: folder }) });
    } catch (e) {
      setBusy(false);
      const why = words(e);
      return void show({ title: `${name} can't be made`, detail: `${why.split("\n")[0]} · nothing was written`, state: "failed" });
    }
    setBusy(false);
    if (!inHub && folder) remember(folder);
    onClose();
    const place = inHub ? `${hub}/packages/${name}` : made.folder;
    const n = kinds.length, addons = `${n} add-on${n === 1 ? "" : "s"}`;
    const save = async () => {
      const to = await pickFolder(`Save ${name}-0.1.0.pbpkg in`);
      if (!to) return;
      const id = show({ title: `Saving ${name}-0.1.0.pbpkg`, state: "working" });
      packPackage(made.folder, to).then((line) => show({ id, title: `Saved ${name}-0.1.0.pbpkg`, detail: line, state: "done" }),
        (e) => show({ id, title: `Can't save ${name}-0.1.0.pbpkg`, detail: words(e), state: "failed" }));
    };
    const keys: NoteAction[] = [{ label: "Show in Packages", run: () => void openPackages().catch(() => {}) }, { label: "Save as .pbpkg…", run: () => void save() }];
    if (!installNow) return void show({ title: `${name} 0.1.0 made`, detail: `in ${place} · ${addons}`, state: "done", actions: keys });
    const id = show({ title: `Making ${name}`, detail: `made in ${place} · installing it for you…`, state: "working" });
    try {
      await installMade(made.folder, (line) => show({ id, title: `Making ${name}`, detail: `made in ${place} · installing: ${line}`, state: "working" }));
      show({ id, title: `${name} 0.1.0 made`, detail: `in ${place} · installed for you · ${addons}`, state: "done", actions: keys });
    } catch (e) {
      show({ id, title: `${name} 0.1.0 made`, detail: `in ${place} · not installed: ${words(e).split("\n")[0]}`, state: "warning", actions: keys });
    }
  };

  return (
    <MakePackageDialog files={files} onToggle={(p) => setFiles((fs) => fs.map((f) => (f.path === p ? { ...f, chosen: !f.chosen } : f)))}
      onAddFiles={() => void addFiles()} lead="From Simplicial: the subsystems you selected. Add files of other kinds if you like."
      name={name} onName={setName} taken={takenFrom(dry, name)} becomes={becomes} needs={needs} licence={lic} onLicence={setLicence}
      licenceHint={kinds.length === 1 && kinds[0] === "subsystem-library" ? "subsystems: CC-BY-4.0; free, always" : undefined}
      hub={hub} where={inHub ? "hub" : "folder"} onWhere={setWhere} folder={folder}
      onPickFolder={() => void pickFolder("Where to make the package").then((f) => { if (f) { setFolder(f); setWhere("folder"); } })}
      installNow={installNow} onInstallNow={setInstallNow} busy={busy} onMake={() => void make()} onClose={onClose} />
  );
}
