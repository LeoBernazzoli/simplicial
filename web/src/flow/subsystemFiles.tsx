// The subsystem files (.pss, #235) the Flow holds by link: a group saved as one, a flow's links read as it opens, one
// placed from the hub or folder (Edit › Place a subsystem file…) or as a copy from elsewhere, and a lost one located.
// Its picker over the hub or folder and the file input for a copy are its own.
import { HelpScope, type useToasts } from "@paperboatlab/ui";
import { OpenFile, type Hub } from "@paperboatlab/ui/hub";
import { baseName } from "@paperboatlab/ui/workspace";
import { useRef, type Dispatch, type SetStateAction } from "react";
import { HELP, toast } from "../docs.ts";
import type { EngineState } from "../engine.ts";
import { listHub, pssFiles, rootOf, stem, writePss, type OpenedFile, type Root } from "../hubs.ts";
import type { MessageId, Values } from "../messages.ts";
import { relPath, besidePath } from "../project.ts";
import type { Graph, SubsystemFile, Variable } from "../protocol.ts";
import { useWorkflow } from "../state/page.tsx";
import { sourceLabel } from "../variableEdits.ts";
import { fromGraph, toFlow } from "./flowGraph.ts";
import { freeId, type FlowNode, type Wire } from "./flowModel.ts";
import { buildPss, neededToolkits, outsideRefs, parsePss, pssFrom } from "./pss.ts";
import { expandLink, linkGroup, relinked, resolveLinks, sha256, type LinkNote } from "./pssLinks.ts";

/** `file`: the open flow (a .pss is written and found beside it); `nodes`, `edges` and their setters: the canvas;
 *  `level`: the group open on it; `live`: Julix's live variables; `screenToFlowPosition`: a point of the screen on the canvas;
 *  `pickRoot`: where the picker looks (the flow's hub, or its folder as one); `checkFile`: ask what a file needs;
 *  `notes`: the window's toasts; `failed`: say an error there. */
