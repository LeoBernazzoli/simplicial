// The run's one line (simplicial#204): while a run goes it fills with its progress; once a clock run is done it is the
// replay's timeline, played back at any speed: scrub it (drag, or ← → a sample at a time, Home and End, Space plays).
// The Board (its Scope and Graph traces cut at the playhead), the Station page and the 3D view follow the playhead
// (engine.ts `replay`, `sceneOf`). It sits in the run notch (RunNotch.tsx). A new run, or Esc, leaves the replay.
import { useRef } from "react";

export type ReplayControls = {
  seek: (t: number) => void;
  step: (direction: 1 | -1) => void;
  play: (playing: boolean) => void;
  speed: (speed: number) => void;
  loop: (loop: boolean) => void;
  exit: () => void;
};

/** The time of a span in words: two decimals under 10 s, else one. */
export const digitsOf = (from: number, to: number) => (to - from < 10 ? 2 : 1);

/**
 * `from`–`to` with the playhead (or the run's progress) at `time`. With `controls` it is the replay's slider; without,
 * the run's progress, to read only.
 */
export function RunLine({
  from,
  to,
  time,
  playing = false,
  controls,
}: {
  from: number;
  to: number;
  time: number;
  playing?: boolean;
  controls?: ReplayControls;
}) {
  const line = useRef<HTMLDivElement>(null);
  const pct = to > from ? Math.min(100, Math.max(0, ((time - from) / (to - from)) * 100)) : 0;
  const digits = digitsOf(from, to);
  const at = (x: number) => {
    const r = line.current!.getBoundingClientRect();
    controls?.seek(from + Math.min(1, Math.max(0, (x - r.left) / r.width)) * (to - from));
  };
  if (!controls) {
    return (
      <div
        className="replay-line live"
        role="progressbar"
        aria-label="Run progress"
        aria-valuemin={from}
        aria-valuemax={to}
        aria-valuenow={time}
      >
        <i className="done" style={{ width: `${pct}%` }} />
      </div>
    );
  }
  return (
    <div
      ref={line}
      className="replay-line"
      role="slider"
      tabIndex={0}
      aria-label="Replay position, s"
      aria-valuemin={from}
      aria-valuemax={to}
      aria-valuenow={time}
      aria-valuetext={`${time.toFixed(digits)} of ${to.toFixed(digits)} s`}
      title="Esc or a new run leaves the replay"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        at(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") controls.step(e.key === "ArrowLeft" ? -1 : 1);
        else if (e.key === "Home" || e.key === "End") controls.seek(e.key === "Home" ? from : to);
        else if (e.key === " ") controls.play(!playing);
        else return;
        e.preventDefault();
      }}
    >
      <i className="done" style={{ width: `${pct}%` }} />
      <i className="thumb" style={{ left: `${pct}%` }} />
    </div>
  );
}
