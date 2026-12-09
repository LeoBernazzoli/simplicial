// Make a package from these… (paperboat#259, P7, #282): the files chosen in the hub tree (Show files: Shift or Ctrl
// click) in the kit's MakePackage, the flow every app shares (#340): what takes each file and what it becomes
// (`paperboat package make --dry-run`), a name you have a package of already warned of (the dry run's `installed`), Add
// files… (the folder's other files something takes, unticked), the make into the hub's packages/ or a folder, Install it
// for me now, and one toast with Show in Packages and Save as .pbpkg…. Simplicial gives its words (the lead, the
// licence's hint), Needs (the .pss files' own toolkits) and its page server's calls.
import { useEffect, useState } from "react";
import { MakePackage as KitMakePackage, type MakeCalls } from "@paperboatlab/ui/packages";
import type { useToasts } from "@paperboatlab/ui";
import { installMade, listHub, makePackage, openPackages, packPackage, readPss, type Root } from "./hubs.ts";
import { MAKE_LEAD, makeLicenceHint, makeNeeds } from "./make.ts";

type Show = ReturnType<typeof useToasts>["show"];

export function MakePackage({
  paths,
  root,
  rootPath,
  hub,
  apps,
  show,
  pickFolder,
  onClose,
}: {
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
  const [needs, setNeeds] = useState<{ what: string; from: string }[]>([]);
  useEffect(() => {
    void Promise.all(
      paths
        .filter((p) => p.toLowerCase().endsWith(".pss"))
        .map((p) =>
          readPss(root, p).then(
            (f) => ({ path: p, toolkits: f.toolkits }),
            () => ({ path: p }),
          ),
        ),
    ).then((pss) => setNeeds(makeNeeds(pss)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [calls] = useState<MakeCalls>(() => ({
    make: makePackage,
    install: installMade,
    pack: packPackage,
    openPackages,
    others: async () => (await listHub(root)).filter((e) => e.kind === "file").map((e) => e.path),
  }));
  return (
    <KitMakePackage
      paths={paths}
      root={rootPath}
      hub={hub}
      apps={apps}
      lead={MAKE_LEAD}
      licenceHint={makeLicenceHint}
      needs={needs}
      calls={calls}
      show={show}
      pickFolder={pickFolder}
      folderKey="simplicial.make.folder"
      onClose={onClose}
    />
  );
}
