// The replay bar: a finished run on a timeline. A run goes as fast as it can by default; this plays it back at any
// speed: play and pause, scrub (drag the line, or ← → a sample at a time), the speed, loop, and back to the run's end.
// The Board (its Scope and Graph traces cut at the playhead), the Station page and the 3D view follow the playhead
// (engine.ts `replay`, `sceneOf`). Floats just above the run dock, on its look; the kit's keys and icons.
import { useRef } from "react";
import { Key } from "@paperboatlab/ui";
import type { ReplayState } from "./replay.ts";
import { REPLAY_SPEEDS } from "./replay.ts";

export type ReplayControls = {
  seek: (t: number) => void;
  step: (direction: 1 | -1) => void;
  play: (playing: boolean) => void;
  speed: (speed: number) => void;
  loop: (loop: boolean) => void;
  exit: () => void;
};

/** `replay`: the replay going on, null before one starts (the bar then stands at the run's end, `span`). */
export function ReplayBar({ replay, span, controls }: { replay: ReplayState | null; span: [number, number]; controls: ReplayControls }) {
  const line = useRef<HTMLDivElement>(null);
  const [from, to] = replay ? [replay.from, replay.to] : span;
  const time = replay?.time ?? to, playing = !!replay?.playing, speed = replay?.speed ?? 1, loop = !!replay?.loop;
  const pct = to > from ? ((time - from) / (to - from)) * 100 : 100;
  const at = (x: number) => {
    const r = line.current!.getBoundingClientRect();
    controls.seek(from + Math.min(1, Math.max(0, (x - r.left) / r.width)) * (to - from));
  };
  const digits = to - from < 10 ? 2 : 1;
  return (
    <div className="dock replay-bar" role="group" aria-label="Replay">
      <Key size="sm" kind="quiet" round icon={playing ? "debug-pause" : "play"} label={playing ? "Pause the replay" : "Replay the run"} onClick={() => controls.play(!playing)} />
      <span className="replay-time" aria-label="Replay time">{time.toFixed(digits)} <i>/</i> {to.toFixed(digits)} s</span>
      <div ref={line} className="replay-line" role="slider" tabIndex={0} aria-label="Replay position, s" aria-valuemin={from} aria-valuemax={to} aria-valuenow={time}
        aria-valuetext={`${time.toFixed(digits)} of ${to.toFixed(digits)} s`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e.clientX); }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e.clientX); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") controls.step(e.key === "ArrowLeft" ? -1 : 1);
          else if (e.key === "Home" || e.key === "End") controls.seek(e.key === "Home" ? from : to);
          else if (e.key === " ") controls.play(!playing);
          else return;
          e.preventDefault();
        }}>
        <i className="done" style={{ width: `${pct}%` }} /><i className="thumb" style={{ left: `${pct}%` }} />
      </div>
      <span className="run-options">{/* the kit's well, as the dock's speed */}
        <select aria-label="Replay speed" title="Replay speed, times real time" value={speed} onChange={(e) => controls.speed(Number(e.target.value))}>
          {REPLAY_SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
        </select>
      </span>
      <Key size="sm" kind="quiet" round icon="debug-restart" label={loop ? "Loop: on" : "Loop: off"} aria-pressed={loop} onClick={() => controls.loop(!loop)} />
      {replay && <Key size="sm" kind="quiet" onClick={controls.exit} title="Leave the replay: the Board and the Station as the run left them">Done</Key>}
    </div>
  );
}
