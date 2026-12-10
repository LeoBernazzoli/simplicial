// ?open=<hub>:<path>: the flow the window's address asks for, opened once the station has said hello (it survives a
// station switch), or without one; no hub: the folder the page's server works in. A window opened on a file with no
// station of its own (Malachite's Open in Simplicial) goes straight to the flow's station.
import { useEffect, useRef } from "react";
import {
  findStation,
  getWorkspace,
  readFlow,
  rootOf,
  type OpenedFile,
  type Place,
  type Root,
  type Served,
} from "./hubs.ts";
import type { MessageId, Values } from "./messages.ts";
import type { StationFlow, StationFlow0 } from "./protocol.ts";
import { toSearch, type Opening } from "./stationLink.ts";

/** Whether the address's flow can open now: `null` not yet (or nothing to open); `first`, the window has no station
 *  of its own and goes to the flow's. Else the station's starter first: graph.load ends it (variables.load and
 *  station.load come before it), so no timer. */
export function openNow(
  a: Opening,
  s: { booted: boolean; engine: string; starter: unknown },
): { first: boolean } | null {
  const first = !a.station && !a.start && !a.nostation;
  return a.open && (a.nostation || first || (s.booted && s.engine && s.starter)) ? { first } : null;
}

/** The address once the flow is asked for: a reload doesn't ask again (unsaved work comes back as Restore); without a
 *  station, the flow stays in it (there is nothing else to show). */
export const afterOpen = (a: Opening, now: string) =>
  `?${toSearch({ station: a.station, nostation: !!a.nostation, ...(a.nostation ? { open: a.open } : {}) }, now)}`;

/** Open the address's flow (`address`) once, when it can: `take` opens it on this window's station (`use`, `auto`,
 *  `started` as stationLink.ts says), `switchTo` goes to its own; `setWs`: the workspace as the server has it now;
 *  `done`: it has been asked for (the Start page may show); `failed`: say an error. */
export function useOpenOnStart(
  address: Opening,
  s: { booted: boolean; engine: string; starter: unknown },
  {
    setWs,
    take,
    switchTo,
    done,
    failed,
  }: {
    setWs: (ws: Served["workspace"]) => void;
    take: (
      doc: StationFlow | StationFlow0,
      at: OpenedFile,
      use?: boolean,
      auto?: boolean,
      started?: boolean,
    ) => Promise<unknown>;
    switchTo: (to: Place, open: OpenedFile | null, o?: { use?: boolean }) => Promise<boolean>;
    done: () => void;
    failed: (id: MessageId, err: unknown, params?: Values) => void;
  },
) {
  const opening = useRef(false);
  useEffect(() => {
    const o = address.open;
    const now = openNow(address, s);
    if (!o || opening.current || !now) return;
    opening.current = true;
    void (async () => {
      try {
        const served = await getWorkspace();
        setWs(served.workspace);
        const root: Root | undefined = o.hub ? { hub: o.hub } : rootOf(served.workspace);
        if (!root) throw new Error("no folder open");
        if (now.first) {
          const f = await findStation({ ...root, path: o.path });
          // the station the flow itself points to: take it whatever it names (`use`); on its way, the page reloads there
          if ("found" in f && (await switchTo(f.found, { ...root, path: o.path }, { use: true }))) return;
        }
        // auto once: after the switch (?start=) the flow is on its station; a mismatch then asks, it doesn't loop
        await take(
          await readFlow(root, o.path),
          { ...root, path: o.path },
          address.use,
          !address.start,
          !!address.start,
        );
      } catch (e) {
        failed("simplicial.msg.not-opened", e, { name: o.path });
      }
      done();
      window.history.replaceState(window.history.state, "", afterOpen(address, location.search));
    })();
  }, [s.booted, s.engine, s.starter]); // eslint-disable-line react-hooks/exhaustive-deps -- once
}
