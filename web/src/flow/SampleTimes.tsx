// The Flow's sample-time overlay (#126, View › Sample times): each block outlined in its resolved sample time's
// colour, as Simulink's (continuous black, constant magenta, the discrete rates red, green, blue… fastest first),
// and a legend. From run.sample_times.

import type { SampleTimes as Times } from "../engine.ts";

const RATES = ["var(--sample-d1)", "var(--sample-d2)", "var(--sample-d3)", "var(--sample-d4)", "var(--sample-d5)"];
const fmt = (s: number) => `${Number(s.toPrecision(3))} s`;
type Time = Times[string];
const rateKey = (t: Time) => `${t.period ?? 0}:${t.offset ?? 0}`;

export function SampleTimes({ times }: { times: Times }) {
  // the discrete rates, fastest first (then by offset): each its colour, the slowest beyond the palette share the last
  const rates = [
    ...new Map(
      Object.values(times)
        .filter((t) => t.kind === "discrete")
        .map((t) => [rateKey(t), t]),
    ).values(),
  ].sort((a, b) => (a.period ?? 0) - (b.period ?? 0) || (a.offset ?? 0) - (b.offset ?? 0));
  const colour = (t: Time) =>
    t.kind === "continuous"
      ? "var(--sample-continuous)"
      : t.kind === "constant"
        ? "var(--sample-constant)"
        : RATES[
            Math.min(
              rates.findIndex((r) => rateKey(r) === rateKey(t)),
              RATES.length - 1,
            )
          ];
  const rules = Object.entries(times)
    .map(
      ([id, t]) =>
        `.flow-canvas .react-flow__node[data-id="${CSS.escape(id)}"] > :first-child { outline: 2px solid ${colour(t)}; outline-offset: 3px; }`,
    )
    .join("\n");
  const rows: [string, string][] = [];
  if (Object.values(times).some((t) => t.kind === "continuous"))
    rows.push(["Continuous", colour({ kind: "continuous" })]);
  for (const r of rates)
    rows.push([`Discrete, ${r.period ? fmt(r.period) : ""}${r.offset ? ` (offset ${fmt(r.offset)})` : ""}`, colour(r)]);
  if (Object.values(times).some((t) => t.kind === "constant")) rows.push(["Constant", colour({ kind: "constant" })]);
  return (
    <>
      <style>{rules}</style>
      <div className="sample-legend" role="note" aria-label="Sample times">
        <b>Sample times</b>
        {rows.length === 0 ? (
          <span>Run the flow to see them</span>
        ) : (
          rows.map(([label, c]) => (
            <span key={label}>
              <i style={{ background: c }} />
              {label}
            </span>
          ))
        )}
      </div>
    </>
  );
}
