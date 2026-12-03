// Subsystem and story files (`name.pss`, #235): one group's inside, its exposed parameters (its mask) and the toolkits
// its blocks need. Pure: reading and checking one, building one, and the self-contained rule a Save keeps: a param
// inside refers only to the file's own parameters, or is a value; never to a flow's, a station's or Julix's variable,
// and no block in it is linked to a station object. The shape is `SubsystemFile` in protocol.ts, from the schema.
import { graphProblem } from "@paperboatlab/ui/flowfile";
import { badName, inlineRef, isRef, namesIn } from "@paperboatlab/ui/canvas";
import type { Graph, ParamValue, SubsystemFile, Variable, Variables } from "../protocol.ts";

/** The format this app writes and reads. A newer file is refused. */
export const PSS_FORMAT = 1;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string";

/** A .pss's text as a subsystem file, or an error that says why not (for "Can't open x: …"). */
export function parsePss(text: string): SubsystemFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("it isn't a subsystem file (not JSON)");
  }
  if (!isObj(data) || data.paperboat === undefined) throw new Error('it isn\'t a subsystem file (no "paperboat" version)');
  const v = data.paperboat;
  if (!(typeof v === "number" && Number.isInteger(v) && v >= 1)) throw new Error('its "paperboat" version must be a whole number from 1');
  if (v > PSS_FORMAT) throw new Error(`it was saved by a newer Simplicial (subsystem format ${v}; this one reads ${PSS_FORMAT})`);
  const problem = fileProblem(data);
  if (problem) throw new Error(`it is damaged: ${problem}`);
  return data as SubsystemFile;
}

function fileProblem(p: Record<string, unknown>): string | null {
  if (p.kind !== "subsystem" && p.kind !== "story") return 'kind must be "subsystem" or "story"';
  if (!isText(p.name) || !p.name) return "it needs a name";
  for (const k of ["version", "note", "label"]) if (p[k] !== undefined && !isText(p[k])) return `${k} must be text`;
  if (p.toolkits !== undefined) {
    if (!Array.isArray(p.toolkits)) return "toolkits must be a list";
    for (const [i, t] of p.toolkits.entries()) if (!isObj(t) || !isText(t.name) || (t.version !== undefined && !isText(t.version))) return `toolkits[${i}] needs a name`;
  }
  if (p.params !== undefined) {
    if (!Array.isArray(p.params)) return "params must be a list";
    for (const [i, v] of p.params.entries()) {
      if (!isObj(v) || !isText(v.name) || !isText(v.type)) return `params[${i}] needs a name and a type`;
      // a default never refers to a variable: that is the flow's to set, on an instance
      if (v.value !== undefined && !["number", "boolean", "string"].includes(typeof v.value)) return `params[${i}]: its value must be a number, true or false, or text`;
      if (v.expr !== undefined && !isText(v.expr)) return `params[${i}]: its expr must be a formula`;
    }
  }
  return graphProblem(p.flow);
}

type Parts = Omit<SubsystemFile, "paperboat">;

/** The file for these parts, empty or absent ones left out, so it stays small and readable. */
export function buildPss(parts: Parts): SubsystemFile {
  const kept = Object.entries(parts).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length) && !(isObj(v) && !Object.keys(v).length));
  return { paperboat: PSS_FORMAT, ...Object.fromEntries(kept) } as SubsystemFile;
}

/** A value inside that comes from outside the file: block `node`'s param `param` uses `name`; `from` says whose
 *  it is (Julix, the flow…). A block linked to a station object has `param` "" and `name` its type; a parameter's
 *  formula default has `node` "" and `param` the parameter. */
export type Outside = { node: string; param: string; name: string; from: string };

/** The variables a param could name, and whose each is ("Julix", "the flow", "the station"). */
export type Known = { name: string; from: string }[];

/** Every place in `flow` that breaks the self-contained rule, given the file's `params`, in the blocks' order.
 *  `linked`: block types linked to a station object (their `BlockDef.linked`). */
export function outsideRefs(flow: Graph, params: Variables, known: Known, linked: (type: string) => boolean): Outside[] {
  const own = new Set(params.map((v) => v.name));
  const fromOf = (name: string) => known.find((k) => k.name === name)?.from ?? "nowhere known";
  const out: Outside[] = [];
  const check = (node: string, param: string, value: unknown) => {
    if (!isRef(value)) return;
    // a formula's own names (t, pi, sin…) are not variables
    const names = "var" in value ? [value.var] : namesIn(value.expr).filter((n) => !badName(n, []));
    for (const name of new Set(names)) if (!own.has(name)) out.push({ node, param, name, from: fromOf(name) });
  };
  for (const n of flow.nodes) {
    if (linked(n.type)) out.push({ node: n.id, param: "", name: n.type, from: "a station object" });
    for (const [k, v] of Object.entries(n.params ?? {})) check(n.id, k, v);
  }
  // a parameter's formula default may use the file's other parameters only
  for (const p of params) if (p.expr !== undefined) check("", p.name, { expr: p.expr });
  // a nested .pss's values are set here, so they keep the rule too
  for (const g of flow.groups ?? []) for (const [k, v] of Object.entries(g.values ?? {})) check(g.id, k, v);
  return out;
}

/** The fields of a variable a parameter keeps: not how a flow shows it (Board, dock, live). */
export function asParam(v: Variable): Variable {
  const { exposed: _e, dock: _d, tunable: _t, ...kept } = v;
  return kept;
}

/** Make `name` one of the file's parameters, with `v`'s value (or formula), unit and limits as its default. */
export function exposeAs(params: Variables, v: Variable): Variables {
  return params.some((p) => p.name === v.name) ? params : [...params, asParam(v)];
}

/** `flow` with every use of `name` replaced by its value `value` (the file no longer refers to it). */
export function inlineAs(flow: Graph, name: string, value: number | boolean | string): Graph {
  const fix = (ps: Record<string, ParamValue> | undefined) => ps && Object.fromEntries(Object.entries(ps).map(([k, p]) => [k, inlineRef(p, name, value)]));
  return {
    ...flow,
    nodes: flow.nodes.map((n) => (n.params ? { ...n, params: fix(n.params) } : n)),
    ...(flow.groups ? { groups: flow.groups.map((g) => (g.values ? { ...g, values: fix(g.values) } : g)) } : {}),
  };
}

/** `params` with every formula default's use of `name` replaced by its value `value`. */
export function inlineDefault(params: Variables, name: string, value: number | boolean | string): Variables {
  return params.map((p) => {
    if (p.expr === undefined) return p;
    const v = inlineRef({ expr: p.expr }, name, value);
    return isRef(v) && "expr" in v ? { ...p, expr: v.expr } : p;
  });
}
