// Subsystem and story files (`name.pss`, #235): one group's inside, its exposed parameters (its mask) and the toolkits
// its blocks need. Pure: reading and checking one, building one, and the self-contained rule a Save keeps: a param
// inside refers only to the file's own parameters, or is a value; never to a flow's, a station's or Julix's variable,
// and no block in it is linked to a station object. The shape is `SubsystemFile` in protocol.ts, from the schema.
import { graphProblem } from "@paperboatlab/ui/flowfile";
import { badName, inlineRef, isRef, namesIn } from "@paperboatlab/ui/canvas";
import type { BlockDef, Graph, ParamDef, ParamValue, SubsystemFile, ToolkitNeed, ToolkitStatus, Variable, Variables } from "../protocol.ts";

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
  const fromOf = (name: string) => known.find((k) => k.name === name)?.from ?? "nowhere known";
  const groups = new Map((flow.groups ?? []).map((g) => [g.id, g]));
  const groupOf = new Map((flow.groups ?? []).flatMap((g) => g.nodes.map((n) => [n, g.id] as const)));
  // the names usable inside group `id` (undefined: the top): the file's parameters and every enclosing group's mask
  const scope = (id: string | undefined) => {
    const names = new Set(params.map((v) => v.name));
    for (let g = id ? groups.get(id) : undefined, d = 0; g && d < 64; g = g.parent ? groups.get(g.parent) : undefined, d++) g.mask?.forEach((m) => names.add(m.name));
    return names;
  };
  const out: Outside[] = [];
  const check = (node: string, param: string, value: unknown, own: Set<string>) => {
    if (!isRef(value)) return;
    // a formula's own names (t, pi, sin…) are not variables
    const names = "var" in value ? [value.var] : namesIn(value.expr).filter((n) => !badName(n, []));
    for (const name of new Set(names)) if (!own.has(name)) out.push({ node, param, name, from: fromOf(name) });
  };
  for (const n of flow.nodes) {
    if (linked(n.type)) out.push({ node: n.id, param: "", name: n.type, from: "a station object" });
    const own = scope(groupOf.get(n.id));
    for (const [k, v] of Object.entries(n.params ?? {})) check(n.id, k, v, own);
  }
  // a parameter's formula default may use the file's other parameters only (a nested mask's: its own and the outer)
  const top = scope(undefined);
  for (const p of params) if (p.expr !== undefined) check("", p.name, { expr: p.expr }, top);
  for (const g of flow.groups ?? []) {
    const own = scope(g.id);
    for (const m of g.mask ?? []) if (m.expr !== undefined) check(g.id, m.name, { expr: m.expr }, own);
    // a nested group's values are set here, from the scope it sits in
    const outer = scope(g.parent);
    for (const [k, v] of Object.entries(g.values ?? {})) check(g.id, k, v, outer);
  }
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

// ---- The toolkit check: which optional toolkits a file's blocks come from, and whether this station has them ----

