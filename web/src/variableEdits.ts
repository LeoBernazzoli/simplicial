// What editing the Variables card does to the list, and to the blocks bound to it (Variables.tsx): pure, so it is tested.
import { freeName, renameInFormula, renameRef } from "@paperboatlab/ui/canvas";
import { isBlock, type FlowNode } from "./flow/flowModel.ts";
import type { Variable, Variables } from "./protocol.ts";

export { renameRef };

/** The canvas after a variable's rename (the Variables card's): each block whose params use `from` has them bound to
 *  `to`; every other node as it was. */
export const renamedIn = (nodes: FlowNode[], from: string, to: string): FlowNode[] =>
  nodes.map((n) =>
    isBlock(n) && Object.values(n.data.params).some((p) => JSON.stringify(p).includes(from))
      ? {
          ...n,
          data: {
            ...n.data,
            params: Object.fromEntries(Object.entries(n.data.params).map(([k, p]) => [k, renameRef(p, from, to)])),
          },
        }
      : n,
  );

/** A list with one variable changed: a rename also rewrites the formulas that use it. */
export function withVariable(list: Variables, name: string, next: Variable): Variables {
  return list.map((v) =>
    v.name === name
      ? next
      : next.name !== name && v.expr
        ? { ...v, expr: renameInFormula(v.expr, name, next.name) }
        : v,
  );
}

/** A new number variable, named so no other one has its name. */
export const newVariable = (list: Variables): Variable => ({ name: freeName("x", list), type: "number", value: 0 });

/** Another app's live variables (Julix's session) under the flow's own, as Simulink takes the base workspace under the
 *  model's: a name the flow has is the flow's, so the live one is `shadowed` (greyed in the card, never used). */
export function liveRows(own: Variables, live: Variables): { v: Variable; shadowed: boolean }[] {
  const mine = new Set(own.map((v) => v.name));
  return live.map((v) => ({ v, shadowed: mine.has(v.name) }));
}

/** Julix's variables as the station has them, then those only the page's server has (no station yet, or one Julix
 *  hasn't found): the same list once the page has handed them to its station. */
export function liveOf(station: Variables, page: Variables): Variables {
  const have = new Set(station.map((v) => v.name));
  return [...station, ...page.filter((v) => !have.has(v.name))];
}

/** What a param can be bound to: the flow's variables, then the live ones they don't hide and that carry a value. */
export function bindable(own: Variables, live: Variables): Variables {
  return [
    ...own,
    ...liveRows(own, live)
      .filter(({ v, shadowed }) => !shadowed && v.value !== undefined)
      .map(({ v }) => v),
  ];
}

/** The app a live source names ("julix" → "Julix"). */
export const sourceLabel = (source: string) => (source ? source[0].toUpperCase() + source.slice(1) : "another app");
