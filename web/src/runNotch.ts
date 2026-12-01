// The run notch's words and its key visual (RunNotch.tsx; the kit's Notch and NotchKey, simplicial#204), from the run's
// state: no React, so tested on its own.
import type { IconName } from "@paperboatlab/ui";
import type { RunState } from "./engine.ts";
import type { ReplayState } from "./replay.ts";
import { ENGINE, SOLVERS, solverOf } from "./runSettings.ts";
import type { RunSettings } from "./protocol.ts";

/** The key visual at rest: a glyph (or a ring that fills while running), the grabber's fill (null: none), the words. */
export type Peek = { icon?: IconName; ring?: number; progress: number | null; tone: "accent" | "danger"; time: string; unit?: string };

const f1 = (v: number) => v.toFixed(1);
const part = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The run as the notch shows it at rest: none yet, ▶ Run; running, a ring and the grabber fill with its progress
 * (a run until cancelled has no end: the ring is full, no grabber), with its time; a replay, ▶ and the playhead;
 * done, ✓ and its length; failed, ⚠ in red; cancelled, ■ where it stopped. `duration`: the run's length, 0 until cancelled.
 */
export function peekOf(run: RunState | null, duration: number, replay: ReplayState | null): Peek {
  if (!run) return { icon: "play", progress: 0, tone: "accent", time: "Run" };
  const at = run.simTime ?? run.progress * duration;
  if (run.status === "running") return duration > 0
    ? { ring: part(run.progress), progress: part(run.progress), tone: "accent", time: f1(run.progress * duration), unit: "s" }
    : { ring: 1, progress: null, tone: "accent", time: f1(at), unit: "s" };
  if (replay) return { icon: replay.playing ? "debug-pause" : "play", progress: replay.to > replay.from ? part((replay.time - replay.from) / (replay.to - replay.from)) : 1, tone: "accent", time: f1(replay.time), unit: "s" };
  if (run.status === "failed") return { icon: "error", progress: part(run.progress), tone: "danger", time: "failed" };
  if (run.status === "cancelled") return { icon: "debug-stop", progress: part(run.progress), tone: "accent", time: f1(at), unit: "s" };
  return { icon: "check", progress: 1, tone: "accent", time: f1(duration > 0 ? duration : at), unit: "s" };
}

/** The run's fidelity in a few words, beside the player (Run settings opens from it): "RK45 · dt 0.01 s". */
export function fidelity(value: RunSettings, defaults: RunSettings): string {
  const solver = SOLVERS.find(([s]) => s === solverOf(value, defaults))?.[1] ?? "";
  return [solver, `dt ${value.dt ?? defaults.dt ?? ENGINE.dt} s`].filter(Boolean).join(" · ");
}
