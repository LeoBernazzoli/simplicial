// The installed toolkits' web parts as the page holds them (#400, QA B1): the kit's loader, asked again whenever parts
// may have come since (a station's hello: its module's build placed its toolkits' parts; a toolkit installed), taking
// only those it hasn't tried yet, so none is imported or registered twice. `version` goes up with each that registers,
// and those subscribed (the Board) draw again, so a face placed after the page loaded shows without a reload.
import { loadWebParts, type WebPartLoad, type WebPartOptions } from "@paperboatlab/ui/webparts";

export type WebPartsLoader = {
  /** Load the parts listed now that weren't before; the result names only those. Calls made meanwhile wait their turn. */
  load: () => Promise<WebPartLoad[]>;
  /** Goes up each time a load registered a part. */
  version: () => number;
  subscribe: (on: () => void) => () => void;
};

export function webPartsLoader<Host>(o: WebPartOptions<Host>): WebPartsLoader {
  const tried = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  let last: Promise<unknown> = Promise.resolve();
  const get = o.fetch ?? ((url: string) => fetch(url, { credentials: "same-origin" }));
  // the list without the parts already tried (loaded, or failed: said once in the console)
  const fresh = async (url: string): Promise<Response> => {
    const r = await get(url);
    if (!r.ok) return r;
    const listed: unknown = await r.json();
    const left = Array.isArray(listed)
      ? listed.filter((p) => !(p && typeof p === "object" && tried.has((p as { name?: unknown }).name as string)))
      : listed;
    return new Response(JSON.stringify(left), { headers: { "content-type": "application/json" } });
  };
  const once = async () => {
    const loads = await loadWebParts({ ...o, fetch: fresh });
    for (const l of loads) tried.add(l.name);
    if (loads.some((l) => !l.error)) {
      version++;
      for (const on of [...listeners]) on();
    }
    return loads;
  };
  return {
    load: () => {
      const next = last.then(once, once);
      last = next.catch(() => {});
      return next;
    },
    version: () => version,
    subscribe: (on) => {
      listeners.add(on);
      return () => void listeners.delete(on);
    },
  };
}
