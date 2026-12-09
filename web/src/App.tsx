// Simplicial's page (agent-docs/rebrand/apps/simplicial): the bar (lockup, menus, the workspace well, the view
// mode, the Console and Panels keys), the page rail in Navigator, the three pages laid out by the view
// mode, the Variables card, the run notch, the Console window, the floating search and Settings (SettingsWindow.tsx: the theme is there). The parts are the kit's
// (@paperboatlab/ui); the station speaks paperboat/0 (engine.ts). Until a station says hello: the splash, and
// once the first try finds none, Choose a station over it (StationPicker.tsx).
// The Flow canvas (flow/FlowEditor.tsx) edits the nodes and wires held here: a run sends them, undo steps them; its Add block
// opens the block library (flow/BlockLibrary.tsx), `/` quick add at the cursor. The
// Board (board/Board.tsx) shows an instrument for each monitor block among them, laid out by the user's layout (kept
// per station in the browser) or the station's.
// Background news (the station lost and back, a run's fault) comes as toasts (news.ts), kept by the bar's
// Notifications key.
// The one file workflow (plans/2026-11-26_11-05_one_file_workflow.md): Simplicial works in a folder or a hub (the page's
// server keeps which, hubs.ts); the bar's well after the menu bar names it, the File menu is the kit's, and with none the
// Start page fills the bay. In a hub, Open and Save as are our picker over it; outside one, the system's dialogs in a
// Paperboat window (`shell()`), else a typed path and a download. Recent and the theme are the store every app shares.
import {
  About,
  AppMark,
  ConsoleWindow,
  Dialog,
  DocsScope,
  HelpScope,
  ExampleBanner,
  Icon,
  Key,
  MenuBar,
  Notifications,
  PageRail,
  Panel,
  PanelsKey,
  Search,
  Segmented,
  Splash,
  Tabs,
  Toasts,
  WindowKeys,
  ExampleOffer,
  EXAMPLES_TO_INSTALL,
  EXAMPLES_TO_INSTALL_LABEL,
  exampleCommands,
  exampleFromUrl,
  exampleLine,
  examplePackage,
  installOffer,
  offeredAddons,
  type OfferedAddon,
  formatNumber,
  isEnabled,
  readStored,
  typeLine,
  typing,
  ownKeys,
  useFocusMode,
  usePanelFit,
  useScale,
  useShortcuts,
  useTheme,
  useToasts,
  useBarFit,
  valueText,
  writeStored,
  type Credit,
  type Example,
  type NotchHandle,
  type PaneRect,
  type PanelsHidden,
  type SearchItem,
  type Theme,
  type Toast,
} from "@paperboatlab/ui";
import { useUndo } from "@paperboatlab/ui/canvas";
import type { FileEntry } from "@paperboatlab/ui/files";
import { NeedsNotice, useNeeds, type NeedRow } from "@paperboatlab/ui/packages";
import { ConnectHub, OpenFile, SaveFile, type Hub } from "@paperboatlab/ui/hub";
import { useScreenshot } from "@paperboatlab/ui/annotate";
import {
  AppSwitcher,
  AskOpen,
  HubFiles,
  Morph,
  ServerGone,
  Start,
  useSettings,
  TypedPath,
  Unsaved,
  WorkspaceWell,
  baseName,
  fileMenu,
  hubCommands,
  openAnywhere,
  openInApp as openPage,
  recentFor,
  reloadAt,
  recentMenu,
  shell,
  switchItems,
  tilde,
  useOpening,
  type AppEntry,
  type Opening,
  type RecentEntry,
  type LoadedSettings,
  type SwitchItem,
  type Workspace,
} from "@paperboatlab/ui/workspace";
import { useEdgesState, useNodesState, useReactFlow, type FitViewOptions } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Board } from "./board/Board.tsx";
import { loadSaved, save } from "./board/boardLayout.ts";
import { useBoardWiring } from "./board/boardWiring.ts";
import { sceneOf, useEngine } from "./engine.ts";
import { runSpan, thinNote } from "./replay.ts";
import { useNews } from "./news.ts";
import { HELP, docsAt, f1Key, failed as failure, news, openDocs, toast } from "./docs.ts";
import type { MessageId, Values } from "./messages.ts";
import { StationPicker, useStations } from "./StationPicker.tsx";
import { bindable, liveOf, renameRef, sourceLabel } from "./variableEdits.ts";
import { Variables } from "./Variables.tsx";
import { StationPage } from "./station/StationPage.tsx";
import { openStation, remember } from "./stations.ts";
import { useCanvasSync } from "./flow/canvasSync.ts";
import { OnBlocks, RunStates, Vars } from "./flow/flowContexts.ts";
import { FlowEditor, type FlowControls } from "./flow/FlowEditor.tsx";
import { SampleTimes } from "./flow/SampleTimes.tsx";
import { BlockLibrary } from "./flow/BlockLibrary.tsx";
import { subsystemCards, type SubsystemCard } from "./flow/librarySearch.ts";
import { toFlow, toGraph } from "./flow/flowGraph.ts";
import { MaskDialog } from "./flow/MaskDialog.tsx";
import { buildPss, neededToolkits, outsideRefs, parsePss, pssFrom, resolveMasks } from "./flow/pss.ts";
import { needRows, needsText, needsTitle, pssNeeds, refusedRows, refusedText } from "./needs.ts";
import { MakePackage } from "./MakePackage.tsx";
import { MAKE_LABEL, MAKE_WHY, makeItem } from "./make.ts";
import {
  collapseLinks,
  expandLink,
  linkGroup,
  relinked,
  resolveLinks,
  sha256,
  type LinkNote,
} from "./flow/pssLinks.ts";
import { fromGraph } from "./flow/flowGraph.ts";
import { canArrangeFlow } from "./flow/flowLayout.ts";
import { freeId, isBlock, type FlowNode, type Wire } from "./flow/flowModel.ts";
import { isFrame, levelPath, type GroupNode } from "./flow/groups.ts";
import { isPortType } from "./flow/portBlocks.ts";
import {
  fileItems,
  MENUS,
  MODES,
  NO_STATION,
  PAGES,
  PANES,
  registry,
  type Mode,
  type Page,
  type Pane,
} from "./menus.ts";
import {
  besidePath,
  buildProject,
  diff,
  mergeOverrides,
  opened as onStarter,
  relPath,
  stationOf,
  type Misfit,
} from "./project.ts";
import { useProject } from "./projectSession.ts";
import { SettingsWindow } from "./SettingsWindow.tsx";
import { RunNotch } from "./RunNotch.tsx";
import { RunSettingsDialog } from "./RunSettingsDialog.tsx";
import { Toolkits } from "./Toolkits.tsx";
import {
  checkNeeds,
  clearRecent,
  listSubsystems,
  findStation,
  installPackage,
  openPackages,
  getRecent,
  getWorkspace,
  listedAt,
  listApps,
  listExamples,
  listHub,
  listHubs,
  listSessions,
  openInApp,
  copyExample,
  manageRuntimes,
  openExample,
  openInMalachite,
  packagePlan,
  readFlow,
  rootOf,
  writePss,
  pssFiles,
  settingsIO,
  type Served,
  setWorkspace,
  installMissing,
  PAGE_SERVER,
  startStation,
  stationLog,
  stationStatus,
  stem,
  TYPES,
  writeFlow,
  writeShot,
  type Finding,
  type HubEntry,
  type OpenedFile,
  type Place,
  type Root,
  type Status,
  type Which,
} from "./hubs.ts";
import {
  apartNote,
  fromSearch,
  lookedList,
  movedNote,
  openedChanged,
  named,
  otherWay,
  startOf,
  startedNote,
  toSearch,
  versionNote,
  type Note,
} from "./stationLink.ts";
import type {
  BoardLayout,
  Graph,
  RunSettings,
  StationFlow,
  StationFlow0,
  StationRef,
  SubsystemFile,
} from "./protocol.ts";

