// A subsystem's or story's parameters (its mask, #235), like Simulink's: tick a param of a block inside to make it
// the group's own (the block then refers to it by name), give it a label, a default, a unit, limits and a heading;
// the group's card shows them as its fields. Changes apply as they are made, as on the canvas. Save as .pss writes the
// group as a subsystem file, or lists what inside comes from outside it (Julix, the flow, a station object) with the
// two ways out: expose it, or use its value.
import { Dialog, Key } from "@paperboatlab/ui";
import { freeName, inlineRef, isRef } from "@paperboatlab/ui/canvas";
import { useState } from "react";
import type { ParamDef, ParamValue, Variable, Variables } from "../protocol.ts";
import { isBlock, type BlockNode, type FlowNode } from "./flowModel.ts";
import { descendants, isFrame, type GroupNode } from "./groups.ts";
import { isPortBlock } from "./portBlocks.ts";
import { exposeAs, inlineDefault, type Outside } from "./pss.ts";
import { HELP } from "../docs.ts";

type Props = {
  id: string;
  nodes: FlowNode[];
  /** The variables a param inside may name now: the flow's, the station's and Julix's (for an exposed one's default). */
  known: Variables;
  setNodes: (f: (ns: FlowNode[]) => FlowNode[]) => void;
  /** Write the group as `path` (beside the flow): what breaks the self-contained rule, else nothing; null: it failed (said). */
  onSave?: (path: string) => Promise<Outside[] | null>;
  lock: string;
  onClose: () => void;
};

/** The blocks whose params are this group's to expose: inside it, not inside a nested group with a mask of its own. */
function blocksOf(id: string, nodes: FlowNode[]): BlockNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const owner = (n: FlowNode) => {
    for (let p = n.parentId, d = 0; p && d < 64; p = byId.get(p)?.parentId, d++) {
      const g = byId.get(p);
      if (g && isFrame(g) && (g.id === id || g.data.mask?.length)) return g.id;
    }
    return null;
  };
  const inside = new Set(descendants(id, nodes));
  return nodes.filter((n): n is BlockNode => isBlock(n) && inside.has(n.id) && !isPortBlock(n) && owner(n) === id);
}

const typeOf = (p: ParamDef): Variable["type"] => (p.type === "key" || p.type === "variable" ? "text" : p.type);
const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

