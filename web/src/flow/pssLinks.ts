// A subsystem file placed in a flow (#235): a group linked to its .pss by `source` (a path relative to the file that
// refers to it, inside the same hub or folder; its name, version and sha256). On the canvas its inside is the file's,
// each id under the group's (`ctl/pid`), so two instances never clash; in the .psf it is only the group, its values and
// the wires that reach it. Pure, but for reading files: expanding one, collapsing all for a save, and resolving them
// when a flow opens: a moved file found again by its sha256 in the same hub or folder, a missing one kept with its ports and wires, a
// changed one noticed by its sha256. A .pss holds others by link the same way, their paths relative to it.
import type { Graph, GraphEdge, GraphGroup, PortSides, SubsystemFile, SubsystemSource } from "../protocol.ts";
import { besidePath, relPath } from "../project.ts";
import { PORT_IN, PORT_OUT } from "./portBlocks.ts";
import { parsePss } from "./pss.ts";

/** A linked group as the page holds it: `lost` says why its file isn't there (its card then offers Locate…). */
export type LinkedGroup = GraphGroup & { lost?: string };

/** An id inside group `gid`. */
export const under = (gid: string, id: string) => `${gid}/${id}`;

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Group `gid`'s blocks and groups at any depth. */
function inside(graph: Graph, gid: string): { blocks: Set<string>; groups: Set<string> } {
  const groups = new Set<string>([gid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of graph.groups ?? [])
      if (g.parent && groups.has(g.parent) && !groups.has(g.id)) {
        groups.add(g.id);
        grew = true;
      }
  }
  const blocks = new Set((graph.groups ?? []).filter((g) => groups.has(g.id)).flatMap((g) => g.nodes));
  groups.delete(gid);
  return { blocks, groups };
}

const sidesUnder = (gid: string, s?: PortSides): PortSides | undefined =>
  s &&
  Object.fromEntries(
    Object.entries(s).map(([k, ids]) => [k, (ids as string[]).map((h) => (h.includes("::") ? under(gid, h) : h))]),
  );

/** Group `gid` of `graph` with `file` as its inside (what it held before goes), placed from its top-left; the group takes
 *  the file's kind, parameters and ports, and keeps its own label, values, place and port sides. */
export function expandLink(graph: Graph, gid: string, file: SubsystemFile): Graph {
  const g = graph.groups?.find((x) => x.id === gid);
  if (!g) throw new Error(`no group ${gid}`);
  const drop = inside(graph, gid);
  const [ox, oy] = g.pos ?? [0, 0];
  const at = (p?: [number, number]) => (p ? { pos: [p[0] + ox, p[1] + oy] as [number, number] } : {});
  const inGroups = new Set((file.flow.groups ?? []).flatMap((x) => x.nodes));
  const edgeUnder = (e: GraphEdge): GraphEdge => ({
    ...e,
    from: [under(gid, e.from[0]), e.from[1]],
    to: [under(gid, e.to[0]), e.to[1]],
    ...(e.points ? { points: e.points.map(([x, y]) => [x + ox, y + oy] as [number, number]) } : {}),
  });
  const pair = (p: [string, string]): [string, string] => [under(gid, p[0]), p[1]];
  const story = file.kind === "story";
  const linked: GraphGroup = {
    id: g.id,
    kind: file.kind,
    label: g.label ?? file.label ?? file.name,
    nodes: file.flow.nodes.filter((n) => !inGroups.has(n.id)).map((n) => under(gid, n.id)),
    ...(g.parent ? { parent: g.parent } : {}),
    ...(g.pos ? { pos: g.pos } : {}),
    ...(story ? { params: { seconds: file.seconds ?? g.params?.seconds ?? 1, reset: file.reset ?? false } } : {}),
    ...(story && file.release ? { release: file.release.map(pair) } : {}),
    ...((g.ports ?? sidesUnder(gid, file.ports)) ? { ports: g.ports ?? sidesUnder(gid, file.ports) } : {}),
    ...(file.expose ? { expose: file.expose.map((x) => ({ side: x.side, to: pair(x.to) })) } : {}),
    ...(file.params?.length ? { mask: file.params } : {}),
    ...(g.values ? { values: g.values } : {}),
    ...(g.source ? { source: g.source } : {}),
  };
  return {
    ...graph,
    nodes: [
      ...graph.nodes.filter((n) => !drop.blocks.has(n.id)),
      ...file.flow.nodes.map((n) => ({ ...n, id: under(gid, n.id), ...at(n.pos) })),
    ],
    edges: [
      ...graph.edges.filter((e) => !(drop.blocks.has(e.from[0]) && drop.blocks.has(e.to[0]))),
      ...file.flow.edges.map(edgeUnder),
    ],
    groups: [
      ...(graph.groups ?? []).filter((x) => !drop.groups.has(x.id)).map((x) => (x.id === gid ? linked : x)),
      ...(file.flow.groups ?? []).map((x) => ({
        ...x,
        id: under(gid, x.id),
        parent: x.parent ? under(gid, x.parent) : gid,
        nodes: x.nodes.map((n) => under(gid, n)),
        ...at(x.pos),
        ...(x.ports ? { ports: sidesUnder(gid, x.ports) } : {}),
        ...(x.expose ? { expose: x.expose.map((e) => ({ side: e.side, to: pair(e.to) })) } : {}),
        ...(x.release ? { release: x.release.map(pair) } : {}),
      })),
    ],
  };
}

