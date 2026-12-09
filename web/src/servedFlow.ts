// The flow file the station was started with (`paperboat open f.psf`, psf.load; #261), opened on its starter as File ›
// Open opens one. Once per page (a reload too: kept in this tab's session storage): the station sends it again after
// every hello (a reconnect, a restart with --psf kept), and that must not put it back over what the user did since.
import { useEffect, useRef } from "react";
import type { EngineState } from "./engine.ts";

type Served = NonNullable<EngineState["served"]>;

/** Where this tab keeps the last file the station sent. */
export const SERVED = "simplicial.served";

/** The file the station sent, as text: the same file sent again has the same key. */
export const servedKey = (served: Served) => `${served.name ?? ""}\n${JSON.stringify(served.psf)}`;

/** Whether `key` is new to this page: not the last one (`last`, this load's) nor the one kept in `storage` (this tab's,
 *  across reloads). A new one is kept in both. Without storage, once per load of the page. */
export function firstTime(
  key: string,
  last: { current: string | null },
  storage: () => Pick<Storage, "getItem" | "setItem">,
): boolean {
  let seen: string | null = null;
  try {
    seen = storage().getItem(SERVED);
  } catch {
    /* no storage: once per load of the page */
  }
  if (key === last.current || key === seen) return false;
  last.current = key;
  try {
    storage().setItem(SERVED, key);
  } catch {
    /* as above */
  }
  return true;
}

/** Open the file the station sends (`served`) with `open`, once per page. */
export function useServedFlow(served: EngineState["served"], open: (served: Served) => void) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (served && firstTime(servedKey(served), last, () => sessionStorage)) open(served);
  }, [served]); // eslint-disable-line react-hooks/exhaustive-deps -- once per file the station sends
}