export function MaskDialog({ id, nodes, known, setNodes, onSave, lock, onClose }: Props) {
  const group = nodes.find((n): n is GroupNode => n.id === id && isFrame(n));
  const [path, setPath] = useState(`${(group?.data.label || "subsystem").toLowerCase().replace(/[^\w.-]+/g, "-")}.pss`);
  const [refused, setRefused] = useState<Outside[] | null>(null);
  const [saving, setSaving] = useState(false);
  if (!group) return null;
  const mask = group.data.mask ?? [];
  const blocks = blocksOf(id, nodes);

  const setMask = (next: Variables, edit?: (n: BlockNode) => BlockNode) =>
    setNodes((ns) =>
      ns.map((n) =>
        n.id === id && isFrame(n)
          ? { ...n, data: { ...n.data, mask: next.length ? next : undefined } }
          : edit && isBlock(n)
            ? edit(n)
            : n,
      ),
    );
  const setParam = (block: string, param: string, v: ParamValue) => (n: BlockNode) =>
    n.id === block ? { ...n, data: { ...n.data, params: { ...n.data.params, [param]: v } } } : n;
  const usedBy = (name: string, except?: [string, string]) =>
    blocks.some((b) =>
      Object.entries(b.data.params).some(
        ([k, v]) => isRef(v) && "var" in v && v.var === name && !(except && except[0] === b.id && except[1] === k),
      ),
    );

  const expose = (b: BlockNode, p: ParamDef) => {
    const v = b.data.params[p.id];
    if (isRef(v) && "var" in v) {
      // bound outside: it becomes the group's, at the variable's value now
      const k = known.find((x) => x.name === v.var);
      return setMask(exposeAs(mask, k ?? { name: v.var, type: typeOf(p) }));
    }
    const name = freeName(p.id, mask);
    const entry: Variable = {
      name,
      type: typeOf(p),
      value: (v ?? p.default) as Variable["value"],
      ...("unit" in p && p.unit ? { unit: p.unit } : {}),
      ...(p.type === "enum" ? { options: p.options } : {}),
    };
    setMask([...mask, entry], setParam(b.id, p.id, { var: name }));
  };
  const unexpose = (b: BlockNode, p: ParamDef, name: string) => {
    const m = mask.find((x) => x.name === name);
    const now = group.data.values?.[name] ?? m?.value ?? p.default;
    setMask(
      usedBy(name, [b.id, p.id]) ? mask : mask.filter((x) => x.name !== name),
      setParam(b.id, p.id, now as ParamValue),
    );
  };
  const edit = (name: string, change: Partial<Variable>) =>
    setMask(
      mask.map((x) =>
        x.name === name
          ? (Object.fromEntries(
              Object.entries({ ...x, ...change }).filter(([, v]) => v !== undefined && v !== ""),
            ) as Variable)
          : x,
      ),
    );

  // Save's refusal, a row at a time
  const fix = (o: Outside, how: "expose" | "value") => {
    const k = known.find((x) => x.name === o.name);
    if (how === "expose") setMask(exposeAs(mask, k ?? { name: o.name, type: "number" }));
    else if (k?.value !== undefined && !o.node)
      setMask(inlineDefault(mask, o.name, k.value)); // a parameter's formula default
    else if (k?.value !== undefined)
      setNodes((ns) =>
        ns.map((n) =>
          isBlock(n) && n.id === o.node
            ? {
                ...n,
                data: {
                  ...n.data,
                  params: { ...n.data.params, [o.param]: inlineRef(n.data.params[o.param], o.name, k.value!) },
                },
              }
            : // a nested group: its value, or its own parameter's formula default
              isFrame(n) && n.id === o.node
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    ...(n.data.values?.[o.param] !== undefined
                      ? { values: { ...n.data.values, [o.param]: inlineRef(n.data.values[o.param], o.name, k.value!) } }
                      : {}),
                    ...(n.data.mask ? { mask: inlineDefault(n.data.mask, o.name, k.value!) } : {}),
                  },
                }
              : n,
        ),
      );
    setRefused((r) => {
      const left = r?.filter((x) => x !== o);
      return left?.length ? left : null;
    });
  };
  const save = async () => {
    if (!onSave) return;
    setSaving(true);
    try {
      const out = await onSave(path);
      setRefused(out?.length ? out : null);
      if (out && !out.length) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      help={HELP.mask}
      title={`Parameters of ${group.data.label}`}
      tags={[group.data.kind]}
      wide
      className="mask-dialog"
      onClose={onClose}
      actions={
        <>
          {onSave && (
            <>
              <input
                className="mask-path"
                aria-label=".pss file, beside the flow"
                value={path}
                onChange={(e) => setPath(e.target.value)}
              />
              <span title={lock || "Write it as a subsystem file"}>
                <Key kind="primary" disabled={!!lock || saving || !/\.pss$/.test(path)} onClick={() => void save()}>
                  Save as .pss
                </Key>
              </span>
            </>
          )}
          <Key onClick={onClose}>Close</Key>
        </>
      }
    >
      {refused && (
        <div className="mask-refused" role="alert">
          <p>
            <b>Can't save: it uses what comes from outside it.</b> A .pss must work in any flow, so its blocks may use
            only its own parameters, or values.
          </p>
          <table>
            <tbody>
              {refused.map((o) => (
                <tr key={`${o.node}.${o.param}.${o.name}`}>
                  <td>
                    {o.node || "its parameter"}
                    {o.param && <> · {o.param}</>}
                  </td>
                  <td>
                    <code>{o.name}</code>
                  </td>
                  <td>{o.from}</td>
                  <td>
                    {o.param ? (
                      <>
                        <Key size="sm" onClick={() => fix(o, "expose")}>
                          Expose
                        </Key>
                        <Key
                          size="sm"
                          disabled={known.find((x) => x.name === o.name)?.value === undefined}
                          onClick={() => fix(o, "value")}
                        >
                          Use its value
                        </Key>
                      </>
                    ) : (
                      "remove it, or keep it outside the group"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mask-grid">
        <section className="mask-inside" aria-label="Params inside">
          <p className="hint">Tick a param to make it the {group.data.kind}'s.</p>
          {blocks.map((b) => (
            <div key={b.id}>
              <h4>
                {b.data.def.label} <span className="hint">{b.id}</span>
              </h4>
              {b.data.def.params.map((p) => {
                const v = b.data.params[p.id];
                const name = isRef(v) && "var" in v ? v.var : null;
                const mine = !!name && mask.some((m) => m.name === name);
                const formula = isRef(v) && "expr" in v;
                return (
                  <label key={p.id} title={formula ? "A formula: its own names are exposed or not" : undefined}>
                    <input
                      type="checkbox"
                      checked={mine}
                      disabled={!!lock || formula}
                      onChange={() => (mine ? unexpose(b, p, name!) : expose(b, p))}
                    />
                    {p.id}
                    <span className={`hint${name && !mine ? " outside" : ""}`}>
                      {isRef(v) ? ("var" in v ? `= ${v.var}` : `ƒ ${v.expr}`) : String(v ?? p.default)}
                    </span>
                  </label>
                );
              })}
            </div>
          ))}
          {!blocks.length && <p className="hint">No blocks inside yet.</p>}
        </section>
        <section aria-label="Its parameters">
          <table className="mask-table table dense">
            <thead>
              <tr>
                <th>Name</th>
                <th>Label</th>
                <th>Default</th>
                <th>Unit</th>
                <th>Min</th>
                <th>Max</th>
                <th>Heading</th>
              </tr>
            </thead>
            <tbody>
              {mask.map((m) => (
                <tr key={m.name}>
                  <td>
                    <code>{m.name}</code>
                  </td>
                  <td>
                    <input
                      aria-label={`${m.name} label`}
                      value={m.label ?? ""}
                      disabled={!!lock}
                      onChange={(e) => edit(m.name, { label: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`${m.name} default`}
                      value={m.expr !== undefined ? m.expr : String(m.value ?? "")}
                      disabled={!!lock}
                      onChange={(e) =>
                        edit(m.name, {
                          value:
                            m.type === "number"
                              ? (num(e.target.value) ?? 0)
                              : m.type === "boolean"
                                ? e.target.value === "true"
                                : e.target.value,
                        })
                      }
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`${m.name} unit`}
                      value={m.unit ?? ""}
                      disabled={!!lock || m.type !== "number"}
                      onChange={(e) => edit(m.name, { unit: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`${m.name} min`}
                      value={m.min ?? ""}
                      disabled={!!lock || m.type !== "number"}
                      onChange={(e) => edit(m.name, { min: num(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`${m.name} max`}
                      value={m.max ?? ""}
                      disabled={!!lock || m.type !== "number"}
                      onChange={(e) => edit(m.name, { max: num(e.target.value) })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`${m.name} heading`}
                      value={m.group ?? ""}
                      disabled={!!lock}
                      onChange={(e) => edit(m.name, { group: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
              {!mask.length && (
                <tr>
                  <td colSpan={7} className="hint">
                    None yet: tick a param on the left.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="hint">
            Inside, a ticked param reads <code>{'{"var": "name"}'}</code>: the group's own, set on its card.
          </p>
        </section>
      </div>
    </Dialog>
  );
}