/** Group `gid` (made here, its inside the flow's own, ids as they are) linked to `file` from now on: the wires that
 *  reach it follow its blocks to their new ids. */
export function linkGroup(graph: Graph, gid: string, file: SubsystemFile, source: SubsystemSource): Graph {
  const { blocks } = inside(graph, gid);
  const end = (p: [string, string]): [string, string] => (blocks.has(p[0]) ? [under(gid, p[0]), p[1]] : p);
  const crossing = graph.edges.map((e) =>
    blocks.has(e.from[0]) !== blocks.has(e.to[0]) ? { ...e, from: end(e.from), to: end(e.to) } : e,
  );
  return expandLink(
    { ...graph, edges: crossing, groups: graph.groups?.map((g) => (g.id === gid ? { ...g, source } : g)) },
    gid,
    file,
  );
}

/** The linked groups not inside another one (those are their file's). */
export function outerLinks(graph: Graph): GraphGroup[] {
  const byId = new Map((graph.groups ?? []).map((g) => [g.id, g]));
  const inLink = (g: GraphGroup) => {
    for (let p = g.parent, d = 0; p && d < 64; p = byId.get(p)?.parent, d++) if (byId.get(p)?.source) return true;
    return false;
  };
  return (graph.groups ?? []).filter((g) => g.source && !inLink(g));
}

/** The graph as a .psf keeps it: each linked group without its inside (its file has it), only its place, label, port
 *  sides, values and source, and the wires that reach it. */
export function collapseLinks(graph: Graph): Graph {
  const links = outerLinks(graph);
  if (!links.length) return graph;
  const blocks = new Set<string>(),
    groups = new Set<string>();
  for (const g of links) {
    const x = inside(graph, g.id);
    x.blocks.forEach((b) => blocks.add(b));
    x.groups.forEach((y) => groups.add(y));
  }
  const mine = new Set(links.map((g) => g.id));
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => !blocks.has(n.id)),
    edges: graph.edges.filter((e) => !(blocks.has(e.from[0]) && blocks.has(e.to[0]))),
    groups: (graph.groups ?? [])
      .filter((g) => !groups.has(g.id))
      .map((g) => {
        if (!mine.has(g.id)) return g;
        const { mask: _m, expose: _e, release: _r, params: _p, lost: _l, ...kept } = g as LinkedGroup;
        return { ...kept, nodes: [] };
      }),
  };
}

/** A group's inside as a new .pss at `to` keeps it (Save as .pss), from a file at `from`: each link collapsed, its path
 *  now from the new file's place (a path that left the hub or folder stays as it was: it is missing either way). */
export function relinked(flow: Graph, from: string, to: string): Graph {
  const g = collapseLinks(flow);
  return {
    ...g,
    groups: g.groups?.map((x) => {
      const at = x.source && besidePath(from, x.source.path);
      return at ? { ...x, source: { ...x.source!, path: relPath(to, at) } } : x;
    }),
  };
}

/** What opening found about one linked group: its file `path` (in the workspace), and what happened. */
export type LinkNote =
  | { group: string; path: string; kind: "ok" | "changed"; file: SubsystemFile }
  | { group: string; path: string; kind: "moved"; file: SubsystemFile; from: string }
  | { group: string; path: string; kind: "missing"; why: string };