export function useSubsystemFiles({
  state,
  file,
  nodes,
  edges,
  setNodes,
  setEdges,
  level,
  live,
  screenToFlowPosition,
  pickRoot,
  checkFile,
  notes,
  failed,
}: {
  state: EngineState;
  file: OpenedFile | null;
  nodes: FlowNode[];
  edges: Wire[];
  setNodes: Dispatch<SetStateAction<FlowNode[]>>;
  setEdges: Dispatch<SetStateAction<Wire[]>>;
  level: string | null;
  live: Variable[];
  screenToFlowPosition: (p: { x: number; y: number }) => { x: number; y: number };
  pickRoot: { root: Root; hub: Hub } | undefined;
  checkFile: (what: string, f: SubsystemFile) => unknown;
  notes: ReturnType<typeof useToasts>;
  failed: (id: MessageId, err: unknown, params?: Values) => void;
}) {
  const { filePick, setFilePick } = useWorkflow();
  const locating = useRef<string | null>(null); // the linked group whose .pss the picker finds (else it places one)
  const pssInput = useRef<HTMLInputElement>(null); // a .pss from elsewhere (no hub or folder): placed as a copy
  /** Save as .pss (#235): group `id` as a subsystem file at `path` beside the flow, or what inside comes from outside it. */
  const savePss = async (id: string, path: string) => {
    const root = file && rootOf(file);
    if (!root) throw new Error("Save the flow first: a .pss is written beside it");
    const at = besidePath(file.path, path);
    if (!at) throw new Error(`${path} is outside the hub or folder`);
    const cut = pssFrom(toFlow(nodes, edges, state.loaded?.flow), id);
    // a subsystem it holds by link stays a link, from the new file's place
    const parts = { ...cut, flow: relinked(cut.flow, file.path, at) };
    const ownVars = new Set(state.starter.variables.map((v) => v.name));
    const known = [
      ...live.map((v) => ({ name: v.name, from: sourceLabel(state.remoteSource || state.pageSource) })),
      ...state.variables.map((v) => ({ name: v.name, from: ownVars.has(v.name) ? "the station" : "the flow" })),
    ];
    const outside = outsideRefs(
      parts.flow,
      parts.params ?? [],
      known,
      (t) => !!state.blocks.find((b) => b.type === t)?.linked,
    );
    if (outside.length) return outside;
    const { toolkits, unknown } = neededToolkits(
      parts.flow.nodes.map((n) => n.type),
      state.blocks,
      state.toolkits,
    );
    if (unknown.length)
      throw new Error(
        `this station has no ${unknown.join(", ")}, so the toolkit ${unknown.length > 1 ? "they need" : "it needs"} can't be recorded: install it, or take ${unknown.length > 1 ? "them" : "it"} out`,
      );
    const pss = buildPss({ ...parts, name: stem(at), toolkits });
    const text = JSON.stringify(pss, null, 2);
    await writePss(root, at, pss);
    // from now on the group is linked to it: its inside is the file's
    const linked = linkGroup(toFlow(nodes, edges, state.loaded?.flow), id, pss, {
      path: relPath(file.path, at),
      name: pss.name,
      sha256: await sha256(text),
    });
    // read back as an opened flow reads it, so a link it holds shows its inside again
    show((await resolveLinks(linked, file.path, pssFiles(root)).catch(() => ({ graph: linked }))).graph);
    notes.show(toast("simplicial.msg.subsystem-saved", { name: baseName(at) }));
    return [];
  };
  /** The canvas as `g` (a flow's places on the whole canvas). */
  const show = (g: Graph) => {
    const r = fromGraph(g, state.blocks);
    setNodes(r.nodes);
    setEdges(r.edges);
  };
  /** A flow's links read from the workspace: what opening found, said; the toolkits each file needs, checked. */
  const openLinks = async (g: Graph, root: Root, at: string) => {
    const r = await resolveLinks(g, at, pssFiles(root)).catch((e) => {
      failed("simplicial.msg.subsystems-unreadable", e);
      return null;
    });
    if (!r) return g;
    for (const n of r.notes) say(n, r.graph);
    return r.graph;
  };
  const say = (n: LinkNote, g: Graph) => {
    const name = baseName(n.path);
    if (n.kind === "missing") return notes.show(toast("simplicial.msg.subsystem-missing", { name, why: n.why }));
    if (n.kind === "moved") notes.show(toast("simplicial.msg.subsystem-moved", { name, path: n.path, was: n.from }));
    if (n.kind === "changed") {
      const names = new Set((n.file.params ?? []).map((p) => p.name));
      const stale = Object.keys(g.groups?.find((x) => x.id === n.group)?.values ?? {}).filter((k) => !names.has(k));
      notes.show(
        toast("simplicial.msg.subsystem-changed", {
          name,
          kept: stale.length ? ` Kept, though it no longer has them: ${stale.join(", ")}.` : "",
        }),
      );
    }
    void checkFile(name, n.file);
  };
  /** Place a .pss (Edit › Place a subsystem file…): from the hub or folder, linked; else a file from elsewhere, as a copy. */
  const placePss = () => {
    locating.current = null;
    if (file && rootOf(file)) return setFilePick("pss");
    pssInput.current?.click();
  };
  /** The picked .pss: a new linked group in the middle of the view, on the open level; or the one being located. */
  const pickedPss = async (path: string) => {
    setFilePick(null);
    const root = file && rootOf(file);
    if (!root || !file) return;
    try {
      const g = toFlow(nodes, edges, state.loaded?.flow);
      const id = locating.current;
      if (id) {
        locating.current = null;
        const r = await resolveLinks(
          {
            ...g,
            groups: g.groups?.map((x) => (x.id === id ? { ...x, source: { path: relPath(file.path, path) } } : x)),
          },
          file.path,
          pssFiles(root),
        );
        r.notes.filter((n) => n.group === id).forEach((n) => say(n, r.graph));
        return show(r.graph);
      }
      const text = await pssFiles(root).read(path);
      const f = parsePss(text);
      const gid = freeId(f.kind, nodes);
      const at = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      const placed: Graph = {
        ...g,
        groups: [
          ...(g.groups ?? []),
          {
            id: gid,
            kind: f.kind,
            nodes: [],
            pos: [Math.round(at.x), Math.round(at.y)],
            ...(level ? { parent: level } : {}),
            source: {
              path: relPath(file.path, path),
              name: f.name,
              ...(f.version ? { version: f.version } : {}),
              sha256: await sha256(text),
            },
          },
        ],
      };
      const r = await resolveLinks(placed, file.path, pssFiles(root));
      r.notes.filter((n) => n.group !== gid || n.kind !== "ok").forEach((n) => say(n, r.graph));
      void checkFile(baseName(path), f);
      show(r.graph);
    } catch (e) {
      failed("simplicial.msg.not-placed", e, { name: baseName(path) });
    }
  };
  /** A .pss placed as a copy, its inside in a new group in the middle of the view (nothing to link it to). */
  const placeCopy = (f: SubsystemFile, name: string, why: string) => {
    const gid = freeId(f.kind, nodes);
    const at = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const g = toFlow(nodes, edges, state.loaded?.flow);
    show(
      expandLink(
        {
          ...g,
          groups: [
            ...(g.groups ?? []),
            {
              id: gid,
              kind: f.kind,
              nodes: [],
              pos: [Math.round(at.x), Math.round(at.y)],
              ...(level ? { parent: level } : {}),
            },
          ],
        },
        gid,
        f,
      ),
    );
    void checkFile(name, f);
    notes.show(toast("simplicial.msg.subsystem-placed", { name, why }));
  };
  /** A .pss from outside any hub or folder. */
  const copyPss = async (picked: File) => {
    try {
      placeCopy(
        parsePss(await picked.text()),
        picked.name,
        "It isn't in a hub or folder with this flow, so it isn't linked",
      );
    } catch (e) {
      failed("simplicial.msg.not-placed", e, { name: picked.name });
    }
  };
  /** Find the .pss of the linked group `id` (lost, or moved): the picker over the flow's hub or folder. */
  const locate = (id: string) => {
    locating.current = id;
    if (file && rootOf(file)) setFilePick("pss");
  };
  return {
    savePss,
    openLinks,
    placePss,
    placeCopy,
    locate,
    element: (
      <>
        {filePick === "pss" && pickRoot && (
          <HelpScope id={HELP["open-subsystem"]}>
            <OpenFile
              what={locating.current ? "its subsystem file" : "a subsystem file"}
              types={["pss"]}
              hub={pickRoot.hub}
              list={() => listHub(pickRoot.root)}
              onOpen={(p) => void pickedPss(p)}
              onClose={() => {
                locating.current = null;
                setFilePick(null);
              }}
            />
          </HelpScope>
        )}
        <input
          ref={pssInput}
          type="file"
          accept=".pss"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void copyPss(f);
          }}
        />
      </>
    ),
  };
}
