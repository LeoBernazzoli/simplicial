// The Flow's sample-time overlay (#126, View › Sample times): each block outlined in its resolved sample time's
// colour, as Simulink's (continuous black, discrete red, constant magenta), and a legend. From run.sample_times.

import type { SampleTimes as Times } from "../engine.ts";

const COLOUR = { continuous: "var(--sample-continuous)", discrete: "var(--sample-discrete)", constant: "var(--sample-constant)" } as const;
const fmt = (s: number) => `${Number(s.toPrecision(3))} s`;

export function SampleTimes({ times }: { times: Times }) {
  const rules = Object.entries(times).map(([id, t]) =>
    `.flow-canvas .react-flow__node[data-id="${CSS.escape(id)}"] > :first-child { outline: 2px solid ${COLOUR[t.kind]}; outline-offset: 3px; }`).join("\n");
  const kinds = new Map<string, string>();  // legend rows, in kind order: label → colour
  for (const k of ["continuous", "discrete", "constant"] as const)
    for (const t of Object.values(times)) if (t.kind === k) kinds.set(k === "discrete" && t.period ? `Discrete, ${fmt(t.period)}` : k[0].toUpperCase() + k.slice(1), COLOUR[k]);
  return (
    <>
      <style>{rules}</style>
      <div className="sample-legend" role="note" aria-label="Sample times">
        <b>Sample times</b>
        {kinds.size === 0 ? <span>Run the flow to see them</span>
          : [...kinds].map(([label, colour]) => <span key={label}><i style={{ background: colour }} />{label}</span>)}
      </div>
    </>
  );
}
