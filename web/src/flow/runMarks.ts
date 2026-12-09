// What the last run marks on the Flow canvas (flowContexts.ts's RunStates and OnBlocks): each block's state in it,
// and the blocks whose latest value is on. `litKey` is pure; web/test/runMarks.test.ts runs it.
import { useMemo } from "react";
import type { EngineState } from "../engine.ts";

/** The blocks whose latest value is on (a number above 0.5), one per line: a key that changes only when they do. */
export const litKey = (latest: EngineState["latest"]): string =>
  Object.entries(latest)
    .filter(([, v]) => (typeof v === "number" ? v > 0.5 : false))
    .map(([k]) => k)
    .join("\n");

/** The run's marks for the canvas: its blocks' states (`runStates`), and the blocks drawn lit (`on`, a lit Lamp). */
export function useRunMarks(state: EngineState) {
  const { active, failed, queued, cached, progress } = state;
  const runStates = useMemo(
    () => ({
      active: new Set(active),
      failed: new Set(failed),
      queued: new Set(queued),
      cached: new Set(cached),
      progress,
    }),
    [active, failed, queued, cached, progress],
  );
  const key = litKey(state.latest);
  const on = useMemo(() => new Set(key ? key.split("\n") : []), [key]);
  return { runStates, on };
}
