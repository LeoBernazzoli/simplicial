// What the page tells in a toast (the kit's useToasts; ui-example.html §10): work in the background and its
// end. Losing the station (working while it reconnects, then done on the same toast), a run that ends in
// a fault, and a toolkit installed, updated or removed anywhere (paperboat#258): a station that uses it runs the
// blocks it loaded until it restarts, so the toast offers Restart station or Later; one it needs that was removed is
// said missing, with no Restart (it couldn't start without it). The Console keeps the lines; a
// failure's detail points there.
import { useEffect, useRef } from "react";
import type { Toast, ToastNews } from "@paperboatlab/ui";
import { engineSaid, toast } from "./docs.ts";
import type { EngineState } from "./engine.ts";

type Seen = Pick<EngineState, "connection" | "engine" | "run" | "failed"> &
  Partial<Pick<EngineState, "toolkits" | "toolkitChange" | "logs">>;
/** The words are the catalogue's (messages.ts). `restart`: the toast offers Restart station and Later. */
export type News = ToastNews & { about: "station" | "run" | "toolkit" | "engine"; restart?: boolean };

const FROM: Record<string, string> = { launcher: "the Launcher", terminal: "the terminal", simplicial: "Simplicial" };
// an app (paperboat app open sets PAPERBOAT_FROM to its name) by its name capitalised: julix → Julix
const fromWords = (f: string) =>
  f.startsWith("tui:") ? "the terminal" : (FROM[f] ?? (f ? f[0].toUpperCase() + f.slice(1) : "the terminal"));

/** The news between two states of the engine, if any. */
export function news(was: Seen, now: Seen): News[] {
  const out: News[] = [];
  if (was.connection === "open" && now.connection === "closed") {
    out.push({
      about: "station",
      ...toast("simplicial.msg.station-lost", { station: now.engine || "The station" }),
      state: "working",
    });
  } else if (was.connection !== "open" && now.connection === "open" && was.engine) {
    out.push({ about: "station", ...toast("simplicial.msg.station-back", { station: was.engine }) }); // engine set: it had said hello before
  }
  if (was.run && now.run?.id === was.run.id && was.run.status === "running" && now.run.status === "failed") {
    const why =
      now.connection !== "open"
        ? "The station went away mid-run"
        : now.failed.length
          ? `${now.failed[0]} failed`
          : "The station stopped it";
    out.push({ about: "run", ...toast("simplicial.msg.run-failed", { why }) });
  }
  const c = now.toolkitChange;
  if (c && c !== was.toolkitChange) {
    const names = [...c.added, ...c.removed].map((t) => t.name);
    // a toolkit this station imports: what it runs is the old blocks (or none) until it restarts
    const uses = (now.toolkits ?? []).some((t) => t.required && names.includes(t.name));
    const one = c.added[0] ?? c.removed[0];
    const updated = c.added.length > 0 && Boolean(c.package?.was);
    const v = one.version ? ` ${one.version}` : "";
    const station = now.engine ? `the station "${now.engine}"` : "the station";
    // a toolkit the station needs that went (and didn't come back at another version): a restart would fail on it
    const missing = (now.toolkits ?? [])
      .filter((t) => t.required && c.removed.some((r) => r.name === t.name) && !c.added.some((a) => a.name === t.name))
      .map((t) => t.name);
    const detail = missing.length
      ? `${station} needs ${missing.join(", ")} to start again; it keeps the blocks it loaded until then`
      : uses
        ? `${station} runs the old blocks until it restarts`
        : c.added.length
          ? "a station that uses it loads it when it starts"
          : "a station that used it needs it again to start";
    const offer = uses && !missing.length;
    const said = { what: detail, from: fromWords(c.from) };
    const t =
      names.length > 1
        ? toast("simplicial.msg.toolkits-changed", { count: names.length, names: names.join(", "), ...said })
        : !c.added.length
          ? toast("simplicial.msg.toolkit-removed", { name: one.name, ...said })
          : updated
            ? toast("simplicial.msg.toolkit-updated", { name: one.name, version: v || " a new version", ...said })
            : toast("simplicial.msg.toolkit-installed", { name: one.name, version: v, ...said });
    out.push({ about: "toolkit", ...t, state: uses ? "warning" : "done", ...(offer ? { restart: true } : {}) });
  }
  // an error the engine sent with its message's id (session.cpp): a toast with Learn more; while a run runs, the
  // run's own toast says it failed, and the Console has the line
  const logs = now.logs ?? [],
    before = was.logs ?? [];
  const last = logs.at(-1);
  if (
    logs !== before &&
    last &&
    last !== before.at(-1) &&
    last.level === "error" &&
    last.msg &&
    now.run?.status !== "running" &&
    !(was.run?.status === "running")
  ) {
    out.push({ about: "engine", ...engineSaid(last.msg, last.text) });
  }
  return out;
}

/** Shows the engine's news as toasts; the station's loss and its return are one toast. */
export function useNews(
  state: EngineState,
  show: (t: Omit<Toast, "id"> & { id?: number }) => number,
  restart?: () => void,
) {
  const was = useRef<Seen>(state);
  const lost = useRef<number | undefined>(undefined);
  useEffect(() => {
    for (const { about, restart: offer, ...t } of news(was.current, state)) {
      if (about === "toolkit") {
        show({
          ...t,
          ...(offer && restart
            ? {
                actions: [
                  { label: "Restart station", primary: true, run: restart },
                  { label: "Later", run: () => {} },
                ],
              }
            : {}),
        });
        continue;
      }
      if (about === "run" || about === "engine") {
        show(t);
        continue;
      }
      const id = show({ ...t, id: lost.current });
      lost.current = t.state === "working" ? id : undefined;
    }
    was.current = state;
  }, [state, show, restart]);
}