const semver = (v?: string) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v ?? "");
  return m ? [+m[1], +m[2], +m[3]] : null;
};
const cmp = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Whether `version` is in `range`: "^0.3.1" is 0.3.1 or newer with the same major (the owner's rule for .pss, #235,
 *  so 0.x is not locked to its minor as npm's caret is), ">=0.3.1" that or newer, "0.3.1" (or "=0.3.1") that one. No
 *  range, or a version that isn't one (dev), fits; a range this can't read fits nothing. */
export function fits(version: string | undefined, range: string | undefined): boolean {
  if (!range) return true;
  const have = semver(version);
  if (!have) return true;
  const m = /^(\^|>=|=)?\s*(.+)$/.exec(range.trim()), want = semver(m?.[2]);
  if (!m || !want) return false;
  return m[1] === "^" ? have[0] === want[0] && cmp(have, want) >= 0 : m[1] === ">=" ? cmp(have, want) >= 0 : cmp(have, want) === 0;
}

/** The optional toolkits `types` come from, each at ^ its installed version: a block's palette group is its toolkit
 *  (the station's `toolkits.status`, from the registry's manifest); built-in packages and the station's own blocks
 *  are left out. `unknown`: types this station doesn't have (lost blocks), whose toolkit can't be told. */
export function neededToolkits(types: string[], blocks: BlockDef[], toolkits: ToolkitStatus[]): { toolkits: ToolkitNeed[]; unknown: string[] } {
  const optional = new Map(toolkits.filter((t) => !t.builtin).map((t) => [t.name, t]));
  const out = new Map<string, ToolkitNeed>(), unknown = new Set<string>();
  for (const type of types) {
    const def = blocks.find((b) => b.type === type);
    const t = optional.get(def?.group ?? "") ?? [...optional.values()].find((x) => x.blocks?.includes(type));
    if (!def && !t) unknown.add(type);
    if (!t || out.has(t.name)) continue;
    out.set(t.name, semver(t.version) ? { name: t.name, version: `^${t.version}` } : { name: t.name });
  }
  return { toolkits: [...out.values()].sort((a, b) => a.name.localeCompare(b.name)), unknown: [...unknown] };
}

/** A needed toolkit this station can't offer as it is: not in the registry, not installed, or a version out of range.
 *  `install` is a version to offer that fits: the newest listed, else the registry's default when it fits; none when
 *  nothing known fits (`problem` then says what is wrong, and nothing is offered). */
export type ToolkitGap = { name: string; want?: string; have?: string; problem: "unknown" | "missing" | "old" | "newer"; install?: string };

export function toolkitGaps(needs: ToolkitNeed[], toolkits: ToolkitStatus[]): ToolkitGap[] {
  const gaps: ToolkitGap[] = [];
  for (const n of needs) {
    const t = toolkits.find((x) => !x.builtin && x.name === n.name);
    const want = n.version ? { want: n.version } : {};
    if (!t) { gaps.push({ name: n.name, ...want, problem: "unknown" }); continue; }
    if (t.installed && fits(t.version, n.version)) continue;
    const have = semver(t.version), floor = semver(n.version?.replace(/^(\^|>=|=)\s*/, ""));
    const newer = t.installed && !!have && !!floor && have[0] > floor[0];
    const install = newer ? undefined : [...(t.versions ?? []), ...(t.default ? [t.default] : [])].find((v) => semver(v) && fits(v, n.version) && v !== t.version);
    gaps.push({ name: n.name, ...want, ...(t.installed ? { have: t.version } : {}), problem: !t.installed ? "missing" : newer ? "newer" : "old", ...(install ? { install } : {}) });
  }
  return gaps;
}

// ---- A group's parameters (its mask), and a group as a file ----

/** `value` with each name in `scope` replaced by what it stands for (a value, or a reference outside). */
export function substitute(value: ParamValue, scope: Map<string, ParamValue>): ParamValue {
  if (!isRef(value)) return value;
  if ("var" in value) return scope.has(value.var) ? scope.get(value.var)! : value;
  const text = (v: ParamValue) => (typeof v === "boolean" ? (v ? "1" : "0") : isRef(v) ? ("var" in v ? v.var : v.expr) : String(v));
  return { expr: value.expr.replace(/(?<![\w.])[A-Za-z_]\w*/g, (w) => (scope.has(w) ? `(${text(scope.get(w)!)})` : w)) };
}

/** The graph with every group's parameters filled in, innermost first: a block takes its group's values (or defaults),
 *  then what is left is an enclosing group's, as Save allows (outsideRefs), so stations see plain values and the flow's
 *  own variables only, never a name a group defines. `only`: that group's alone (it is being ungrouped), its names
 *  reaching every block inside it but those a nested group defines itself. */
export function resolveMasks(graph: Graph, only?: string): Graph {
  const groups = graph.groups ?? [];
  if (!groups.some((g) => g.mask?.length)) return graph;
  const byId = new Map(groups.map((g) => [g.id, g]));
  const parents = (id: string | undefined) => { const out: string[] = []; for (let p = id, d = 0; p && d < 64; p = byId.get(p)?.parent, d++) out.push(p); return out; };
  const params = new Map(graph.nodes.map((n) => [n.id, { ...n.params }]));
  const values = new Map(groups.map((g) => [g.id, { ...g.values }]));
  const groupOf = new Map(groups.flatMap((g) => g.nodes.map((n) => [n, g.id] as const)));
  for (const g of [...groups].sort((a, b) => parents(b.id).length - parents(a.id).length)) {
    if (!g.mask?.length || (only && g.id !== only)) continue;
    const scope = new Map<string, ParamValue>();
    const own = values.get(g.id)!;
    for (const m of g.mask) {
      const v = own[m.name] ?? (m.expr !== undefined ? { expr: m.expr } : m.value);
      if (v !== undefined) scope.set(m.name, v);
    }
    // a default may be a formula over the group's other parameters
    for (let i = 0; i < g.mask.length; i++) for (const [k, v] of scope) scope.set(k, substitute(v, new Map([...scope].filter(([n]) => n !== k))));
    // the names left at `from` (a group inside g, or g) that are g's: alone (ungrouping), less those a group between defines
    const at = (from: string | undefined) => {
      const chain = parents(from);
      if (!chain.includes(g.id)) return null;
      if (!only) return scope;
      const shadow = new Set(chain.slice(0, chain.indexOf(g.id)).flatMap((x) => byId.get(x)?.mask?.map((m) => m.name) ?? []));
      return new Map([...scope].filter(([n]) => !shadow.has(n)));
    };
    for (const [id, p] of params) { const sc = at(groupOf.get(id)); if (sc) for (const k of Object.keys(p)) p[k] = substitute(p[k], sc); }
    for (const c of groups) { if (c.id === g.id) continue; const sc = at(c.parent); if (sc) { const v = values.get(c.id)!; for (const k of Object.keys(v)) v[k] = substitute(v[k], sc); } }
  }
  return {
    ...graph,
    nodes: graph.nodes.map((n) => (n.params ? { ...n, params: params.get(n.id) } : n)),
    groups: groups.map((g) => (g.values ? { ...g, values: values.get(g.id) } : g)),
  };
}

/** Group `id` of a flow (`toFlow`'s: places on the whole canvas) as a .pss's parts: its blocks, groups and wires at any
 *  depth, placed from its top-left; wires from outside, which reach it through its In and Out blocks, left out. */
export function pssFrom(flow: Graph, id: string): Omit<SubsystemFile, "paperboat" | "name"> {
  const g = (flow.groups ?? []).find((x) => x.id === id);
  if (!g || g.kind === "visual") throw new Error(`${id} is not a subsystem or story`);
  const inner = new Set<string>([id]);
  for (let grew = true; grew;) { grew = false; for (const x of flow.groups ?? []) if (x.parent && inner.has(x.parent) && !inner.has(x.id)) { inner.add(x.id); grew = true; } }
  const groups = (flow.groups ?? []).filter((x) => x.id !== id && inner.has(x.id));
  const blocks = new Set([g, ...groups].flatMap((x) => x.nodes));
  const [ox, oy] = g.pos ?? [0, 0];
  const at = (p?: [number, number]) => (p ? { pos: [p[0] - ox, p[1] - oy] as [number, number] } : {});
  return {
    kind: g.kind,
    label: g.label,
    params: g.mask,
    flow: {
      nodes: flow.nodes.filter((n) => blocks.has(n.id)).map((n) => ({ ...n, ...at(n.pos) })),
      edges: flow.edges.filter((e) => blocks.has(e.from[0]) && blocks.has(e.to[0])).map((e) => (e.points ? { ...e, points: e.points.map(([x, y]) => [x - ox, y - oy] as [number, number]) } : e)),
      ...(groups.length ? { groups: groups.map(({ parent, ...x }) => ({ ...x, ...(parent !== id ? { parent } : {}), ...at(x.pos) })) } : {}),
    },
    ports: g.ports,
    expose: g.expose,
    release: g.release,
    ...(g.kind === "story" ? { seconds: g.params?.seconds, reset: g.params?.reset } : {}),
  };
}

/** A group parameter as a block param's definition, for its field on the group's card. */
export function paramDefOf(v: Variable): ParamDef {
  const value = v.value;
  if (v.type === "number") return { id: v.name, type: "number", default: typeof value === "number" ? value : 0, ...(v.unit ? { unit: v.unit } : {}) };
  if (v.type === "boolean") return { id: v.name, type: "boolean", default: value === true };
  if (v.type === "enum") return { id: v.name, type: "enum", default: String(value ?? v.options?.[0] ?? ""), options: v.options ?? [] };
  return { id: v.name, type: v.type, default: String(value ?? "") };
}

/** Why a plain number is outside the parameter's limits ("0 … 50"), or "". A reference is checked by the station. */
export function outOfRange(v: Variable, value: ParamValue | undefined): string {
  if (typeof value !== "number" || (v.min === undefined && v.max === undefined)) return "";
  return (v.min !== undefined && value < v.min) || (v.max !== undefined && value > v.max) ? `${v.min ?? "−∞"} … ${v.max ?? "∞"}` : "";
}
