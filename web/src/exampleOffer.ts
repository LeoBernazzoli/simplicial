// The examples the window knows (Ctrl K's Open example: <name>, paperboat#72), and opening one: where it is, in a new
// window (`paperboat example open`). One of a package you don't have, from the indexes or a link, is offered first
// (paperboat#296, the kit's ExampleOffer: what the package adds, from its install's dry run); Install and open
// installs it as every install does, then opens it.
import { type Example, installOffer, offeredAddons, type OfferedAddon, type useToasts } from "@paperboatlab/ui";
import { useState } from "react";
import { failed as failure, toast } from "./docs.ts";
import { installPackage, listExamples, openExample, packagePlan } from "./hubs.ts";
import type { MessageId, Values } from "./messages.ts";

/** An example offered with the package to install for it, and what the package adds (once its dry run says). */
export type Offer = {
  id: string;
  name: string;
  pkg: string;
  version?: string;
  index?: string;
  adds?: OfferedAddon[];
};

/** `from`: the folder an example opens beside (the window's own example's, else the workspace's); `notes`: the
 *  window's toasts; `failed`: say an error there. */
export function useExampleOffer(
  from: string | undefined,
  notes: ReturnType<typeof useToasts>,
  failed: (id: MessageId, err: unknown, params?: Values) => void,
) {
  const [examples, setExamples] = useState<Example[]>([]);
  const [offer, setOffer] = useState<Offer | null>(null);
  const offerExample = (o: Offer) => {
    setOffer(o);
    const said = (adds: OfferedAddon[]) => setOffer((x) => (x && x.id === o.id ? { ...x, adds } : x));
    packagePlan(o.pkg).then(
      (plan) => said(offeredAddons(plan)),
      () => said([]),
    );
  };
  const openAnExample = (id: string) =>
    openExample(id, from).catch((e) => {
      const i = installOffer(e);
      if (!i) return failed("simplicial.msg.example-not-opened", e);
      offerExample({
        id,
        name: examples.find((x) => x.id === id)?.name ?? id.split("/").pop()!,
        pkg: i.package,
        version: i.version || undefined,
      });
    });
  const installAndOpen = (o: Offer) => {
    const t = notes.show({
      ...toast("simplicial.msg.package-installing", { package: o.pkg, line: `for the example ${o.name}` }),
      state: "working",
    });
    const version = o.version ?? examples.find((x) => x.id === o.id)?.version ?? "";
    installPackage(o.pkg, version, (line) =>
      notes.show({ id: t, ...toast("simplicial.msg.package-installing", { package: o.pkg, line }), state: "working" }),
    ).then(
      async () => {
        setExamples(await listExamples());
        notes.show({
          id: t,
          ...toast("simplicial.msg.package-installed", {
            package: o.pkg,
            version: version ? ` ${version}` : "",
            example: o.name,
          }),
        });
        await openAnExample(o.id);
      },
      (e) => notes.show({ id: t, ...failure("simplicial.msg.package-not-installed", e, { package: o.pkg }) }),
    );
  };
  return {
    examples,
    /** Read the examples again. */
    loadExamples: () => void listExamples().then(setExamples),
    offer,
    closeOffer: () => setOffer(null),
    offerExample,
    openAnExample,
    installAndOpen,
  };
}