/** Reading the workspace: a file's text by its path, and every .pss path in it. */
export type Files = { read: (path: string) => Promise<string>; list: () => Promise<string[]> };

/** A moved file: the one .pss in the hub or folder with its sha256 (a name alone may be another file's, #240). */
async function find(source: SubsystemSource, files: Files): Promise<{ path: string; text: string } | null> {
  if (!source.sha256) return null;
  const found: { path: string; text: string }[] = [];
  // shortcut: reads every .pss in the workspace (100 at most); a hub's index could name them once hubs keep one
  for (const path of (await files.list().catch(() => [])).slice(0, 100)) {
    const text = await files.read(path).catch(() => "");
    if (text && (await sha256(text)) === source.sha256) found.push({ path, text });
  }
  return found.length === 1 ? found[0] : null;
}

/** A missing file's group: In and Out blocks where wires reach it, so its ports and wires stay until it is found. */
function standIn(graph: Graph, gid: string, why: string): Graph {
  const prefix = under(gid, "");
  const ins = new Set<string>(),
    outs = new Set<string>();
  for (const e of graph.edges) {
    if (e.to[0].startsWith(prefix) && !e.from[0].startsWith(prefix)) ins.add(e.to[0]);
    if (e.from[0].startsWith(prefix) && !e.to[0].startsWith(prefix)) outs.add(e.from[0]);
  }
  const have = new Set(graph.nodes.map((n) => n.id));
  const made = [
    ...[...ins].map((id) => ({ id, type: PORT_IN })),
    ...[...outs].map((id) => ({ id, type: PORT_OUT })),
  ].filter((n) => !have.has(n.id));
  return {
    ...graph,
    nodes: [...graph.nodes, ...made],
    groups: graph.groups?.map((g) =>
      g.id === gid ? ({ ...g, nodes: [...g.nodes, ...made.map((n) => n.id)], lost: why } as LinkedGroup) : g,
    ),
  };
}

/**
 * The graph of a file at `at` (a workspace path) with each linked group's inside read from its .pss: found at its path,
 * else moved (its new path), else missing (its ports and wires kept, `lost`). Each group's source takes the file's name,
 * version and sha256 as found, so a Save writes them. A .pss that holds itself, at any depth, is refused.
 */
export async function resolveLinks(
  graph: Graph,
  at: string,
  files: Files,
  seen: string[] = [],
): Promise<{ graph: Graph; notes: LinkNote[] }> {
  const notes: LinkNote[] = [];
  for (const g of outerLinks(graph)) {
    const src = g.source!;
    let path = besidePath(at, src.path),
      text = "";
    if (path) text = await files.read(path).catch(() => "");
    let moved = "";
    // a path out of the hub or folder is never read nor looked for: it goes missing
    if (!text && path) {
      const f = await find(src, files);
      if (f) {
        moved = path || src.path;
        path = f.path;
        text = f.text;
      }
    }
    let file: SubsystemFile | null = null,
      why = text ? "" : path ? `${src.path} isn't in this hub or folder` : `${src.path} is outside this hub or folder`;
    if (text)
      try {
        file = parsePss(text);
      } catch (e) {
        why = `${src.path}: ${(e as Error).message}`;
      }
    if (file && seen.includes(path)) {
      file = null;
      why = `${src.path} holds itself`;
    }
    if (!file) {
      graph = standIn(graph, g.id, why);
      notes.push({ group: g.id, path: path || src.path, kind: "missing", why });
      continue;
    }
    const inner = await resolveLinks(file.flow, path, files, [...seen, path]);
    notes.push(...inner.notes.map((n) => ({ ...n, group: under(g.id, n.group) })));
    const sha = await sha256(text);
    const source: SubsystemSource = {
      path: relPath(at, path),
      name: file.name,
      ...(file.version ? { version: file.version } : {}),
      sha256: sha,
    };
    graph = expandLink({ ...graph, groups: graph.groups?.map((x) => (x.id === g.id ? { ...x, source } : x)) }, g.id, {
      ...file,
      flow: inner.graph,
    });
    const expanded = { ...file, flow: inner.graph };
    if (moved) notes.push({ group: g.id, path, kind: "moved", file: expanded, from: moved });
    else notes.push({ group: g.id, path, kind: src.sha256 && src.sha256 !== sha ? "changed" : "ok", file: expanded });
  }
  return { graph, notes };
}