/** What the address asks for (stationLink.ts): the station, a flow to open on it (`?open=`), or the flow without one. */
const OPENING = fromSearch(location.search);
/** The example this window opened where it is, as its address says (`paperboat example open`, paperboat#75). */
const EXAMPLE = exampleFromUrl(location.search);
const WITHOUT = !!OPENING.nostation;
/** The window's address names no station, flow or start: `paperboat app open` and `example open`'s. */
const BARE = !OPENING.station && !OPENING.open && !OPENING.start && !WITHOUT;
/** The station: ?station=ws://host:port, else the page's own host (the engine serves the page and the socket on one port). */
const URL_ = WITHOUT ? "" : (OPENING.station ?? (location.host ? `ws://${location.host}` : "ws://localhost:51301"));
const PORT = Number(/:(\d+)/.exec(URL_.replace(/^wss?:\/\//, ""))?.[1] ?? 0);
const ISSUES = "https://github.com/paperboatlab/simplicial/issues/new";
/** What Simplicial ships beyond the kit: the engine's libraries (engine/CMakeLists.txt; licences from their own files). */
const CREDITS: Credit[] = [
  ["nlohmann/json", "the station's JSON", "MIT", "https://github.com/nlohmann/json"],
  ["toml++", "the station's TOML files", "MIT", "https://github.com/marzer/tomlplusplus"],
  ["IXWebSocket", "the station's socket", "BSD-3-Clause", "https://github.com/machinezone/IXWebSocket"],
  ["SUNDIALS (CVODE, IDA)", "the implicit solvers", "BSD-3-Clause", "https://github.com/LLNL/sundials"],
  ["Boost.Math", "special functions and distributions", "BSL-1.0", "https://github.com/boostorg/math"],
  ["Eigen", "matrix blocks", "MPL-2.0", "https://eigen.tuxfamily.org"],
  ["pocketfft", "the FFT", "BSD-3-Clause", "https://github.com/mreineck/pocketfft"],
];

const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);
const isPage = (v: unknown): v is Page => PAGES.includes(v as Page);
const isHidden = (v: unknown): v is Record<Mode, Pane[]> =>
  !!v && typeof v === "object" && MODES.every((m) => Array.isArray((v as Record<string, unknown>)[m]));
const HIDDEN: Record<Mode, Pane[]> = { navigator: [], commander: [], lookout: ["fl", "r"] };
// The pages keep 360 px (the flow in Navigator, Station and Flow in Commander, the Board in Lookout): in a narrower
// window the side panels fold to their slim bars (the kit's usePanelFit), the one opened last kept longest. Their
// open widths (Variables.tsx; Lookout's drawers, app.css --stw and --flw), and what else the row takes: the bay's edges
// and padding (2 + 2 × 14), Lookout's gaps between its drawers and the Board, and the page rail at the left (the kit's
// `rail`: 52, stepping aside to a gutter in Commander and Lookout; below the kit's RAIL_BREAK a bar under the pages)
const PAGES_MIN = 360,
  VARS_W = 312,
  LOOK_W: Partial<Record<Pane, number>> = { st: 380, fl: 480 };
const GUTTER = 14;
const rowFixed = (mode: Mode, station: boolean) =>
  2 + 2 * GUTTER + (mode === "lookout" ? (station ? 2 : 1) * GUTTER : 0);

/** The window's sketch for the Panels key's previews (64 × 44), per mode; without a station, its area goes. */
function sketch(mode: Mode, station: boolean): Record<string, PaneRect> {
  const s: Record<Mode, Record<string, PaneRect>> = {
    navigator: { n: [4, 4, 6, 36], p: [12, 4, 34, 36], r: [48, 4, 12, 36] },
    commander: { st: [4, 4, 18, 22], fl: [24, 4, 22, 22], bd: [4, 28, 42, 12], r: [48, 4, 12, 36] },
    lookout: { st: [4, 4, 11, 36], bd: [17, 4, 22, 36], fl: [41, 4, 10, 36], r: [53, 4, 7, 36] },
  };
  const out = { ...s[mode] };
  if (!station) {
    delete out.st;
    if (mode === "commander") out.fl = [4, 4, 42, 22];
    if (mode === "lookout") out.bd = [4, 4, 35, 36];
  }
  return out;
}
/** A view mode's name, and its picture (its window sketch) for the view switch folded in a narrow bar (the kit's
 *  useBarFit shows one or the other, the name then kept for a screen reader). */
const modeLabel = (m: Mode, name: string) => (
  <>
    <svg className="mode-pic bar-icon" viewBox="0 0 64 44" width="23" height="16" aria-hidden="true">
      {Object.values(sketch(m, true)).map(([x, y, w, h], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx="3" />
      ))}
    </svg>
    <span className="bar-label">{name}</span>
  </>
);
const MODE_KEYS: [Mode, string, string][] = [
  ["navigator", "Navigator", "One page at a time"],
  ["commander", "Commander", "Station and Flow side by side, the Board under them"],
  ["lookout", "Lookout", "The Board fills the window; Station and Flow at its sides"],
];
const PANE_NAME: Record<Pane, [string, string?]> = {
  r: ["Variables", "Ctrl Alt B"],
  st: ["Station"],
  fl: ["Flow"],
  bd: ["Board", "Ctrl J"],
};
/** The Flow fitted with room round it, clear of the canvas tools and the run notch at its foot. */
const FIT: FitViewOptions = { padding: { top: "32px", left: "32px", right: "32px", bottom: "56px" }, maxZoom: 1.2 }; // clear of the canvas tools
const LOCKED = "A run is in progress: cancel it to edit the flow";
/** Why nothing in an example's window can be edited or saved (paperboat#75): it opened where it is. */
const READ_ONLY = "An example is read-only: copy it to change it";
/** Names in words: "a", "a and b", "a, b and c". */
const words = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const fmt = (v: unknown) => (typeof v === "number" ? formatNumber(v) : String(v));

/** A row of a .pss's NeedsNotice; `refused`: the CLI refused the whole check (#330), so the notice says it couldn't. */
type FileNeed = NeedRow & { refused?: boolean };

export function App({ settings: loaded }: { settings: LoadedSettings }) {
  const { state, send, log, open: openFlow, replay } = useEngine(URL_);
  const notes = useToasts();
  // a toolkit changed anywhere (paperboat#258): Restart station loads its new blocks
  const restartStation = useCallback(() => send({ type: "station.restart" }), [send]);
  useNews(state, notes.show, restartStation);
  // every app's settings ($PAPERBOAT_HOME/settings.json through the kit's schema), live: a change anywhere shows here
  const [shared, set] = useSettings(settingsIO, loaded);
  const theme = shared.theme;
  useTheme(theme);
  useScale(shared.scale);
  /** The theme picked here (View › Theme): every app's, at once. */
  const pickTheme = (t: Theme) => set("theme", t);
  const minimap = shared["simplicial.minimap"] === true;
  const [sampleOverlay, setSampleOverlay] = useState(false); // View › Sample times
  const [settings, setSettings] = useState<string | null>(null); // the Settings window, on this page
  const [mode, setMode] = useState<Mode>(() => readStored("simplicial.mode", isMode) ?? "navigator");
  const [page, setPage] = useState<Page>(() => readStored("simplicial.page", isPage) ?? "flow");
  const [hidden, setHidden] = useState<Record<Mode, Pane[]>>(() => readStored("simplicial.hidden", isHidden) ?? HIDDEN);
  useEffect(() => writeStored("simplicial.mode", mode), [mode]);
  useEffect(() => writeStored("simplicial.page", page), [page]);
  useEffect(() => writeStored("simplicial.hidden", hidden), [hidden]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [search, setSearch] = useState<null | { at?: { x: number; y: number } }>(null);
  const [library, setLibrary] = useState(false); // the block library, from the Flow's Add block
  const [shelf, setShelf] = useState<SubsystemCard[]>([]); // its Subsystems shelf, read each time it opens
  useEffect(() => {
    if (library) void listSubsystems().then((s) => setShelf(subsystemCards(s)));
  }, [library]);
  const [maskOf, setMaskOf] = useState<string | null>(null); // the group whose parameters (mask) are shown
  const locating = useRef<string | null>(null); // the linked group whose .pss the picker finds (else it places one)
  const pssInput = useRef<HTMLInputElement>(null); // a .pss from elsewhere (no hub or folder): placed as a copy
  const [sview, setSview] = useState<"3d" | "graph">("3d");
  const [floor, setFloor] = useState<boolean | null>(null); // the user's grid choice wins over the station's view.grid
  const [tab, setTab] = useState("");
  const [runSettings, setRunSettings] = useState<RunSettings>({});
  const [booted, setBooted] = useState(WITHOUT); // the splash has handed over (at once without a station)
  const [retrying, setRetrying] = useState(false); // the first try found no station
  useEffect(() => {
    if (state.connection === "closed") setRetrying(true);
  }, [state.connection]);
  useEffect(() => {
    if (state.engine) remember(URL_);
  }, [state.engine]);
  const [about, setAbout] = useState(false);
  const [runDialog, setRunDialog] = useState(false); // Run › Run settings…
  // the run notch: Run › Run controls opens or closes it as its own Ctrl . does (hover, focus and its key open it too)
  const player = useRef<NotchHandle>(null);
  const [toolkits, setToolkits] = useState(false); // Run › Toolkits…
  const [faceAsked, setFaceAsked] = useState<string | undefined>(); // the toolkit the Board's Install… asked about (QA B1)
  const [picker, setPicker] = useState(false); // Choose a station, from File; over the splash while none answers
  const [still, setStill] = useState(true); // nothing moves at start-up: the saved layout is simply there
  const conKey = useRef<HTMLButtonElement>(null);
  /** A bar out of room (#52), folded by the kit (useBarFit, the owner's choice 2026-12-08): first the workspace well
   *  shrinks (its barFold), then the view switch shows its pictures (data-bar-fold 2), then the kit's icons only: the
   *  menus one Menu key, the keys their icons; at the last the wordmark goes. 560 px is the least width (the owner,
   *  2026-12-08; a Paperboat window is never narrower than 960 px, so this matters only in a browser tab). */
  const bar = useBarFit({ least: 560 });
  const flowBody = useRef<HTMLDivElement>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);

  const running = state.run?.status === "running";
  // the workspace (a folder or a hub, the page's server's: hubs.ts), below; an example's (its URL, or its folder as the
  // server knows it: `example`) can't be edited or saved, only run (paperboat#75). Its banner offers Copy: the URL's
  // example, else the server's (PAPERBOAT_EXAMPLE, paperboat#85), so a window opened without ?example= has it too.
  const [ws, setWs] = useState<Served["workspace"]>(null);
  // The scratchpad's toolkits' WebAssembly plugins read the folder open here, read-only, and nothing else
  // (simplicial#412): it hears it once it says hello, and again whenever it changes.
  useEffect(() => {
    if (state.workspace && state.connection === "open") send({ type: "workspace", folder: ws?.root ?? null });
  }, [state.workspace, state.connection, ws?.root, send]);
  const example = !!EXAMPLE || !!ws?.example;
  const opened = EXAMPLE ?? (ws?.example?.id ? { id: ws.example.id, name: ws.example.name, to: undefined } : null);
  const lock = running
    ? LOCKED
    : WITHOUT
      ? "No station: open the flow on its station to edit and run it"
      : example
        ? READ_ONLY
        : "";
  // The Flow canvas: its blocks and wires (what a run sends), the level open on it, undo, and what its menus do.
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Wire>([]);
  const [level, setLevel] = useState<string | null>(null);
  const flow = useRef<FlowControls | null>(null);
  const { fitView, screenToFlowPosition } = useReactFlow();
  const fitFlow = useCallback(() => void fitView(FIT), [fitView]);
  useCanvasSync(state, nodes, edges, setNodes, setEdges, fitFlow);
  const history = useUndo(nodes, edges, setNodes, setEdges, state.loaded, !lock);
  // The Board: its instruments are the monitor blocks; its layout the user's for this station, else the station's.
  const { monitors, taps, tap } = useBoardWiring(nodes, edges, setNodes, setEdges, log);
  const [saved, setSaved] = useState<BoardLayout | undefined>();
  useEffect(() => setSaved(state.engine ? loadSaved(state.engine) : undefined), [state.engine]);
  const saveBoard = (next: BoardLayout | undefined) => {
    setSaved(next);
    save(state.engine, next);
  };
  const layout = saved ?? state.board;
  const [arranging, setArranging] = useState(false);

  // The workspace's file open in it, and the store every app shares.
  // A flow is a child of its station (format 1, project.ts): it opens on it, found by its path, else by name (E1–E9 below).
  const [userHome, setUserHome] = useState<string>();
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [hubs, setHubs] = useState<Hub[]>([]);
  const [examples, setExamples] = useState<Example[]>([]); // Ctrl+K's Open example: <name> (paperboat#72)
  // the offer to install the package of an example you don't have (paperboat#296): which, and what the package adds
  const [offer, setOffer] = useState<{
    id: string;
    name: string;
    pkg: string;
    version?: string;
    index?: string;
    adds?: OfferedAddon[];
  } | null>(null);
  const opener = useOpening(); // a folder or hub on its way: Start, the well and Connect to a hub say so
  const [file, setFile] = useState<OpenedFile | null>(null);
  const [fly, setFly] = useState(false);
  // Make a package from these… (#282): the files chosen in Show files (Shift or Ctrl click), and the dialog's files
  const [chosenFiles, setChosenFiles] = useState<string[]>([]);
  const [making, setMaking] = useState<string[] | null>(null);
  // a folder asked for by typing it (a browser has no folder dialog), and what waits on it
  const [askFolder, setAskFolder] = useState<{ title: string; done: (p: string | null) => void } | null>(null);
  useEffect(() => {
    if (fly) setChosenFiles([]);
  }, [fly]); // the tree opens with nothing chosen
  const [switcher, setSwitcher] = useState<SwitchItem[] | null>(null);
  const [apps, setApps] = useState<AppEntry[]>([]);
  useEffect(() => {
    void listApps().then(setApps);
  }, []);
  // New flow: the canvas, with no file yet; a window opened on a station alone (Articula's Start in Simplicial) starts on its starter
  const [untitled, setUntitled] = useState(!!OPENING.station && !OPENING.open && !WITHOUT);
  const [pending, setPending] = useState(!!OPENING.open || BARE); // ?open= (or, until the workspace says, an example's station) is on its way: no Start page meanwhile
  const [filePick, setFilePick] = useState<"open" | "save" | "find" | "pss" | null>(null);
  const [ask, setAsk] = useState<null | "open" | "connect" | "connect-open" | "folder" | "file" | "copy-to">(null);
  const [openTypes, setOpenTypes] = useState<readonly string[]>(TYPES); // what Open file… offers: flows and stations, or (the station picker's) stations
  const [unsaved, setUnsaved] = useState<{ closing?: string; then: () => void } | null>(null);
  const finding = useRef<{ doc: StationFlow | StationFlow0; at: OpenedFile } | null>(null); // what Find the station… is for
  const loadRecent = () =>
    void getRecent().then(
      (r) => setRecent(r.recent ?? []),
      () => {},
    );
  useEffect(() => {
    getWorkspace().then(
      (r) => {
        setWs(r.workspace);
        setUserHome(r.home);
        // an example's window (`paperboat example open`: its folder, no station named): the example is a station folder, and
        // opens on it, as a window on a .psf opens on the flow's: its station running already, else started
        const at = r.workspace?.kind === "folder" && r.workspace.example ? r.workspace.root : "";
        if (BARE && at) void openExampleStation(at).then((ok) => ok || setPending(false));
        else if (BARE) setPending(false);
      },
      () => setPending(!!OPENING.open),
    );
    loadRecent();
    void listHubs().then(setHubs);
    void listExamples().then(setExamples);
  }, []);
  const hubOf = (id: string): Hub =>
    hubs.find((h) => h.id === id) ?? {
      id,
      name: ws?.hub === id ? ws.name : id,
      place: "local",
      path: ws?.hub === id ? ws.root : "",
    };
  const wsHub = ws?.kind === "hub" && ws.hub ? hubOf(ws.hub) : undefined;
  // where Place a subsystem file… picks: the flow's hub, or its folder in the same picker
  const flowRoot = file ? rootOf(file) : undefined;
  const pickRoot =
    flowRoot &&
    (flowRoot.hub
      ? { root: flowRoot, hub: hubOf(flowRoot.hub) }
      : {
          root: flowRoot,
          hub: { id: "", name: baseName(flowRoot.folder!), place: "local" as const, path: flowRoot.folder! },
        });
  const closingWs = ws ? (ws.kind === "hub" ? "the hub" : "the folder") : undefined;
  const fileName = file ? baseName(file.path) : "";
  // The window's station as found (its place, version, sha256; `at`: the hub or folder it is in) and the header the file gets.
  const [home, setHome] = useState<(Place & { at?: Root }) | null>(null);
  const [ref, setRef] = useState<StationRef>({ name: "" });
  // The open flow's changes that don't fit its station (E4, E9): kept in the file, shown nowhere, until removed.
  const [kept, setKept] = useState<Misfit[]>([]);
  const [review, setReview] = useState(false);
  const changes = useMemo(
    () => diff(state.starter, { station: state.station, variables: state.variables }),
    [state.starter, state.station, state.variables],
  );
  const changedVars = useMemo(() => new Set(Object.keys(changes.overrides.variables ?? {})), [changes]);
  const flowFile = (station = ref): StationFlow =>
    buildProject({
      station: { ...station, name: station.name || state.engine },
      flow: toFlow(nodes, edges, state.loaded?.flow),
      overrides: kept.reduce((o, m) => mergeOverrides(o, m.part), changes.overrides),
      variables: changes.own,
      board: saved,
      run: runSettings,
    });
  /** Put a flow file in place on this station: its overrides applied to the starter (what doesn't fit kept apart), the
   *  canvas, the Board and the run settings. Without a station (?nostation), only what the file itself holds. */
  const load = (doc: StationFlow | StationFlow0, at: OpenedFile | null, label = state.engine): Misfit[] => {
    let misfits: Misfit[] = [];
    if (WITHOUT) {
      openFlow({
        flow: doc.flow,
        station: doc.paperboat === 0 ? (doc.station_objects ?? null) : null,
        variables: doc.variables ?? [],
      });
    } else {
      const o = onStarter(doc, state.starter, state.objects.length ? state.objects : null, label);
      openFlow({ flow: o.flow, station: o.station, variables: o.variables });
      misfits = o.misfits;
    }
    setKept(misfits);
    setRunSettings(doc.run ?? {});
    saveBoard(doc.board);
    setFile(at);
    return misfits;
  };
  // Whether the project is saved, and unsaved work kept for a reload.
  // (its station by name only: where the station is found is not an edit; a move is marked changed on open, E2)
  const project = useProject(
    state.engine,
    () => flowFile({ name: state.engine }),
    [nodes, edges, state.loaded, changes, kept, saved, runSettings],
    file?.path ?? "Untitled",
    (s) => {
      load(s.project, s.name === "Untitled" ? null : { path: s.name });
      setUntitled(s.name === "Untitled");
    },
  );
  /** A failure as a toast: the catalogue's message (its `{error}`: what failed said), Learn more on its page. */
  const failed = (id: MessageId, err: unknown, params: Values = {}) => notes.show(failure(id, err, params));
  /** Before the open flow is replaced or closed: Save, Don't save, Cancel (the kit's Unsaved), when it has changes. */
  // (through a ref: a step after Save or Don't save runs in the closure of the render that asked)
  // Only a flow that is open: on Start (Ctrl W closed it) the starter behind it is no one's work, even if it changed as
  // it settled on a slow machine (#418)
  const dirty = useRef(false);
  dirty.current = project.dirty && (!!file || untitled);
  const guard = (then: () => void, closing?: string) => (dirty.current ? setUnsaved({ closing, then }) : then());
  // A note's key (E2's Save, E3's Review), wired here; Save through a ref: the note outlives the render that made it.
  const saveNow = useRef<() => void>(() => {});
  const shown = ({ act, state, ...n }: Note): Omit<Toast, "id"> => ({
    ...news(n),
    ...(state ? { state } : {}),
    ...(act === "save"
      ? { actions: [{ label: "Save", run: () => saveNow.current() }] }
      : act === "review"
        ? { actions: [{ label: "Review", primary: true, run: () => setReview(true) }] }
        : {}),
  });
  // The flow file the station was started with (`paperboat open f.psf`, psf.load; #261), opened on its starter as File ›
  // Open opens one: its overrides applied, what doesn't fit kept. The page doesn't know where it is: Save asks where.
  // Once per page (a reload too: kept in this tab's session storage): the station sends it again after every hello (a
  // reconnect, a restart with --psf kept), and that must not put it back over what the user did since. Another file
  // asks first when there are changes (guard), as File › Open does.
  const servedKey = useRef<string | null>(null);
  useEffect(() => {
    const served = state.served;
    if (!served) return;
    const key = `${served.name ?? ""}\n${JSON.stringify(served.psf)}`;
    const SERVED = "simplicial.served";
    let seen: string | null = null;
    try {
      seen = sessionStorage.getItem(SERVED);
    } catch {
      /* no storage: once per load of the page */
    }
    if (key === servedKey.current || key === seen) return;
    servedKey.current = key;
    try {
      sessionStorage.setItem(SERVED, key);
    } catch {
      /* as above */
    }
    const name = served.name ?? "the flow";
    guard(() => {
      const misfits = load(served.psf, null);
      project.opened(false);
      const v = versionNote(name, stationOf(served.psf), { name: state.engine }, misfits);
      notes.show(
        v
          ? shown(v)
          : toast(served.psf.paperboat === 0 ? "simplicial.msg.flow-opened-old" : "simplicial.msg.flow-opened", {
              name,
            }),
      );
    });
  }, [state.served]); // eslint-disable-line react-hooks/exhaustive-deps -- once per file the station sends
  // The window's station, found once it says hello (by name; in the hub or folder it was started from, if any): its version for the file.
  useEffect(() => {
    if (!state.engine) return;
    const at = rootOf(OPENING.start);
    findStation({ ...at, name: state.engine }).then(
      (f) => {
        if (!("found" in f)) return;
        setHome(
          (h) =>
            h ?? { ...f.found, ...(at && (f.found.where === "path" || f.found.where === "workspace") ? { at } : {}) },
        );
        setRef((r) =>
          r.name
            ? r
            : {
                name: f.found.name,
                ...(f.found.version ? { version: f.found.version } : {}),
                ...(f.found.sha256 ? { sha256: f.found.sha256 } : {}),
              },
        );
      },
      () => {},
    );
  }, [state.engine]);

  /** Open a flow file read from `at`: on this window's station when it is the flow's (`use`: whatever it names), else after
   *  a word: Can't find it (E1), or Open it on its station (E5); `auto` (the window opened on the file, ?open=): its
   *  station starts, no word; `started` (the window a switch started it in, ?start=): a station that still calls itself
   *  another name is offered as it is, never started again (#263). */
  const take = async (doc: StationFlow | StationFlow0, at: OpenedFile, use = false, auto = false, started = false) => {
    const made = stationOf(doc);
    const name = baseName(at.path);
    const root = rootOf(at);
    if (root) doc = { ...doc, flow: await openLinks(doc.flow, root, at.path) };
    if (WITHOUT) return void (load(doc, at), notes.show(toast("simplicial.msg.flow-without-station", { name })));
    const mine = use || made.name === state.engine;
    let f: Finding | null = null;
    try {
      f = await findStation(
        root
          ? { ...root, ...(use ? { name: state.engine } : { path: at.path }) }
          : { name: mine ? state.engine : made.name, version: made.version },
      );
    } catch {
      /* the page has no server of its own: by name, as before */
    }
    if (!mine) {
      if (!f || !("found" in f)) return cantFind(doc, at, f);
      const way = otherWay({ auto, started });
      if (way === "started") return startedOther(doc, at);
      return way === "switch" ? guard(() => void switchTo(f.found, at)) : otherStation(at, f.found);
    }
    const place = f && "found" in f ? f.found : null;
    guard(() => {
      const misfits = load(doc, at, place ? named(place) : state.engine);
      const inThis = place && root && (place.where === "path" || place.where === "workspace");
      if (place) {
        setHome({ ...place, ...(inThis ? { at: root } : {}) });
        setRef({
          name: place.name,
          ...(place.version ? { version: place.version } : {}),
          ...(place.sha256 ? { sha256: place.sha256 } : {}),
          ...(inThis ? { path: relPath(at.path, place.path) } : {}),
        });
      }
      setUntitled(false);
      const moved = place ? movedNote(stem(at.path), made, place) : null;
      project.opened(openedChanged({ use, made, place, engine: state.engine }));
      const v = place && versionNote(stem(at.path), made, place, misfits);
      if (moved || !v)
        notes.show(
          moved
            ? shown(moved)
            : toast(doc.paperboat === 0 ? "simplicial.msg.flow-opened-old" : "simplicial.msg.flow-opened", { name }),
        );
      if (v) notes.show(shown(v)); // E3 says it opened, and what to look at
    });
  };
  /** Open the page on another station (started first when it isn't running), the flow to open on it in the address. */
  const switchTo = async (
    to: Place | Which,
    open: OpenedFile | null,
    o: { use?: boolean; tab?: Window | null } = {},
  ) => {
    const start = "where" in to ? startOf(to, rootOf(open)) : to;
    try {
      const port = "where" in to && to.port ? to.port : (await startStation(start!)).port;
      const search = toSearch(
        {
          station: `ws://localhost:${port}`,
          open: open ? { hub: open.hub, path: open.path } : undefined,
          use: o.use,
          start: start ?? undefined,
        },
        location.search,
      );
      if (o.tab) o.tab.location.href = `${location.pathname}?${search}`;
      else reloadAt(`${location.pathname}?${search}${location.hash}`); // a morph's way back kept (QA of Morph mode, B1)
      return true;
    } catch (e) {
      o.tab?.close();
      failed("simplicial.msg.station-not-started", e, { station: "name" in to && to.name ? to.name : "the station" });
      return false;
    }
  };
  /** An example's window: the station of its folder `at`, the one running if there is one (findStation, as a .psf's). */
  const openExampleStation = async (at: string) => {
    const root = { folder: at.replace(/[\\/][^\\/]+[\\/]*$/, "") || "/" },
      path = baseName(at);
    const st = await listHub(root).then(
      () => listedAt(root, path)?.station,
      () => undefined,
    );
    const f = st?.name ? await findStation({ ...root, name: st.name, version: st.version }).catch(() => null) : null;
    const running = f && "found" in f && f.found.port ? f.found : null;
    return switchTo(running ?? { ...root, path }, null);
  };
  /** Open the flow without a station: read only, its blocks lost blocks, nothing runs. */
  const without = (at: OpenedFile) =>
    reloadAt(
      `${location.pathname}?${toSearch({ open: { hub: at.hub, path: at.path }, nostation: true }, location.search)}${location.hash}`,
    );
  // E1: no station found anywhere it looked.
  const cantFind = (doc: StationFlow | StationFlow0, at: OpenedFile, f: Finding | null) => {
    const made = stationOf(doc),
      name = baseName(at.path);
    project.tell({
      title: `Can't find ${named(made)}`,
      text: [
        `${name} is a flow on ${made.name}${made.path ? `, and points to ${made.path}, which isn't there` : ""}. No station called ${made.name} is anywhere else Simplicial looked:`,
      ],
      looked: f && "missing" in f ? lookedList(f, ws?.name) : undefined,
      actions: [
        ...(at.hub
          ? [
              {
                label: "Find the station…",
                primary: true,
                run: () => {
                  finding.current = { doc, at };
                  setFilePick("find");
                },
              },
            ]
          : []),
        { label: "Open without a station", run: () => without(at) },
        { label: "Cancel" },
      ],
    });
  };
  // E5: the flow's station isn't this window's.
  const otherStation = (at: OpenedFile, place: Place) => {
    const it = stem(at.path);
    project.tell({
      title: `Open ${it} on ${place.name}?`,
      text: [
        `This window works on ${state.engine}. Switch it to ${place.name}, or open ${it} in a new window and keep ${state.engine} here.`,
      ],
      actions: [
        { label: "Switch", primary: true, run: () => guard(() => void switchTo(place, at)) },
        { label: "New window", run: () => void switchTo(place, at, { tab: window.open("", "_blank") }) },
        { label: "Cancel" },
      ],
    });
  };
  // #263: the station this window started for the flow calls itself another name than the flow's.
  const startedOther = (doc: StationFlow | StationFlow0, at: OpenedFile) => {
    project.tell({
      ...startedNote(stem(at.path), stationOf(doc).name, state.engine),
      actions: [
        { label: "Open on this station", primary: true, run: () => void take(doc, at, true) },
        { label: "Cancel" },
      ],
    });
  };
  /** Find the station… (E1's): a .pst picked in the hub; another station's name asks first, then the flow opens on it. */
  const foundIt = (root: Root, path: string) => {
    setFilePick(null);
    const it = finding.current;
    const st = listedAt(root, path)?.station;
    if (!it || !st) return void notes.show(toast("simplicial.msg.station-unreadable", { path }));
    const go = () =>
      st.name === state.engine
        ? void take(it.doc, it.at, true)
        : void switchTo({ ...root, path }, it.at, { use: true });
    const made = stationOf(it.doc);
    if (st.name === made.name) return go();
    project.tell({
      title: `This is ${st.name}, not ${made.name}`,
      text: [`Open ${stem(it.at.path)} on ${named(st)}? Its changes that don't fit ${st.name} are kept in the file.`],
      actions: [{ label: "Use it", primary: true, run: go }, { label: "Cancel" }],
    });
  };

  /** The picker's preview of a flow or a station: its station, and where the flow points to it. */
  const describe = (e: FileEntry) => {
    const st = (e as HubEntry).station;
    return (
      st && (
        <dl className="facts">
          <dt>station</dt>
          <dd>{named(st)}</dd>
          {st.path && (
            <>
              <dt>at</dt>
              <dd>{st.path}</dd>
            </>
          )}
        </dl>
      )
    );
  };
  /** The station's starter again, no file. */
  const fresh = () => {
    load(buildProject({ station: ref, flow: state.starter.graph ?? { nodes: [], edges: [] } }), null);
    setRef((r) => ({
      name: r.name || state.engine,
      ...(r.version ? { version: r.version } : {}),
      ...(r.sha256 ? { sha256: r.sha256 } : {}),
    }));
    project.opened();
  };
  /** File › New flow: the station's starter, unsaved until Save asks where. Close file: back to Start. */
  const newProject = () =>
    guard(() => {
      fresh();
      setUntitled(true);
    });
  const closeFile = () =>
    guard(() => {
      fresh();
      setUntitled(false);
    });
  /** Work somewhere else (a folder, a hub, nothing): the open flow closes first (unsaved work asks), then Start.
   *  `what`: the folder or hub on its way: Start, the well and Connect to a hub say so until it is open. */
  const switchWs = (
    to: Parameters<typeof setWorkspace>[0],
    said?: (w: Workspace | null) => string,
    then?: () => void,
    what?: Omit<Opening, "error" | "detail">,
  ) =>
    guard(() => {
      const work = () =>
        setWorkspace(to).then((r) => {
          setWs(r.workspace);
          loadRecent();
          fresh();
          setUntitled(false);
          if (said) notes.show(toast("simplicial.msg.workspace-changed", { name: said(r.workspace) }));
          then?.();
        });
      void (what ? opener.open(what, work) : work()).catch((e) => failed("simplicial.msg.workspace-not-changed", e));
    }, closingWs);
  const workInFolder = (path: string) =>
    switchWs({ folder: path }, (w) => w?.name ?? baseName(path), undefined, { name: baseName(path), path });
  const connect = (id: string, thenOpen = false) =>
    switchWs({ hub: id }, (w) => w?.name ?? id, thenOpen ? () => setFilePick("open") : undefined, {
      name: hubs.find((h) => h.id === id)?.name ?? id,
      hub: id,
    });
  const closeWorkspace = () => switchWs({});
  /** Open folder…: the system's dialog in a Paperboat window, else the path typed. */
  const openFolder = async () => {
    const sh = shell();
    if (!sh) return setAsk("folder");
    const p = await sh.pickFolder("Open folder");
    if (p) workInFolder(p);
  };
  /** Open example: where it is, in a new window (`paperboat example open`). One of a package you don't have, from the
   *  indexes or a link, is offered first (paperboat#296, the kit's ExampleOffer: what the package adds, from its
   *  install's dry run); Install and open installs it as every install does, then opens it. */
  type Offer = NonNullable<typeof offer>;
  const offerExample = (o: Offer) => {
    setOffer(o);
    const said = (adds: OfferedAddon[]) => setOffer((x) => (x && x.id === o.id ? { ...x, adds } : x));
    packagePlan(o.pkg).then(
      (plan) => said(offeredAddons(plan)),
      () => said([]),
    );
  };
  const openAnExample = (id: string) =>
    openExample(id, example ? opened?.to : ws?.root).catch((e) => {
      const i = installOffer(e);
      if (!i) return failed("simplicial.msg.example-not-opened", e);
      offerExample({
        id,
        name: examples.find((x) => x.id === id)?.name ?? id.split("/").pop()!,
        pkg: i.package,
        version: i.version || undefined,
      });
    });
  const installAndOpen = (o: Offer) => {
    const t = notes.show({
      ...toast("simplicial.msg.package-installing", { package: o.pkg, line: `for the example ${o.name}` }),
      state: "working",
    });
    const version = o.version ?? examples.find((x) => x.id === o.id)?.version ?? "";
    installPackage(o.pkg, version, (line) =>
      notes.show({ id: t, ...toast("simplicial.msg.package-installing", { package: o.pkg, line }), state: "working" }),
    ).then(
      async () => {
        setExamples(await listExamples());
        notes.show({
          id: t,
          ...toast("simplicial.msg.package-installed", {
            package: o.pkg,
            version: version ? ` ${version}` : "",
            example: o.name,
          }),
        });
        await openAnExample(o.id);
      },
      (e) => notes.show({ id: t, ...failure("simplicial.msg.package-not-installed", e, { package: o.pkg }) }),
    );
  };
  /** The example banner's Copy: into the folder it was opened from, else one picked as Open folder… picks it. */
  const copyTo = (to: string) =>
    void copyExample(opened!.id, to).then(
      (path) => notes.show(toast("simplicial.msg.example-copied", { path: tilde(path, userHome) })),
      (e) => failed("simplicial.msg.example-not-copied", e, { name: opened!.name }),
    );
  const copyExampleTo = async () => {
    if (opened!.to) return copyTo(opened!.to);
    const sh = shell();
    if (!sh) return setAsk("copy-to");
    const p = await sh.pickFolder("Copy the example to");
    if (p) copyTo(p);
  };
  /** A save in an example's window: refused, its Copy offered (the server refuses one too). */
  const refuse = () =>
    notes.show({
      ...toast("simplicial.msg.is-example", { name: opened?.name ?? ws?.name ?? "This", why: READ_ONLY }),
      ...(opened ? { actions: [{ label: "Copy it", primary: true, run: () => void copyExampleTo() }] } : {}),
    });
  const newHub = () => notes.show(toast("simplicial.msg.hubs-in-malachite"));
  const askConnect = async (thenOpen = false) => {
    setHubs(await listHubs());
    setAsk(thenOpen ? "connect-open" : "connect");
  };
  /** Open file…: in a hub, our picker over it; outside one, a local file or a hub (Malachite installed), else a local file. */
  const openFile = async (types: readonly string[] = TYPES) => {
    setOpenTypes(types);
    const known = await listHubs();
    setHubs(known);
    if (ws?.kind === "hub") return setFilePick("open");
    if (known.length) return setAsk("open");
    void openLocal(types);
  };
  const openLocal = async (types = openTypes) => {
    const sh = shell();
    if (!sh) return setAsk("file");
    const p = await sh.pickFile([...types], types.includes("psf") ? "Open a flow or a station" : "Open a station");
    if (p) openPath(p);
  };
  /** A file on this computer (its absolute path): its folder, or the hub that holds it, becomes the workspace, then it opens. */
  const openPath = (path: string) =>
    guard(
      () =>
        void (async () => {
          try {
            const r = await setWorkspace({ file: path });
            setWs(r.workspace);
            loadRecent();
            const root = rootOf(r.workspace);
            if (!root || !r.path) throw new Error("not in a folder");
            await openIn(root, r.path);
          } catch (e) {
            failed("simplicial.msg.not-opened", e, { name: baseName(path) });
          }
        })(),
      path.startsWith(`${ws?.root ?? "\0"}/`) ? undefined : closingWs,
    );
  /** Picking a .pst opens its station on its starter (a new flow); a .psf opens on its station. */
  const openIn = async (root: Root, path: string) => {
    setFilePick(null);
    if (path.endsWith(".pst")) {
      if (!state.engine) return void switchTo({ ...root, path }, null); // no station yet (Choose a station's Open .pst…): straight to it
      const st =
        listedAt(root, path)?.station ??
        (await listHub(root).then(
          () => listedAt(root, path)?.station,
          () => undefined,
        ));
      if (st?.name === state.engine) return newProject();
      return project.tell({
        title: `Open ${st ? st.name : baseName(path)}?`,
        text: [
          `This window works on ${state.engine}. Switch it to ${st?.name ?? "that station"} (a new flow on its starter), or open it in a new window.`,
        ],
        actions: [
          { label: "Switch", primary: true, run: () => guard(() => void switchTo({ ...root, path }, null)) },
          {
            label: "New window",
            run: () => void switchTo({ ...root, path }, null, { tab: window.open("", "_blank") }),
          },
          { label: "Cancel" },
        ],
      });
    }
    try {
      await take(await readFlow(root, path), { ...root, path });
    } catch (e) {
      failed("simplicial.msg.not-opened", e, { name: path });
    }
  };
  /** File › Open recent and the Start page's Recent: a folder, a hub, or a file (its folder or hub comes with it). */
  const openRecent = (e: RecentEntry) =>
    e.kind === "folder" ? workInFolder(e.path) : e.kind === "hub" && e.hub ? connect(e.hub) : openPath(e.path);
  const recentItems = recentMenu(
    recentFor({ version: 1, recent }, "simplicial", { hubs: hubs.length > 0 }),
    openRecent,
    () =>
      void clearRecent().then(
        (r) => setRecent(r.recent ?? []),
        (e) => failed("simplicial.msg.recent-not-cleared", e),
      ),
  );
  /** Save as… in a browser: a download, named after the file; its station by name only (no path). */
  const download = () => {
    const a = document.createElement("a");
    const { path: _path, ...station } = ref;
    const kept = flowFile(station);
    // a download has no hub or folder for its links to stay in: their insides go as copies
    const psf = { ...kept, flow: { ...kept.flow, groups: kept.flow.groups?.map(({ source: _s, ...g }) => g) } };
    a.href = URL.createObjectURL(new Blob([JSON.stringify(psf, null, 2)], { type: "application/json" }));
    a.download = `${file ? stem(file.path) : state.engine || "flow"}.psf`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setFile({ path: a.download });
    setRef(station);
    project.saved();
  };
  /** Save as…: in a hub, our picker; else the system's dialog (its folder, or the hub that holds it, becomes the workspace), else a download. */
  const saveFileAs = async () => {
    if (example) return refuse();
    if (ws?.kind === "hub") return setFilePick("save");
    const sh = shell();
    if (!sh) return download();
    const p = await sh.pickSave(`${file ? stem(file.path) : state.engine || "flow"}.psf`, ["psf"], "Save the flow as");
    if (!p) return;
    try {
      const r = await setWorkspace({ file: p });
      setWs(r.workspace);
      const root = rootOf(r.workspace);
      if (!root || !r.path) throw new Error("not in a folder");
      await saveIn(root, r.path);
    } catch (e) {
      failed("simplicial.msg.not-saved", e, { name: baseName(p) });
    }
  };
  /** Write the flow to `path` in a hub or folder: its station's path from there (that place's station of its name), else by name (E8). */
  const writeIn = async (root: Root, path: string): Promise<Note | null> => {
    if (example) throw new Error(READ_ONLY);
    let f: Finding | null = null;
    try {
      f = await findStation({ ...root, name: state.engine, version: ref.version });
    } catch {
      /* by name */
    }
    const place = f && "found" in f && (f.found.where === "path" || f.found.where === "workspace") ? f.found : null;
    const { path: _path, ...rest } = ref;
    const station: StationRef = place
      ? {
          name: place.name,
          ...(place.version ? { version: place.version } : {}),
          ...(place.sha256 ? { sha256: place.sha256 } : {}),
          path: relPath(path, place.path),
        }
      : rest;
    const psf = flowFile(station);
    await writeFlow(root, path, { ...psf, flow: collapseLinks(psf.flow) });
    setRef(station);
    project.saved();
    loadRecent();
    if (place) setHome({ ...place, at: root });
    const nameOf = (r: Root) => (r.hub ? hubOf(r.hub).name : baseName(r.folder!));
    const apart = !place && home?.at && JSON.stringify(home.at) !== JSON.stringify(root) ? nameOf(home.at) : undefined;
    return apart ? apartNote(stem(path), state.engine, apart, nameOf(root)) : null;
  };
  const saveIn = async (root: Root, path: string) => {
    setFilePick(null);
    try {
      const apart = await writeIn(root, path);
      setFile({ ...root, path });
      setUntitled(false);
      notes.show(apart ? shown(apart) : toast("simplicial.msg.saved", { name: baseName(path) }));
    } catch (e) {
      failed("simplicial.msg.not-saved", e, { name: baseName(path) });
    }
  };
  /** Save: back where it came from; a new flow, or a download, asks where (Save as…). */
  const saveFile = () => {
    if (example) return refuse();
    const root = rootOf(file);
    if (!root || !file) return void saveFileAs();
    void saveIn(root, file.path);
  };
  saveNow.current = saveFile;
  // ?open=<hub>:<path>: the flow to open once the station has said hello (it survives a station switch), or without one;
  // no hub: the folder the page's server works in.
  const opening = useRef(false);
  useEffect(() => {
    const o = OPENING.open;
    // the station's starter first: graph.load ends it (variables.load and station.load come before it), so no timer
    // a window opened on a file with no station of its own (Malachite's Open in Simplicial): straight to the flow's station
    const first = !OPENING.station && !OPENING.start && !WITHOUT;
    if (!o || opening.current || !(WITHOUT || first || (booted && state.engine && state.starter.graph))) return;
    opening.current = true;
    void (async () => {
      try {
        const served = await getWorkspace();
        setWs(served.workspace);
        const root: Root | undefined = o.hub ? { hub: o.hub } : rootOf(served.workspace);
        if (!root) throw new Error("no folder open");
        if (first) {
          const f = await findStation({ ...root, path: o.path });
          // the station the flow itself points to: take it whatever it names (`use`); on its way, the page reloads there
          if ("found" in f && (await switchTo(f.found, { ...root, path: o.path }, { use: true }))) return;
        }
        // auto once: after the switch (?start=) the flow is on its station; a mismatch then asks, it doesn't loop
        await take(
          await readFlow(root, o.path),
          { ...root, path: o.path },
          OPENING.use,
          !OPENING.start,
          !!OPENING.start,
        );
      } catch (e) {
        failed("simplicial.msg.not-opened", e, { name: o.path });
      }
      setPending(false);
      // asked once: a reload doesn't ask again (unsaved work comes back as Restore)
      window.history.replaceState(
        window.history.state,
        "",
        `?${toSearch({ station: OPENING.station, nostation: WITHOUT, ...(WITHOUT ? { open: o } : {}) }, location.search)}`,
      );
    })();
  }, [booted, state.engine, state.starter.graph]); // eslint-disable-line react-hooks/exhaustive-deps -- once
  // E6: while the window waits for its station, what the station's start says (`/__paperboat/status`): failed, and why.
  const [startFailed, setStartFailed] = useState<Status | null>(null);
  const [asked, setAsked] = useState<string[] | null>(null); // the toolkits the wait screen's Install asks for, until the server answers
  const [installStatus, setInstallStatus] = useState<Status | null>(null); // the page server installing them (#136): its start record
  const installing = installStatus?.missing ?? asked;
  const needs = startFailed?.missing?.length ? startFailed.missing : null;
  useEffect(() => {
    if (booted || WITHOUT || !PORT) return;
    const t = window.setInterval(
      () =>
        void stationStatus().then(
          (all) => {
            const s = all.find((x) => x.port === PORT);
            setStartFailed(s?.state === "failed" ? s : null);
            setInstallStatus(s?.state === "installing" ? s : null);
          },
          () => {},
        ),
      1000,
    );
    return () => window.clearInterval(t);
  }, [booted]);
  const showLog = () => {
    setConsoleOpen(true);
    if (PORT)
      void stationLog(PORT).then(
        (text) => {
          for (const line of text.split("\n").filter(Boolean).slice(-200)) log("info", line);
        },
        () => {},
      );
  };
  const runStates = useMemo(
    () => ({
      active: new Set(state.active),
      failed: new Set(state.failed),
      queued: new Set(state.queued),
      cached: new Set(state.cached),
      progress: state.progress,
    }),
    [state.active, state.failed, state.queued, state.cached, state.progress],
  );
  // A plate drawn `when` its block's latest value is on (a lit Lamp).
  const onKey = Object.entries(state.latest)
    .filter(([, v]) => (typeof v === "number" ? v > 0.5 : false))
    .map(([k]) => k)
    .join("\n");
  const onBlocks = useMemo(() => new Set(onKey ? onKey.split("\n") : []), [onKey]);

  useEffect(() => {
    if (!booted) return;
    const f = requestAnimationFrame(() => requestAnimationFrame(() => setStill(false)));
    return () => cancelAnimationFrame(f);
  }, [booted]);
  const projectName = file ? stem(file.path) : state.engine;
  useEffect(() => {
    document.title = projectName ? `${project.dirty ? "● " : ""}${projectName} · Simplicial` : "Simplicial";
  }, [projectName, project.dirty]);
  useEffect(() => {
    if (state.stationView.view === "graph") setSview("graph");
  }, [state.stationView.view]);

  const station = state.stationView.visible !== false;
  const shownPage: Page = !station && page === "station" ? "flow" : page;
  const pages = station ? PAGES : PAGES.filter((p) => p !== "station");
  const hid = (p: Pane) => hidden[mode].includes(p);
  // the panels as laid out: those the window has no room for folded, one opened again lying over the pages; every
  // show or hide of a side panel goes through it (Lookout's drawers, the Variables; the Board's drawer passes through)
  const fit = usePanelFit({
    hidden: Object.fromEntries(PANES[mode].map((p) => [p, hid(p)])),
    onHidden: (next) => setHidden((h) => ({ ...h, [mode]: PANES[mode].filter((p) => next[p]) })),
    panels: {
      ...(mode === "lookout" ? Object.fromEntries(Object.entries(LOOK_W).filter(([p]) => station || p !== "st")) : {}),
      r: VARS_W,
    },
    main: PAGES_MIN,
    fixed: rowFixed(mode, station),
    rail: mode === "navigator" ? 52 : GUTTER,
  });
  const shut = (p: Pane) => !!fit.hidden[p];
  // Focus mode (Ctrl Shift F, View › Focus mode; paperboat-ui#67): every drawer of every view mode collapses (the
  // Variables, Navigator's; Commander's Board drawer; Lookout's Station and Flow drawers), so a mode switched to is
  // focused too; the same key opens them again as they were. The rail and the bar stay.
  const drawers: PanelsHidden = Object.fromEntries(
    MODES.flatMap((m) =>
      PANES[m].filter((p) => station || p !== "st").map((p) => [`${m}.${p}`, hidden[m].includes(p)]),
    ),
  );
  const focusMode = useFocusMode({
    hidden: drawers,
    remember: "simplicial.focus",
    onHidden: (next) =>
      setHidden(
        (h) =>
          Object.fromEntries(
            MODES.map((m) => [
              m,
              [...h[m].filter((p) => !(`${m}.${p}` in next)), ...PANES[m].filter((p) => next[`${m}.${p}`])],
            ]),
          ) as Record<Mode, Pane[]>,
      ),
  });
  const go = (p: Page) => {
    if (p === "station" && !station) return;
    setMode("navigator");
    setPage(p);
  };

  const missing = nodes.some((n) => isBlock(n) && n.data.missing);
  // inside a linked group the blocks are its file's: read-only here
  const linkedTo = levelPath(level, nodes).find((g) => g.data.source)?.data.source;
  const linkedLock = linkedTo ? `Linked to ${linkedTo.path}: Unlink it to edit it here` : "";
  const lostLink = nodes.find((n): n is GroupNode => isFrame(n) && !!n.data.lost);
  const whyNot = running
    ? "A run is in progress"
    : state.connection !== "open"
      ? "Not connected to a station"
      : !nodes.length
        ? "The flow is empty: add a block (/)"
        : missing
          ? "A block this station doesn't have is on the flow: replace or delete it"
          : lostLink
            ? `${lostLink.data.label}'s subsystem file is missing: Locate it on its card`
            : "";
  /** Arrange the Board, in view: its page in Navigator, its drawer open in Commander. */
  const arrangeBoard = () => {
    if (!arranging && mode === "navigator") setPage("board");
    if (!arranging && mode === "commander" && hid("bd")) fit.toggle("bd", false);
    setArranging((a) => !a);
  };
  const run = () => {
    if (whyNot) return;
    if (mode === "commander" && hid("bd")) fit.toggle("bd", false); // a run is watched on the Board
    send({
      type: "graph.run",
      graph: resolveMasks(toGraph(nodes, edges, state.loaded?.flow)),
      ...(state.station ? { station: state.station } : {}),
      ...(Object.keys(runSettings).length ? { settings: runSettings } : {}),
      variables: state.variables,
    });
  };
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
  /** What a .pss needs and you haven't (paperboat#259, #282): the kit's NeedsNotice at the top of the bay, a row per
   *  toolkit from `paperboat package check`, each with the one install known to fit. It replaces #237's toast. The kit's
   *  useNeeds holds the rows per file, runs the installs and keeps their work; a file checked again (opened again) shows
   *  it again, and hiding lasts until then. */
  const fileNeeds = useNeeds<FileNeed, SubsystemFile>({
    check: async (_what, f) => {
      const asked = pssNeeds(f);
      if (!asked.length) return null;
      const checks = await checkNeeds(asked);
      if (!checks) return null;
      // the CLI refused the list: every row says so, in its words (#330)
      if (!Array.isArray(checks)) return refusedRows(asked, checks.refused).map((r) => ({ ...r, refused: true }));
      return needRows(checks, f, state.toolkits, state.blocks);
    },
    // a toolkit loads when the station starts, so it restarts once, after the installs
    install: async (r, { line }) => {
      await installPackage(r.install!.package, r.install!.version, line);
      return `installed ${r.install!.version} · restarting the station…`;
    },
    after: () => restartStation(),
  });
  const checkFile = (what: string, f: SubsystemFile) => fileNeeds.ask(what, f);
  // the toolkits changed (an install here or anywhere, the station back after its restart): each notice checked again,
  // so a met row ticks and the line goes once all are; not while one of its installs is at work
  useEffect(() => fileNeeds.recheck(), [state.toolkits]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A refusal's Details: all the CLI said, in the Console. */
  const needDetails = (r: NeedRow) => {
    for (const line of (r.work?.why ?? "").split("\n").filter(Boolean)) log("error", line);
    setConsoleOpen(true);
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
  const cancel = () => send({ type: "run.cancel" });
  /** The next run's settings (the run notch's, Run settings…): a new speed reaches the run in progress at once. */
  const setRun = (next: RunSettings) => {
    const speed = (s: RunSettings) => s.speed ?? state.runDefaults.speed ?? 0;
    if (running && speed(next) !== speed(runSettings)) send({ type: "run.speed", speed: speed(next) });
    setRunSettings(next);
  };
  const errors = state.logs.filter((l) => l.level === "error").length;

  // the hub's files (the well's Files key: Simplicial has no Files panel, so the kit's flyout over the bay) and its
  // other apps (Switch app…, Alt A), paperboat-ui#129. A flow or a station opens here; another app's file in that app.
  const showFiles = () => setFly((o) => !o);
  /** Unsaved work settled before the window leaves for another app (a file there, Switch app…, Back): Save or Don't
   *  save goes on; Cancel stays (the promise waits). */
  const settled = () => new Promise<boolean>((ok) => guard(() => ok(true)));
  const openHubFile = (p: string) => {
    const root = rootOf(ws);
    if (!root) return;
    void openAnywhere(p, {
      apps,
      self: "simplicial",
      mode: shared.open,
      openIn: (app, path) => openInApp(root, app, path),
      here: (path) =>
        TYPES.some((t) => path.toLowerCase().endsWith(`.${t}`))
          ? guard(() => void openIn(root, path))
          : notes.show(toast("simplicial.msg.no-app-opens", { name: baseName(path) })),
      before: settled,
    }).catch((e) => failed("simplicial.msg.not-opened", e, { name: baseName(p) }));
  };
  const pickFolder = (title: string): Promise<string | null> => {
    const sh = shell();
    return sh ? sh.pickFolder(title) : new Promise((done) => setAskFolder({ title, done }));
  };
  const makeFrom = (paths: string[]) => {
    setFly(false);
    setMaking(paths);
  };
  /** Show files' menu: Open on a file, and Make a package from these… with the chosen files (else the one pressed). */
  const filesMenu = (entry?: FileEntry, chosen: FileEntry[] = []) => {
    const paths = chosen.filter((e) => e.kind === "file").map((e) => e.path);
    return [
      ...(entry?.kind === "file"
        ? [
            {
              id: "open",
              label: "Open",
              run: () => {
                setFly(false);
                openHubFile(entry.path);
              },
            },
            "-" as const,
          ]
        : []),
      makeItem(paths, () => makeFrom(paths)),
    ];
  };
  const openSwitcher = () => {
    if (ws) void listSessions().then((s) => setSwitcher(switchItems(s, recent, ws.root, "simplicial")));
  };
  const appLabels = Object.fromEntries(apps.map((a) => [a.name, a.label]));

  const picked = nodes.some((n) => n.selected && !(isBlock(n) && n.data.def.linked));
  // the File menu is the kit's (the same in every app); the rest is Simplicial's own
  const showStart = booted && !WITHOUT && !pending && !file && !untitled;
  const files = fileItems(
    fileMenu({
      noun: "flow",
      workspace: ws,
      file: booted && !showStart,
      hubs: hubs.length > 0,
      recent: recentItems,
      onNew: newProject,
      onOpenFile: () => void openFile(),
      onOpenFolder: () => void openFolder(),
      onConnect: () => void askConnect(),
      onSave: saveFile,
      onSaveAs: () => void saveFileAs(),
      onCloseFile: closeFile,
      onCloseWorkspace: closeWorkspace,
      onSettings: () => setSettings("general"),
    }),
    running,
    example ? READ_ONLY : "",
  );
  // Screenshot and annotate (Alt S, the kit's): Save writes into the hub's or folder's screenshots/; none in an example
  const shotRoot = ws ? rootOf(ws) : null;
  const shot = useScreenshot({
    app: "simplicial",
    folder: ws?.name,
    save:
      shotRoot && !example
        ? async (files) => {
            for (const f of files) await writeShot(shotRoot, f.path, f.data);
          }
        : null,
    notify: notes.show,
  });
  const commands = [
    ...files,
    ...registry(
      {
        mode,
        page: shownPage,
        station,
        hidden: hid,
        focus: focusMode.on,
        console: consoleOpen,
        theme,
        running,
        whyNot,
        flow: {
          lock,
          undo: history.canUndo,
          redo: history.canRedo,
          copy: picked,
          paste: !!flow.current?.canPaste(),
          arrange: canArrangeFlow(nodes, level),
          picked: !lock && (nodes.some((n) => n.selected) || edges.some((e) => e.selected)),
        },
        board: arranging,
        sampleTimes: sampleOverlay,
      },
      {
        setMode,
        go,
        toggle: fit.toggle,
        focus: focusMode.toggle,
        console: () => setConsoleOpen((o) => !o),
        setTheme: pickTheme,
        search: () => setSearch((s) => (s ? null : {})),
        run,
        cancel,
        player: () => player.current?.toggle(),
        station: () => setPicker(true),
        runSettings: WITHOUT ? undefined : () => setRunDialog(true),
        toolkits: WITHOUT ? undefined : () => setToolkits(true),
        runtimes: () => void manageRuntimes().catch((e) => failed("simplicial.msg.launcher-not-opened", e)),
        report: () => window.open(ISSUES, "_blank", "noopener"),
        docs: openDocs,
        about: () => setAbout(true),
        shortcuts: () => setSettings("shortcuts"),
        undo: history.undo,
        redo: history.redo,
        cut: () => flow.current?.cut(),
        copy: () => flow.current?.copy(),
        paste: () => flow.current?.paste(),
        all: () => {
          go("flow");
          flow.current?.selectAll();
        },
        arrange: () => void flow.current?.arrange(),
        arrangeBoard,
        sampleTimes: () => setSampleOverlay((on) => !on),
        placePss,
      },
    ),
    ...exampleCommands(
      examples,
      (id) => void openAnExample(id),
      (e) =>
        offerExample({
          id: e.id,
          name: e.name,
          pkg: e.package!,
          version: e.version ?? undefined,
          index: e.index ?? undefined,
        }),
    ),
    ...hubCommands({ onFiles: showFiles, onSwitch: openSwitcher }).map((c) => ({
      ...c,
      enabled: !!ws,
      why: "no folder open",
    })),
    // the command search's, not a menu's: the files are chosen in Show files
    {
      id: "package.make",
      label: MAKE_LABEL,
      menu: "files",
      group: "files",
      enabled: !!ws && chosenFiles.length > 0,
      why: ws ? MAKE_WHY : "no folder open",
      meta: chosenFiles.length ? `${chosenFiles.length} file${chosenFiles.length === 1 ? "" : "s"}` : undefined,
      run: () => makeFrom(chosenFiles),
    },
    ...shot.commands,
  ];
  useShortcuts(booted ? commands : []);

  /** Quick add at a point: the cursor over the Flow, else a third down its middle; only where the Flow is in view. */
  const quickAdd = (at?: { x: number; y: number }) => {
    const r = flowBody.current?.getBoundingClientRect();
    if (!r || !flowInView || lock) return;
    setSearch({ at: at ?? mouse.current ?? { x: r.left + r.width / 2 - 200, y: r.top + r.height / 3 } });
  };
  const flowInView = (mode !== "navigator" || shownPage === "flow") && !(mode === "lookout" && shut("fl"));
  // Esc cancels a run, else leaves a replay (once nothing floats: menus, the Console and the search take Esc first); / is quick add
  // (one listener for good, the latest state through a ref: one added again on each render can be taken off during the
  // very key that re-renders the page, as the run notch's Esc does, and never hear it)
  const onPageKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onPageKey.current = (e: KeyboardEvent) => {
    // a key something took already (the run notch's Esc closing it) is not the page's
    if (!booted || e.defaultPrevented || typing(e.target) || ownKeys(e.target) || e.ctrlKey || e.metaKey || e.altKey)
      return;
    if (e.key === "Escape" && running) {
      e.preventDefault();
      cancel();
    } else if (e.key === "Escape" && state.replay) {
      e.preventDefault();
      replay.exit();
    } else if (e.key === "/" && !search) {
      e.preventDefault();
      quickAdd();
    }
  };
  // F1: the docs' page of the panel or dialog with the focus, else Simplicial's docs (docs.ts)
  useEffect(() => {
    addEventListener("keydown", f1Key);
    return () => removeEventListener("keydown", f1Key);
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => onPageKey.current(e);
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  // Ctrl K: the registry's commands, the catalog's blocks and the variables; quick add: the blocks alone, by toolkit
  const blocks = useMemo(
    () => state.blocks.filter((b) => !b.linked).sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "")),
    [state.blocks],
  );
  const blockItems: SearchItem[] = blocks.map((b) => ({
    id: `b:${b.type}`,
    label: b.label,
    detail: `${b.kind} · ${b.group ?? b.type}`,
    group: b.group ?? "Blocks",
    scope: "Blocks",
    icon: b.kind === "monitor" ? "a-board" : "a-flow",
    run: () => {
      if (search?.at) flow.current?.place(b, search.at);
    },
  }));
  // Ctrl K also lists the stations that answer: pick one to open the page on it.
  const stations = useStations(!!search && !search.at, 0, URL_).found;
  const searchItems: SearchItem[] = search?.at
    ? blockItems
    : [
        ...commands
          .filter((c) => !c.quiet)
          .sort((a, b) => Number(!isEnabled(a)) - Number(!isEnabled(b)))
          .map(
            (c): SearchItem => ({
              // what can't run goes last
              id: c.id,
              label: c.label,
              group: c.group === EXAMPLES_TO_INSTALL ? EXAMPLES_TO_INSTALL_LABEL : "Commands",
              scope: "Commands",
              icon: c.id.startsWith("view.") && PAGES.includes(c.id.slice(5) as Page) ? "go" : "command",
              detail: c.id.startsWith("example:") ? c.meta : MENUS.find((m) => m.id === c.menu)?.label,
              shortcut: c.shortcut,
              disabled: !isEnabled(c),
              why: c.why,
              run: c.run,
            }),
          ),
        ...blockItems.map((b) => ({ ...b, group: "Blocks" })),
        ...stations.map(
          (f): SearchItem => ({
            id: `s:${f.url}`,
            label: `Station: ${f.name}`,
            group: "Stations",
            scope: "Stations",
            icon: "go",
            detail: f.url === URL_ ? `${f.url} · open now` : f.url,
            disabled: f.url === URL_,
            why: "The page is on this station",
            run: () => openStation(f.url),
          }),
        ),
        ...state.variables.map(
          (v): SearchItem => ({
            id: `v:${v.name}`,
            label: v.name,
            group: "Variables",
            scope: "Variables",
            icon: "a-variables",
            detail: [v.expr ? `ƒ ${v.expr}` : fmt(v.value ?? state.varValues[v.name] ?? ""), v.unit, v.group]
              .filter(Boolean)
              .join(" · "),
            run: () => fit.toggle("r", false),
          }),
        ),
      ];
  // Ctrl K's line over the keys for an example of a package you don't have: what Enter does
  const exampleFooter = (sel: SearchItem | undefined) => {
    const e =
      sel?.group === EXAMPLES_TO_INSTALL_LABEL
        ? examples.find((x) => `example:${x.id}` === sel.id && x.source === "index")
        : undefined;
    return e ? exampleLine(e) : undefined;
  };

  // the Board's tabs (the layout's; a strip only with two or more) and its latest readouts (the hidden drawer's head)
  const tabs = [...new Set(layout?.tabs ?? [])];
  const readouts = Object.keys(monitors)
    .flatMap((k) => {
      const v = state.latest[k],
        m = monitors[k];
      return typeof v === "number" && m.inputs?.length === 1 ? [[k, v, m.sources?.[m.inputs[0]]?.unit] as const] : []; // one input: one reading
    })
    .slice(0, 4);
  // a finished clock run on the timeline: the notch's line scrubs it (ReplayBar.tsx)
  const span =
    !running && state.runDefaults.mode === "clock" && state.run ? runSpan(state.traces, state.sceneHistory) : null;
  const notch = (
    <RunNotch
      run={state.run ?? null}
      running={running}
      whyNot={whyNot}
      onRun={run}
      onCancel={cancel}
      clock={state.runDefaults.mode === "clock"}
      defaults={state.runDefaults}
      value={runSettings}
      onChange={setRun}
      replay={state.replay}
      playback={state.playback}
      span={span}
      controls={replay}
      note={
        span
          ? thinNote(state.sceneHistory.thinned, state.sceneHistory.span(), state.sceneHistory.frames.length)
          : undefined
      }
      native={state.native}
      failed={state.run?.error ?? (state.failed.length ? `${state.failed[0]} failed` : state.run?.logged)}
      onSettings={WITHOUT ? undefined : () => setRunDialog(true)}
      handle={player}
    />
  );
  const [hoverVar, setHoverVar] = useState<string | null>(null); // the Variables row the pointer is on: its blocks are marked
  // what a param can be bound to: the flow's variables, then Julix's live ones they don't hide (the station resolves them so)
  const live = useMemo(
    () => liveOf(state.remoteVariables, state.pageVariables),
    [state.remoteVariables, state.pageVariables],
  );
  const boundable = useMemo(() => bindable(state.variables, live), [state.variables, live]);
  const vars = useMemo(
    () => ({
      list: boundable,
      values: state.varValues,
      show: () => fit.toggle("r", false),
      hover: hoverVar,
      hints: boundable.map((v) => ({
        name: v.name,
        of: v.type,
        type: typeLine(v),
        value: valueText(v.expr ? state.varValues[v.name] : (v.value ?? state.varValues[v.name]), v.type),
      })),
    }),
    [boundable, state.varValues, hoverVar],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  /** The Console's block: picked on the canvas, on its level, in view. */
  const pick = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    if (!n) return;
    setNodes((ns) =>
      ns.map((x) => (x.id === id ? { ...x, selected: true } : x.selected ? { ...x, selected: false } : x)),
    );
    setLevel(
      n.parentId &&
        nodes.some(
          (g) =>
            g.id === n.parentId && g.type === "frame" && (g as FlowNode & { type: "frame" }).data.kind !== "visual",
        )
        ? n.parentId
        : null,
    );
    window.setTimeout(() => void fitView({ nodes: [{ id }], duration: 300, maxZoom: 1.2, padding: 0.6 }), 520); // once the page has slid in
  };
  const drawer = (p: Pane, on: boolean) => (on ? fit.panel(p) : {}); // a pane that is a side panel in this mode
  const inert = (p: Page) => mode === "navigator" && p !== shownPage;
  const blockCount = nodes.filter((n) => isBlock(n) && !isPortType(n.data.def.type)).length;
  const objects = state.station?.objects.length ?? Object.keys(state.entities).length;
  const gridOn = floor ?? (state.view.mode !== "3d" || state.view.grid !== false);

  return (
    <DocsScope docs={docsAt()}>
      <div
        className={`win frame${still ? " still" : ""}${station ? "" : " nost"}${(["st", "fl", "bd"] as Pane[]).map((p) => (shut(p) ? ` hide-${p}` : "")).join("")}`}
        data-mode={mode}
      >
        <Morph
          app="simplicial"
          label="Simplicial"
          ready={booted}
          failed={!!startFailed && !installing}
          say="Starting the station"
          before={settled}
        />
        {/* its server or its station another's now (their session stopped, another took the port): it says so (#395) */}
        <HelpScope id={HELP["server-gone"]}>
          <ServerGone app="Simplicial" url={URL_ ? [PAGE_SERVER, URL_] : PAGE_SERVER} />
        </HelpScope>
        <header ref={bar} className="bar">
          <span className="lk">
            <AppMark app="simplicial" size={26} idle paused={!booted} label="Simplicial" />
            <span className="wm">Simplicial</span>
          </span>
          {booted && (
            <>
              <MenuBar commands={commands} menus={MENUS} groupTitles={{ theme: "Theme" }} />
              {ws && (
                <WorkspaceWell
                  workspace={ws}
                  home={userHome}
                  recent={recentItems}
                  hubs={hubs}
                  opening={opener.opening}
                  onOpenFolder={() => void openFolder()}
                  onConnect={hubs.length ? () => void askConnect() : undefined}
                  onClose={closeWorkspace}
                  onSwitchHub={(id) => connect(id)}
                  onNewHub={newHub}
                  onFiles={showFiles}
                  filesOpen={fly}
                  barFold={1}
                  onOpenInMalachite={
                    ws.hub
                      ? () =>
                          void openPage(
                            { app: "malachite", label: appLabels.malachite ?? "Malachite" },
                            () => openInMalachite(ws.hub!),
                            { mode: shared.open, before: settled, path: "" },
                          ).catch((e) => failed("simplicial.msg.malachite-not-opened", e))
                      : undefined
                  }
                  onUseFolder={() => void openFolder()}
                />
              )}
              <span className="bend">
                <span className="modes" title="View mode (Alt M steps through them)" data-bar-fold="2">
                  <Segmented
                    label="View mode"
                    value={mode}
                    onChange={setMode}
                    options={MODE_KEYS.map(([value, name, hint]) => ({ value, label: modeLabel(value, name), hint }))}
                  />
                </span>
                <button
                  ref={conKey}
                  type="button"
                  className="key round bar-key"
                  aria-label="Console (Ctrl `)"
                  title="Console (Ctrl `)"
                  aria-pressed={consoleOpen}
                  onClick={() => setConsoleOpen((o) => !o)}
                >
                  <Icon name="a-console" />
                  {errors > 0 && <b className="badge bad">{errors}</b>}
                </button>
                <Notifications {...notes} />
                <PanelsKey
                  layout={sketch(mode, station)}
                  onToggle={fit.toggle}
                  panels={PANES[mode]
                    .filter((p) => station || p !== "st")
                    .map((p) => ({ id: p, label: PANE_NAME[p][0], keys: PANE_NAME[p][1], shown: fit.shown(p) }))}
                />
                <span className="lsep" />
                <WindowKeys />
              </span>
            </>
          )}
          {!booted && (
            <span className="bend">
              <WindowKeys />
            </span>
          )}
        </header>

        {!booted ? (
          <>
            <Splash
              app="simplicial"
              ready={!!state.engine}
              onReady={() => setBooted(true)}
              onLog={showLog}
              failed={!!startFailed && !installing}
              onRetry={
                OPENING.start && !needs
                  ? () => void switchTo(OPENING.start!, OPENING.open ?? null, { use: OPENING.use })
                  : undefined
              }
              say={
                installing
                  ? `Installing the ${words(installing)} toolkit${installing.length > 1 ? "s" : ""}`
                  : startFailed
                    ? `${startFailed.name} didn't start`
                    : retrying
                      ? "Waiting for the station"
                      : "Connecting to the station"
              }
              detail={
                installing
                  ? `Built once, then the station starts${installStatus?.stage ? ` · ${installStatus.stage}` : ""}`
                  : startFailed
                    ? (startFailed.error ?? "see the log")
                    : retrying
                      ? `${URL_} · retrying`
                      : URL_
              }
            />
            {needs && !installing && (
              <div className="splash-more">
                <Key
                  kind="primary"
                  onClick={() => {
                    setAsked(needs); // the install answers at once and goes on in the background: its status says how it goes
                    void installMissing(PORT!)
                      .then(
                        () => setStartFailed(null),
                        (e) => failed("simplicial.msg.toolkits-not-installed", e, { toolkits: words(needs) }),
                      )
                      .finally(() => setAsked(null));
                  }}
                >
                  Install {words(needs)}
                </Key>
              </div>
            )}
            {startFailed && !needs && OPENING.open && (
              <div className="splash-more">
                <Key
                  kind="quiet"
                  onClick={() =>
                    reloadAt(
                      `${location.pathname}?${toSearch({ open: OPENING.open, nostation: true }, location.search)}${location.hash}`,
                    )
                  }
                >
                  Open without a station
                </Key>
              </div>
            )}
          </>
        ) : (
          <>
            <PageRail
              help={HELP.pages}
              label="Pages"
              page={shownPage}
              onPage={(p) => go(p as Page)}
              aside={mode !== "navigator"}
              pages={[
                {
                  id: "station",
                  label: "Station",
                  icon: "a-station",
                  keys: "Alt 1",
                  why: station ? undefined : NO_STATION,
                },
                { id: "flow", label: "Flow", icon: "a-flow", keys: "Alt 2" },
                { id: "board", label: "Board", icon: "a-board", keys: "Alt 3", count: running ? "live" : undefined },
              ]}
            />
            <div className="main">
              <div className="pages bay">
                {ws && (
                  <HubFiles
                    open={fly}
                    onClose={() => setFly(false)}
                    name={ws.name}
                    load={() => listHub(rootOf(ws)!)}
                    active={file?.path}
                    onOpen={openHubFile}
                    menu={filesMenu}
                    onSelect={(c) => setChosenFiles(c.filter((e) => e.kind === "file").map((e) => e.path))}
                  />
                )}
                {opened && (
                  <div style={{ display: "contents" }} data-help={HELP["example-banner"]}>
                    <ExampleBanner
                      name={opened.name}
                      pkg={examplePackage(
                        examples.find((x) => x.id === opened.id && x.source !== "index") ?? {
                          package: null,
                          version: null,
                        },
                      )}
                      folder={opened.to && tilde(opened.to, userHome)}
                      onCopy={() => void copyExampleTo()}
                    />
                  </div>
                )}
                {fileNeeds.notices.map((n) => (
                  <div key={n.key} style={{ display: "contents" }} data-help={HELP.needs}>
                    <NeedsNotice
                      title={needsTitle(n.key, n.rows)}
                      text={n.rows.some((r) => r.refused) ? refusedText(n.rows) : needsText(n.rows)}
                      needs={n.rows}
                      onInstall={(r) => void fileNeeds.install(n.key, [r])}
                      onInstallAll={(rs) => void fileNeeds.install(n.key, rs)}
                      onFind={() => void openPackages().catch((e) => failed("simplicial.msg.launcher-not-opened", e))}
                      onDetails={needDetails}
                      onHide={() => fileNeeds.hide(n.key)}
                    />
                  </div>
                ))}
                {showStart && (
                  <div className="panel start-card" data-help={HELP.start}>
                    <Start
                      app="Simplicial"
                      noun="flow"
                      nouns="flows and stations"
                      hubs={hubs.length > 0}
                      recent={recent}
                      home={userHome}
                      opening={opener.opening}
                      onOpenFolder={() => void openFolder()}
                      onOpenFile={() => void openFile()}
                      onNew={newProject}
                      onConnect={() => void askConnect()}
                      onRecent={openRecent}
                    />
                  </div>
                )}
                <div className="pcol" hidden={showStart} style={{ "--i": pages.indexOf(shownPage) } as CSSProperties}>
                  {station && (
                    <div className="pg pg-station" inert={inert("station")}>
                      <Panel
                        help={HELP.station}
                        name="Station"
                        side="left"
                        width={380}
                        icon="a-station"
                        focus={shownPage === "station"}
                        count={objects}
                        {...drawer("st", mode === "lookout")}
                        head={
                          <small className="sum">{`${state.engine} · ${objects} ${objects === 1 ? "object" : "objects"}`}</small>
                        }
                        tools={
                          <>
                            {sview === "3d" && (
                              <Key
                                size="sm"
                                kind="quiet"
                                aria-pressed={gridOn}
                                title="The floor grid"
                                onClick={() => setFloor(!gridOn)}
                              >
                                Grid
                              </Key>
                            )}
                            <Segmented
                              size="sm"
                              label="Station view"
                              value={sview}
                              onChange={setSview}
                              options={[
                                { value: "3d", label: "3D" },
                                { value: "graph", label: "Graph" },
                              ]}
                            />
                          </>
                        }
                      >
                        <Vars.Provider value={vars}>
                          <StationPage
                            station={state.station}
                            defs={state.objects}
                            scene={sceneOf(state)}
                            view={state.view}
                            grid={gridOn}
                            mode={sview}
                            locked={running || example}
                            onChange={(station) => send({ type: "station.set", station })}
                            onBlock={(id) => {
                              go("flow");
                              pick(id);
                            }}
                            starter={state.starter.station}
                            changed={changes.overrides.objects}
                            name={state.engine}
                          />
                        </Vars.Provider>
                      </Panel>
                    </div>
                  )}
                  <div className="pg pg-flow" inert={inert("flow")}>
                    <Panel
                      help={HELP.flow}
                      name="Flow"
                      side="right"
                      width={480}
                      icon="a-flow"
                      focus={shownPage === "flow"}
                      count={blockCount}
                      {...drawer("fl", mode === "lookout")}
                      head={
                        <small
                          className="sum"
                          title={file ? [ws?.name, file.path].filter(Boolean).join(" · ") : "Not saved yet"}
                        >
                          <b className="fname">
                            {file ? fileName : "untitled.psf"}
                            {project.dirty && <i className="dirty" aria-label="changes not saved" />}
                          </b>
                          {` · ${blockCount} ${blockCount === 1 ? "block" : "blocks"} · ${edges.length} ${edges.length === 1 ? "wire" : "wires"}`}
                        </small>
                      }
                      tools={
                        <>
                          <span title={lock || "Arrange the blocks along their wires"}>
                            <Key
                              size="sm"
                              kind="quiet"
                              disabled={!!lock || !canArrangeFlow(nodes, level)}
                              onClick={() => flow.current?.arrange()}
                            >
                              Arrange
                            </Key>
                          </span>
                          <span
                            title={
                              lock || "Browse the block library (quick add at the cursor: / or double-click the canvas)"
                            }
                          >
                            <Key size="sm" kind="quiet" icon="add" disabled={!!lock} onClick={() => setLibrary(true)}>
                              Add block
                            </Key>
                          </span>
                        </>
                      }
                    >
                      <div
                        ref={flowBody}
                        className="page-body"
                        onPointerMove={(e) => (mouse.current = { x: e.clientX, y: e.clientY })}
                        onPointerLeave={() => (mouse.current = null)}
                      >
                        <RunStates.Provider value={runStates}>
                          <OnBlocks.Provider value={onBlocks}>
                            <Vars.Provider value={vars}>
                              <FlowEditor
                                blocks={state.blocks}
                                connectors={state.connectors}
                                nodes={nodes}
                                edges={edges}
                                setNodes={setNodes}
                                setEdges={setEdges}
                                onNodesChange={onNodesChange}
                                onEdgesChange={onEdgesChange}
                                active={booted && flowInView}
                                minimap={minimap && mode === "navigator" && shownPage === "flow"}
                                level={level}
                                setLevel={setLevel}
                                lock={lock || linkedLock}
                                controls={flow}
                                onQuickAdd={quickAdd}
                                onMask={setMaskOf}
                                fit={FIT}
                                onLocate={(id) => {
                                  locating.current = id;
                                  if (file && rootOf(file)) setFilePick("pss");
                                }}
                              />
                            </Vars.Provider>
                          </OnBlocks.Provider>
                        </RunStates.Provider>
                        {sampleOverlay && <SampleTimes times={state.sampleTimes} />}
                      </div>
                    </Panel>
                  </div>
                  <div className="pg pg-board" inert={inert("board")} data-main={mode === "lookout" || undefined}>
                    <Panel
                      help={HELP.board}
                      name="Board"
                      side="bottom"
                      focus={shownPage === "board"}
                      {...drawer("bd", mode === "commander")}
                      head={
                        <>
                          {tabs.length > 1 && !(mode === "commander" && hid("bd")) && (
                            <Tabs
                              label="Board tabs"
                              value={tab || tabs[0]}
                              onChange={setTab}
                              tabs={tabs.map((t) => ({ value: t, label: t }))}
                            />
                          )}
                          {mode === "commander" && hid("bd") && readouts.length > 0 && (
                            <span className="bread">
                              {readouts.map(([k, v, u]) => (
                                <span key={k}>
                                  {k} <b>{fmt(v)}</b>
                                  {u && <small>{u}</small>}
                                </span>
                              ))}
                            </span>
                          )}
                        </>
                      }
                      tools={
                        <Key
                          size="sm"
                          kind="quiet"
                          aria-pressed={arranging}
                          title={
                            arranging ? "Done arranging" : "Move and size the instruments, add decorations and tabs"
                          }
                          onClick={arrangeBoard}
                        >
                          {arranging ? "Done" : "Arrange"}
                        </Key>
                      }
                    >
                      <Board
                        state={state}
                        send={send}
                        monitors={monitors}
                        layout={layout}
                        custom={!!saved}
                        onSave={saveBoard}
                        arrange={arranging}
                        tab={tab}
                        onTab={setTab}
                        onBlock={(id) => {
                          go("flow");
                          pick(id);
                        }}
                        taps={taps}
                        onTap={tap}
                        onToolkits={
                          WITHOUT
                            ? undefined
                            : (name) => {
                                setFaceAsked(name);
                                setToolkits(true);
                              }
                        }
                      />
                    </Panel>
                  </div>
                </div>
                {!showStart && notch}
              </div>
              <Variables
                {...fit.panel("r")}
                list={state.variables}
                values={state.varValues}
                error={state.varError}
                locked={running || WITHOUT || example}
                readOnly={example ? READ_ONLY : undefined}
                onHover={setHoverVar}
                onChange={(variables) => send({ type: "variables.set", variables })}
                starter={state.starter.variables}
                changed={changedVars}
                station={state.engine}
                live={live}
                liveFrom={state.remoteSource || state.pageSource}
                onRename={(from, to) =>
                  setNodes((ns) =>
                    ns.map((n) =>
                      isBlock(n) && Object.values(n.data.params).some((p) => JSON.stringify(p).includes(from))
                        ? {
                            ...n,
                            data: {
                              ...n.data,
                              params: Object.fromEntries(
                                Object.entries(n.data.params).map(([k, p]) => [k, renameRef(p, from, to)]),
                              ),
                            },
                          }
                        : n,
                    ),
                  )
                }
              />
            </div>
          </>
        )}

        {(picker || (!booted && retrying && !startFailed && !OPENING.start && !pending)) && (
          <StationPicker
            current={URL_}
            wait={!booted}
            onClose={() => setPicker(false)}
            onOpenPst={() => void openFile(["pst"])}
            recentPst={recent.filter((e) => e.kind === "file" && e.path.endsWith(".pst")).map((e) => e.path)}
            onRecent={openPath}
          />
        )}
        {about && (
          <HelpScope id={HELP.about}>
            <About
              app="simplicial"
              role="Visual flow, station and block-diagram simulation"
              version={__VERSION__}
              info={[
                state.engine
                  ? `engine ${state.version ?? "?"} · protocol paperboat/0 · station ${state.engine}`
                  : "no station",
                __COMMIT__ && `commit ${__COMMIT__}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              repo="paperboatlab/simplicial"
              credits={CREDITS}
              onClose={() => setAbout(false)}
            />
          </HelpScope>
        )}
        {runDialog && (
          <RunSettingsDialog
            defaults={state.runDefaults}
            value={runSettings}
            onChange={setRun}
            onClose={() => setRunDialog(false)}
            name={state.engine || undefined}
            integrated={state.run?.integrated}
          />
        )}
        {settings && (
          <HelpScope id={HELP.settings}>
            <SettingsWindow
              key={settings}
              page={settings}
              onClose={() => setSettings(null)}
              settings={shared}
              set={set}
              station={state.engine || undefined}
              address={URL_}
              runDefaults={state.runDefaults}
              workspace={ws}
              home={userHome}
              onMalachite={
                ws?.hub
                  ? () => void openInMalachite(ws.hub!).catch((e) => failed("simplicial.msg.malachite-not-opened", e))
                  : undefined
              }
              commands={commands}
            />
          </HelpScope>
        )}
        {consoleOpen && (
          <HelpScope id={HELP.console}>
            <ConsoleWindow
              logs={state.logs}
              errors={errors}
              onClose={() => setConsoleOpen(false)}
              triggerRef={conKey}
              onBlock={
                booted
                  ? (id) => {
                      setConsoleOpen(false);
                      go("flow");
                      pick(id);
                    }
                  : undefined
              }
            />
          </HelpScope>
        )}
        {toolkits && (
          <HelpScope id={HELP.toolkits}>
            <Toolkits
              toolkits={state.toolkits}
              connected={state.connection === "open"}
              version={state.version}
              station={state.engine || undefined}
              asked={faceAsked}
              send={send}
              onClose={() => {
                setToolkits(false);
                setFaceAsked(undefined);
              }}
            />
          </HelpScope>
        )}
        {maskOf && (
          <MaskDialog
            id={maskOf}
            nodes={nodes}
            known={boundable}
            setNodes={setNodes}
            lock={lock}
            onClose={() => setMaskOf(null)}
            onSave={(path) =>
              savePss(maskOf, path).catch((e) => {
                failed("simplicial.msg.not-saved", e, { name: path });
                return null;
              })
            }
          />
        )}
        {library && !lock && (
          <BlockLibrary
            blocks={blocks}
            toolkits={state.toolkits}
            subsystems={shelf}
            onClose={() => setLibrary(false)}
            onToolkits={() => {
              setLibrary(false);
              setToolkits(true);
            }}
            used={nodes
              .filter(isBlock)
              .reduce<Record<string, number>>(
                (m, n) => ({ ...m, [n.data.def.type]: (m[n.data.def.type] ?? 0) + 1 }),
                {},
              )}
            onAdd={(b) => {
              // in the middle of the Flow in view, as quick add does at the cursor
              const r = flowBody.current?.getBoundingClientRect();
              if (r) flow.current?.place(b, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
              setLibrary(false);
            }}
            onPlace={(c) => {
              // a package's subsystem: a copy, as a file from outside the hub (the package keeps the original)
              setLibrary(false);
              placeCopy(
                c.pss,
                c.id,
                `From the package ${c.package}: a copy, so it stays as it is when the package changes`,
              );
            }}
          />
        )}
        {switcher && (
          <HelpScope id={HELP["app-switcher"]}>
            <AppSwitcher
              items={switcher}
              example={example}
              labels={appLabels}
              onClose={() => setSwitcher(null)}
              onFile={(p) => {
                setSwitcher(null);
                openHubFile(p);
              }}
              onApp={(it) => {
                setSwitcher(null);
                void openPage(
                  { app: it.app, label: appLabels[it.app] ?? it.app, file: it.file },
                  async () => ({ url: it.url }),
                  { mode: shared.open, before: settled, path: "" },
                ).catch((e) => failed("simplicial.msg.switch-failed", e, { app: appLabels[it.app] ?? it.app }));
              }}
            />
          </HelpScope>
        )}
        {search && (
          <HelpScope id={HELP.search}>
            <Search
              items={searchItems}
              footer={search.at ? undefined : exampleFooter}
              at={search.at}
              action={search.at ? "add here" : "run"}
              onClose={() => setSearch(null)}
              scopes={search.at ? [] : ["All", "Commands", "Blocks", "Variables", "Stations"]}
              placeholder={search.at ? "Add a block here" : "Search commands, blocks, variables and stations"}
            />
          </HelpScope>
        )}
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
        {filePick === "find" && finding.current?.at.hub && (
          <HelpScope id={HELP["find-station"]}>
            <OpenFile
              what="its station"
              types={["pst"]}
              hub={hubOf(finding.current.at.hub)}
              list={() => listHub({ hub: finding.current!.at.hub! })}
              onOpen={(p) => foundIt({ hub: finding.current!.at.hub! }, p)}
              onClose={() => setFilePick(null)}
            />
          </HelpScope>
        )}
        {filePick === "open" && wsHub && (
          <HelpScope id={HELP["open-from-hub"]}>
            <OpenFile
              what={openTypes.includes("psf") ? "a flow or a station" : "a station"}
              types={openTypes}
              hub={wsHub}
              list={() => listHub({ hub: wsHub.id })}
              describe={describe}
              byParent={{ label: "By station", orphans: "No station" }}
              onOpen={(p) => void openIn({ hub: wsHub.id }, p)}
              onClose={() => setFilePick(null)}
            />
          </HelpScope>
        )}
        {filePick === "save" && wsHub && (
          <HelpScope id={HELP["save-to-hub"]}>
            <SaveFile
              what="the flow"
              types={["psf"]}
              hub={wsHub}
              list={() => listHub({ hub: wsHub.id })}
              name={file ? stem(file.path) : state.engine}
              onSave={(p) => void saveIn({ hub: wsHub.id }, p)}
              onClose={() => setFilePick(null)}
            />
          </HelpScope>
        )}
        {ask === "open" && (
          <HelpScope id={HELP.open}>
            <AskOpen
              what={openTypes.includes("psf") ? "a flow or a station" : "a station"}
              types={openTypes}
              hubs={hubs.length}
              onLocal={() => {
                setAsk(null);
                void openLocal();
              }}
              onConnect={() => setAsk("connect-open")}
              onClose={() => setAsk(null)}
            />
          </HelpScope>
        )}
        {(ask === "connect" || ask === "connect-open") && (
          <HelpScope id={HELP["connect-hub"]}>
            <ConnectHub
              app="Simplicial"
              hubs={hubs}
              opening={opener.opening}
              onNew={newHub}
              onClose={() => setAsk(null)}
              onConnect={(id) => {
                setAsk(null);
                connect(id, ask === "connect-open");
              }}
            />
          </HelpScope>
        )}
        {ask === "folder" && (
          <HelpScope id={HELP["open-folder"]}>
            <TypedPath
              title="Open folder"
              initial={ws?.kind === "folder" ? ws.root : ""}
              onClose={() => setAsk(null)}
              onOpen={(p) => {
                setAsk(null);
                workInFolder(p);
              }}
            />
          </HelpScope>
        )}
        {making && ws && rootOf(ws) && (
          <HelpScope id={HELP["make-package"]}>
            <MakePackage
              paths={making}
              root={rootOf(ws)!}
              rootPath={ws.root}
              hub={ws.kind === "hub" ? ws.name : undefined}
              apps={appLabels}
              show={notes.show}
              pickFolder={pickFolder}
              onClose={() => setMaking(null)}
            />
          </HelpScope>
        )}
        {askFolder && (
          <HelpScope id={HELP["choose-folder"]}>
            <TypedPath
              title={askFolder.title}
              onClose={() => {
                askFolder.done(null);
                setAskFolder(null);
              }}
              onOpen={(p) => {
                askFolder.done(p);
                setAskFolder(null);
              }}
            />
          </HelpScope>
        )}
        {offer && (
          <HelpScope id={HELP["example-offer"]}>
            <ExampleOffer
              name={offer.name}
              pkg={offer.pkg}
              version={offer.version}
              index={offer.index}
              adds={offer.adds}
              onInstall={() => installAndOpen(offer)}
              onClose={() => setOffer(null)}
            />
          </HelpScope>
        )}
        {ask === "copy-to" && (
          <HelpScope id={HELP["copy-example"]}>
            <TypedPath
              title="Copy the example to"
              onClose={() => setAsk(null)}
              onOpen={(p) => {
                setAsk(null);
                copyTo(p);
              }}
            />
          </HelpScope>
        )}
        {ask === "file" && (
          <HelpScope id={HELP["open-file"]}>
            <TypedPath
              title="Open a local file"
              what="file"
              initial={ws?.kind === "folder" ? `${ws.root}/` : ""}
              onClose={() => setAsk(null)}
              onOpen={(p) => {
                setAsk(null);
                openPath(p);
              }}
            />
          </HelpScope>
        )}
        {unsaved && (
          <HelpScope id={HELP.unsaved}>
            <Unsaved
              name={file ? fileName : "untitled.psf"}
              closing={unsaved.closing}
              onClose={() => setUnsaved(null)}
              onSave={() => {
                const u = unsaved,
                  root = rootOf(file);
                setUnsaved(null);
                if (!root || !file) return void saveFileAs(); // a new flow: Save as… asks where; closing waits for another go
                writeIn(root, file.path).then(
                  () => {
                    dirty.current = false;
                    u.then();
                  },
                  (e) => failed("simplicial.msg.not-saved", e, { name: fileName }),
                );
              }}
              onDiscard={() => {
                const u = unsaved;
                setUnsaved(null);
                project.opened();
                dirty.current = false;
                u.then();
              }}
            />
          </HelpScope>
        )}
        {project.notice &&
          (() => {
            const n = project.notice,
              choose = (run?: () => void) => {
                project.close();
                run?.();
              };
            return (
              <Dialog
                help={HELP["flow-station"]}
                title={n.title}
                wait
                wide={!!n.looked}
                onClose={() => choose(n.actions.at(-1)?.run)}
                actions={n.actions.map((a) => (
                  <Key key={a.label} kind={a.primary ? "primary" : undefined} onClick={() => choose(a.run)}>
                    {a.label}
                  </Key>
                ))}
              >
                {n.text.map((t) => (
                  <p key={t}>{t}</p>
                ))}
                {n.looked && (
                  <ul className="looked">
                    {n.looked.map(([w, what]) => (
                      <li key={w}>
                        <Icon name="error" />
                        <code>{w}</code>
                        <span>{what}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Dialog>
            );
          })()}
        {review && (
          <Review
            misfits={kept}
            station={home ? named(home) : state.engine}
            file={file ? stem(file.path) : "this flow"}
            onApply={(keep) => {
              setKept(keep);
              setReview(false);
            }}
            onClose={() => setReview(false)}
          />
        )}
        {shot.element}
        <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
      </div>
    </DocsScope>
  );
}

/** The station's variables, read-only in v0.1: by group, the value in a well (a formula's, with ƒ and its expression), the unit. */

/** E4's review: each change that doesn't fit the station, kept (in the file, unused) or removed. */
function Review({
  misfits,
  station,
  file,
  onApply,
  onClose,
}: {
  misfits: Misfit[];
  station: string;
  file: string;
  onApply: (keep: Misfit[]) => void;
  onClose: () => void;
}) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const n = misfits.length;
  return (
    <Dialog
      help={HELP.review}
      title={`${n} ${n === 1 ? "change doesn't" : "changes don't"} fit ${station}`}
      onClose={onClose}
      actions={
        <>
          <span className="grow" />
          <Key kind="primary" onClick={() => onApply(misfits.filter((m) => !gone.has(m.key)))}>
            Apply
          </Key>
          <Key onClick={onClose}>Cancel</Key>
        </>
      }
    >
      <p>
        These changes in {file} have no place in {station}: a kept one stays in the file, unused, until a version has it
        again.
      </p>
      <div>
        {misfits.map((m) => (
          <div key={m.key} className="fit">
            <code>{m.key}</code>
            <small>{m.why}</small>
            <Segmented
              size="sm"
              label={`${m.key}: keep or remove`}
              value={gone.has(m.key) ? "remove" : "keep"}
              onChange={(v) =>
                setGone((g) => {
                  const x = new Set(g);
                  if (v === "remove") x.add(m.key);
                  else x.delete(m.key);
                  return x;
                })
              }
              options={[
                { value: "keep", label: "Keep" },
                { value: "remove", label: "Remove" },
              ]}
            />
          </div>
        ))}
      </div>
    </Dialog>
  );
}
