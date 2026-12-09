// The window's workspace: a folder or a hub, the page's server's (hubs.ts), with the user's home, the recent list every
// app shares, the hubs known, and the folder or hub on its way (Start, the well and Connect to a hub say so). What
// opens and closes one is App.tsx's.
import type { Hub } from "@paperboatlab/ui/hub";
import { useOpening, type RecentEntry } from "@paperboatlab/ui/workspace";
import { useState } from "react";
import { getRecent, type Served } from "./hubs.ts";

type Ws = Served["workspace"];

/** The hub `id` as the hubs known have it; else, the workspace's hub as the server names it; else just its id. */
export const hubIn = (hubs: Hub[], ws: Ws, id: string): Hub =>
  hubs.find((h) => h.id === id) ?? {
    id,
    name: ws?.hub === id ? ws.name : id,
    place: "local",
    path: ws?.hub === id ? ws.root : "",
  };

/** What closes with the workspace, as Unsaved says it: "the hub", "the folder", or nothing. */
export const closingOf = (ws: Ws) => (ws ? (ws.kind === "hub" ? "the hub" : "the folder") : undefined);

export function useWorkspace() {
  const [ws, setWs] = useState<Ws>(null);
  const [home, setHome] = useState<string>();
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [hubs, setHubs] = useState<Hub[]>([]);
  const opener = useOpening(); // a folder or hub on its way: Start, the well and Connect to a hub say so
  const hubOf = (id: string) => hubIn(hubs, ws, id);
  return {
    ws,
    setWs,
    home,
    setHome,
    recent,
    setRecent,
    hubs,
    setHubs,
    opener,
    /** Read the recent list again. */
    loadRecent: () =>
      void getRecent().then(
        (r) => setRecent(r.recent ?? []),
        () => {},
      ),
    hubOf,
    /** The workspace's hub, if it is one. */
    wsHub: ws?.kind === "hub" && ws.hub ? hubOf(ws.hub) : undefined,
    closing: closingOf(ws),
  };
}
