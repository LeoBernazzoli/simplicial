// The run notch's words and its key visual (RunNotch.tsx; the kit's Notch and NotchKey, simplicial#204), from the run's
// state: no React, so tested on its own.
import { formatNumber, type NotchPeek } from "@paperboatlab/ui";
import type { RunState } from "./engine.ts";
import type { ReplayState } from "./replay.ts";
import { ENGINE, SOLVERS, solverOf } from "./runSettings.ts";
import type { RunSettings } from "./protocol.ts";

const f1 = (v: number) => v.toFixed(1);
const part = (v: number) => Math.min(1, Math.max(0, v));

/** Whether the open notch shows a failed run's error in place of its time and line: not while a new run runs, nor while
 *  the failed run replays (up to where it stopped, #289), when the playhead and the line take its place. */
export function failureShown(run: RunState | null, running: boolean, replay: ReplayState | null): boolean {
  return !running && run?.status === "failed" && !replay?.active;
}

/**
 * The run as the notch shows it at rest: none yet, ▶ Run; running, a ring and the grabber fill with its progress
 * (a run until cancelled has no end: the ring is full, no grabber), with its time; a replay, ▶ and the playhead;
 * done, ✓ and its length; failed, ⚠ in red; cancelled, ■ where it stopped. `duration`: the run's length, 0 until cancelled.
 */
export function peekOf(run: RunState | null, duration: number, replay: ReplayState | null): NotchPeek {
  if (!run) return { icon: "play", progress: 0, tone: "accent", text: "Run" };
  const at = run.simTime ?? run.progress * duration;
  if (run.status === "running")
    return duration > 0
      ? {
          ring: part(run.progress),
          progress: part(run.progress),
          tone: "accent",
          text: f1(run.progress * duration),
          unit: "s",
        }
      : { ring: 1, progress: null, tone: "accent", text: f1(at), unit: "s" };
  if (replay)
    return {
      icon: replay.playing ? "debug-pause" : "play",
      progress: replay.to > replay.from ? part((replay.time - replay.from) / (replay.to - replay.from)) : 1,
      tone: "accent",
      text: f1(replay.time),
      unit: "s",
    };
  if (run.status === "failed") return { icon: "error", progress: part(run.progress), tone: "danger", text: "failed" };
  if (run.status === "cancelled")
    return { icon: "debug-stop", progress: part(run.progress), tone: "accent", text: f1(at), unit: "s" };
  return { icon: "check", progress: 1, tone: "accent", text: f1(duration > 0 ? duration : at), unit: "s" };
}

/** The run's fidelity in a few words, beside the player (Run settings opens from it): "RK45 · dt 0.01 s". The step is
 *  rounded as the app's other numbers are (the kit's formatNumber): a 60 Hz station's 1/60 s reads "dt 0.01667 s". */
export function fidelity(value: RunSettings, defaults: RunSettings): string {
  const solver = SOLVERS.find(([s]) => s === solverOf(value, defaults))?.[1] ?? "";
  return [solver, `dt ${formatNumber(value.dt ?? defaults.dt ?? ENGINE.dt)} s`].filter(Boolean).join(" · ");
}
