# Architecture

The plan: `plans/2026-11-25_01-15_simplicial_v0_1.md` in the workspace; the platform it sits on:
`plans/2026-11-24_15-00_container_first_platform.md` (pb#438). This page is the map.

## 1. Overview

Simplicial is one C++20 process, the engine, and a page. A station (a `descriptor.toml` and its
domain code) runs on the engine, which speaks `paperboat/0` (JSON over WebSocket, plain HTTP on the
same port) to the page. The page holds no domain knowledge: blocks, station objects, starter graphs
and the scene arrive over the protocol (`hello`, `catalog`, `scene`, `graph.load`, `station.load`,
`variables.load`). On `graph.run` the engine resolves variables, builds the station objects, compiles
the graph and runs it on a worker thread, streaming `signal` samples and `scene.patch` updates back,
and every run leaves a record.

The engine and the protocol come from paperboat-legacy (`dev` at 2a6b48c) minus its in-process
language hosts (`engine/host`, libjulia, and the nanobind Python module). Julia and Python stations
run out of process (#7, RFC pb#438 §5.6): the engine is still the station, and only the domain file
runs in a runtime `paperboatd` leases (a container), answering over `paperboat-runtime/0`.

```
page ── paperboat/0 ── simplicial-engine host <station> ── paperboat-control/0 ── paperboatd
                       (descriptor, graph, run, solvers)                          │ starts
                              └── paperboat-runtime/0 (station mode, <ipc>/runtime.sock) ── julia | python runtime
```

## 2. Codemap

- The engine is split in two (#255): the **run core** (`paperboat::run`, `paperboat::toolkit`, `paperboat::solvers`),
  which computes every number of a run and builds natively and for `wasm32-wasip1` (`scripts/build_wasm.sh`, the
  `wasm` preset, `PAPERBOAT_CORE_ONLY`), and the **host** (`paperboat::toolkit_host`, `paperboat::core`), native only.
  `paperboat::core` links the run core, so a station links it as before. The ctest `run_core_reaches_no_host`
  (`tests/core_boundary_test.cmake`) fails when a run core file includes a host header.
- A station's **module**, `station.wasm` (#256): its own C++ (main.cpp and domain/, unchanged) with the run core,
  the built-in toolkits and the module's entry (`core/src/station_module.cpp`: the station's `main()` run once at
  `pb_open`, its `paperboat::main` handing the `Station` to the station ABI), a WASI reactor exporting
  `paperboat/system.h`. `paperboat_add_station_module` (`engine/cmake/StationModule.cmake`) makes one;
  `engine/cmake/station_module/` builds one from a station's folder (`scripts/build_station_module.sh`), the same bytes wherever it is built (paths mapped
  with `-ffile-prefix-map`), with
  `station.wasm.json` beside it (its ABI, what built it, its sources' hash). A `.pst` carries it:
  `scripts/package_station.py` packs it, refusing one built from older sources, and names it in `PACKAGE.json`'s
  `module` (sha256, abi, build_image, build_digest, sources; `format` stays 0; a module from another build image is stale, QA B2), and `unpack --verify` checks it. For a C++ station
  pack builds a missing or stale module first, with `paperboat module build` in Paperboat's build image
  (`build_module()`), and refuses without podman or docker (paperboat#300).
  The WebAssembly build also installs as an SDK (`scripts/build_wasm_sdk.sh`: the run core's static libraries,
  headers, `paperboat::station_entry`, `paperboat::wasm_options` and `paperboat_add_station_module`), which
  `station_module` builds against with `PAPERBOAT_SDK`: what paperboat's build image carries (paperboat#300).
- `engine/toolkit/`: `paperboat::toolkit`, the SDK (`Block`, `Step`, `StationObject`, `Model`: f as
  `derivatives`, g as `outputs` with or without feedthrough, #256; a hybrid one's discrete state `d()` outside x, articula#183; value types), the descriptor loader, variables and expressions, and the built-in toolkits (run core);
  `paperboat::solvers`, the solvers (RK*, SUNDIALS cvode and
  ida behind `PAPERBOAT_WITH_SUNDIALS`; run core); `paperboat::toolkit_host`, the plugin loader, the toolkit and app
  installers, the platform layer and updates (`installer`, `platform`, `self`, `update`, `plugin`; host); the toolkit plugin ABI
  (`paperboat/plugin.h`, simplicial#412): `plugin_wire`, its wire format (run core), and `paperboat::toolkit_plugin_module`,
  a WebAssembly plugin's exports over its toolkit's registry, linked into `<name>.plugin.wasm` by
  `paperboat_add_toolkit_plugin`; `wasm_plugin`, the host's loader for those, on Wasmtime's C API when the build has
  `PAPERBOAT_WASMTIME` (host). The
  built-in toolkits in `src/<package>/` (one folder per block, each with its `web/` instrument adapter); their home is
  here (the `simplicial-toolkit-base` repository is retired).
  Optional toolkits install into `engine/toolkit/<name>/` and are picked up at configure time.
- `engine/core/`: `paperboat::run` (run core: `station.cpp`, the graph compiler `graph.cpp`: sort, loops, the run loop
  and executors (the clock's a step at a time in `ClockSteps`, and `SteppedRun` for the station ABI, #256), the cache, `analysis.cpp`, `sample.cpp`: a sample's `signal` message, the host's JSON for the run's
  flat records, `system.cpp`: the station ABI `paperboat/system.h`, a station's systems and its runs a step at a time, the Station page's calls (ABI 2, paperboat#301),
  #256; `page.cpp`: the `Page`, what the Station page asks a station to compute (the handshake's catalog and starters,
  a station's scene, its variables' values, analyses, runs), natively from the station's code; `flow_file.cpp`: a
  flow file's start and `--var`) and `paperboat::core` (host: the record, the `paperboat/0` session and server
  (`session.cpp`, `serve.cpp`, which keep the protocol's state and transport and ask their `Page` for the rest, so
  Paperboat's station host serves a station's module with them, paperboat#301; a host's page has `rebuilds` off, so
  `station.restart` only relaunches it and never builds the station's CMakeLists.txt),
  `ProcessRunner`, whose children get stdin, stdout and stderr only, never the server's sockets; a background
  `run_stream`, the page server's install, leaves the server's signals alone, and its SIGTERM ends the install by its pid
  (`end_background`) before it exits; and the `StationManager`). `main.cpp`: a station's command line; `server_id()`, who the process is (new each start, kept by a restart's exec through `PAPERBOAT_SERVER_ID`), in a station's hello (`server`) and on every HTTP answer (`X-Paperboat-Server`, a request naming another refused with 409), so a window whose session stopped never carries on with whoever took its ports (#395; the page's side is the kit's `heardServer`, `serverFetch`, `ServerGone`); `--run` writes the protocol's JSON
  lines to a copy of stdout and points stdout at stderr while the station runs, so nothing else reaches them (#254).
  `remote.cpp` also has `PackageWatch` (paperboat#258): while a station serves
  (`Server::start`), a thread follows a running paperboatd (`subscribe`; it never starts one) and passes each
  `packages.changed` that touches a kind Simplicial uses (`PAPERBOAT_USES`, else `toolkit`; `toolkit_change`) to every
  session as `toolkits.status` with `changed`; the page's `news.ts` offers Restart station when the station uses the
  toolkit. `bin/simplicial` sets `PAPERBOAT_FROM=simplicial` for the app server when `app open` didn't.
  `remote.cpp`: Julia and Python stations (#7): `RemoteRuntime` holds the
  lease (paperboatd, started on demand) and the runtime's socket, loads the station file (`station.toml` `run`) and
  turns each type it registered into a normal template whose instance is a `RemoteBlock`, `RemoteStep`,
  `RemoteObject` or `RemoteModel` forwarding its calls (`call`, `new`, `drop`; a runtime's `log` to the Console);
  `host_remote_station` builds the registry and catalog and hands them to `core::main`, ending the runtime
  on exit or a signal (`release` with `stop`, not kept warm: edited code loads fresh). `run_station` and `check`'s smoke start `<engine> host <dir>` for these stations.
  ponytail: the control and runtime clients are Articula's, copied: paperboat's `paperboat::runtime` can't be linked
  while this engine's CMake project is also named `paperboat`. `hubs.cpp`: the hubs for the page server (`serve_files`):
  `paperboat hub list --json` (no shell, a timeout), a hub's tree (no dot entries) with its stations (a `.pst`'s
  `station.toml`, read in the zip by `scripts/package_station.py info`; a `.psf`'s header and the `.pst` it resolves
  to), a path kept inside its hub, and finding a flow's station (`find`: its path, the hub, installed, running);
  Paperboat's examples (paperboat#72: `paperboat example list --app simplicial --json`, `[]` without the CLI, and
  `example open <id> [--to <folder>] --json`, which opens one where it is, in a new window, and `example copy <id>
  --to <folder> --open --json` for its banner's Copy (paperboat#75); `/__paperboat/examples`, `/__paperboat/example/open`,
  `/__paperboat/example/copy`). Nothing copies an example on open, so installed stations are only the user's.
  `examples.cpp`: an example is read-only (paperboat#75, #85). The platform says which (paperboat/docs/apps.md): a
  server `example open` started has `PAPERBOAT_EXAMPLE=<id>` (`examples::opened`, its folder the server's, given by
  `serve_files`; a station it starts finds it in the list), and every entry of `example list --json` has `root`
  (`examples::roots`, read at most every 5 s). `examples::inside`: in the opened example or under a root; a paperboat
  before 0.2.0-beta.9 gives no root, and then `$PAPERBOAT_EXAMPLES_DIR`, the CLI's `$PAPERBOAT_HOME/cache/examples`
  and a paperboat-examples checkout by its markers (`golden.py` beside `<group>/<example>/example.toml`) stand in;
  a copy is never one. `RemoteRuntime` acquires an example's station with `"readonly": true`, so paperboatd keeps its
  code from writing into it on every backend (`:ro` in a container, Landlock natively; the runtime's error says to
  copy it; relative writes land in the lease's work folder). `/hub/file` refuses to write there (403), `workspace::remember` skips it and `recent()` leaves it out,
  `place_of` marks its folder `example: {id, name}` (`examples::of`; `id` "" when only an older platform's rules
  know it), `hubs::known` drops an example's hub, and a C++ example builds in
  `examples::scratch` (`$PAPERBOAT_HOME/cache/simplicial/examples/<name>-<hash>/build`; `ensure_built`, `start_station`). The engine finds no examples of its own: `run` takes a path,
  an installed station, `scratchpad` or an installed toolkit's example (`StationManager::toolkit_examples`, `ocv-01`);
  the hub and station routes (`/__paperboat/hub/…`, `/__paperboat/station/find|start|log`) take the workspace as
  `hub=<id>` or `folder=<absolute path>`, answer this computer only, write only `.psf` and start a station only with
  the page's own header. `/__paperboat/package/check|install` (paperboat#259) ask `paperboat package check --needs`
  and `package install`, POST with the page's header only, the install in the background (`202 {id}`, then `GET ?id=`
  for its state and the CLI's latest line, as a station's start goes); `/__paperboat/package/make|pack` and
  `install?from=` are Make a package from these… (`package make` on the workspace's own files, `--dry-run` for the
  dialog, with `installed`, `package list`'s row of that name, for its name-taken warning (the CLI's own since paperboat#375, else asked of `package list`); `package pack`; `package install --from` the made folder; those two take only the folders this server's make
  wrote, kept by canonical path in `made_folders`); `/__paperboat/subsystems` gives the library's Subsystems
  shelf (`subsystems.cpp`: a `subsystem-library` add-on's `.pss` files, kept in `$PAPERBOAT_HOME/subsystems/<package>/`
  by `library install|uninstall|list`). `workspace.cpp`: the one file workflow's server side (plans/2026-11-26_11-05_one_file_workflow.md,
  "The contract every app follows"): `$PAPERBOAT_HOME` (as paperboat's `paths.cpp`), the store every app shares
  (`recent.json`, `settings.json`, written whole to a temp file, then renamed) and the workspace a folder is (the hub
  whose folder holds it, else itself); `serve.cpp` keeps the page server's workspace, switched at runtime
  (`/__paperboat/workspace`), and records each workspace and each flow read or written in Recent.
- `engine/tools/`: the `paperboat` CLI, `paperboat-catalog`, `paperboat-toolkit` and `paperboat new` (C++, Python,
  Julia templates in `templates/`). The CLI's `host <dir>` is a Julia or Python station's process.
- `bin/simplicial`: what `paperboat app open` runs (`simplicial [<folder>] --port N`: the engine's `web start --host
  127.0.0.1 --folder <folder>`, the page server starting in that workspace) and the `cli` of `commands.toml` (the
  other words go to the engine as typed). It calls the engine by path, never the platform's `paperboat` on PATH:
  `bin/simplicial-engine` in a release, `engine/build/tools/simplicial-engine` in a checkout; `PAPERBOAT_ROOT` is the app's
  folder. A `v*` tag's `release.yml` packs `simplicial-<version>.tar.gz`: bin/ (the engine static, libstdc++ static,
  and `paperboat-scratchpad`), web/dist, protocol/, scripts/, commands.toml, addons.toml (the add-on kinds it installs for Paperboat
  packages: `toolkit`, through `toolkit install <name> --path <dir>`; paperboat#254), icon.png (the kit's, for
  the desktop entry) and an empty engine/toolkit/ (the root's markers).
- `engine/scratchpad/`: the scratchpad station (the built-in toolkits, no domain).
- `engine/bench/`: `paperboat_bench`, the engine's benchmark (#258, E1): QA's two Articula-generated stations and their flows, and two built-in-block flows, run through the run core with a record sink, natively and under Wasmtime (`scripts/bench.sh`, the timing table); ctest `bench_identity` checks their records bit for bit against `identity.txt` in the `wasm-tests` build (WebAssembly's bits, the same on every platform). Its README says where each fixture came from.
- `engine/tests/`: the Catch2 suite: `paperboat_core_tests` (the files that need only the run core, also built for WebAssembly and run under Wasmtime: `scripts/test_wasm.sh`, #255) and `paperboat_tests` (the rest, native; both run by `ctest`), its fixtures and the SDK test
  station; `solver-station/` the e2e's (a spring Model on a Scope, `web/e2e/solver.test.ts`); `module-station/` the
  station module's (a linear tank with feedthrough), driven as station.wasm by `module-host/`, a native host on
  Wasmtime's C API (`scripts/test_station_module.sh`, #256); `remote-stations/{python,julia}` the out-of-process ones (`remote_test.cpp`, skipped without paperboatd).
- `protocol/`: `schema/paperboat-0.schema.json` (the source of truth for every message) and
  `record-0.schema.json`; `gen_ts.py` writes `web/src/protocol.ts` from it (`--check` fails when stale);
  `smoke_test.py` and `golden.py`, the conformance checks for any station, standard library only (`check` runs them
  on the host's python3): `conformance.py` is their schema validator and WebSocket client.
- `web/`: the page, React on `@paperboatlab/ui` (the kit, pinned by commit in `package.json`), built
  by esbuild (`web/scripts/build.ts`) into `web/dist/`. It connects to `ws://<its own host>` (the engine
  serves the page and the socket on one port), or `?station=ws://host:port`.
  - `src/engine.ts`: the one WebSocket and the reducer over every `ServerMsg` (`useEngine`), from legacy;
    `traces.ts` (each monitor's history, outside React state) and `replay.ts` (a run's scene over time).
  - `src/menus.ts`: the one command registry; the menu bar, Ctrl K and the shortcuts all read it.
  - `src/App.tsx`: the frame. The splash until a station says hello (a window opened on a station alone, `?station=`
    without `open`, as Articula's Start in Simplicial opens one, starts on the station's starter, not on Start); the bar; the page rail (Navigator
    only); the Station, Flow and Board pages laid out by the view mode (Navigator, Commander, Lookout;
    hidden panes kept per mode); the Variables card; the run dock; the Console window; the floating
    search and quick add; Settings (`SettingsWindow.tsx`, the kit's `Settings`: General with the theme, Simplicial
    (Station, Runs, Canvas), Hub while in one, Shortcuts; no Editor, there is no editor pane); Run settings…
    (`RunSettingsDialog.tsx` on the kit's `Dialog` and Settings' rows; `runSettings.ts`, pure and tested: the solvers the
    engine announced, the options each reads, and `changed`, what a flow keeps: only what differs from the station's);
    the replay bar (`ReplayBar.tsx`, above the run dock once a clock run has samples: play, scrub, speed, loop over
    `engine.ts`'s `replay`; its timeline is `runSpan`, the monitors' samples and the Station's moves together, so a flow
    with no Scope replays its Station (#289); `ReplayStore` keeps the Station's history within a budget (`MAX_FRAMES`,
    `MAX_BYTES`), merging neighbouring frames evenly as `TraceBuffer` thins, with a keyframe every `KEY_EVERY` frames; the Board hands its instruments `traces.until(playhead)`, so a Scope or Graph draws a replay
    as it draws a live run; a run goes as fast as it can by default, a flow with an interactive block live at 1×);
    Toolkits… (`Toolkits.tsx`: the kit's `PackageWindow` and `PackagePanel` over `toolkits.status`; `toolkit.install`,
    `toolkit.uninstall`, `toolkit.versions` and `station.restart` are the station's); Manage runtimes… (`POST
    /__paperboat/launcher`: `paperboat launcher --page runtimes`, the Launcher on its Runtimes page, paperboat#69; `?page=packages`: `--page toolkits`, the needs notice's Find in Packages…). It holds the Flow's blocks and wires (what `graph.run` sends, `toGraph`), their undo (the
    kit's `useUndo`) and the open level. `app.css` draws only what the kit doesn't.
  - `src/station/`: the Station page. `StationPage.tsx`: the 3D view on the kit's stage (`@paperboatlab/ui/stage`; a click
    picks the object a part belongs to, its properties float over the corner) and the Graph view (objects and joints as the
    kit's cards on React Flow, in their own provider; a wire from a body fills a link slot). `stationEdits.ts` (pure,
    tested) is what an edit does; the page sends `station.set` and keeps the result (`engine.ts`). `sceneOf` gives the
    scene, at the replay playhead when replaying; the Board's view3d instrument draws it too.
  - `src/Variables.tsx`: the Variables card on the kit's `VariableList`: + Variable, an open row edits a variable;
    `variableEdits.ts` (pure, tested) is what an edit does to the list. The page sends the list (`variables.set`) and
    keeps it as the state's (`engine.ts`), since the station doesn't send it back. Under it, Julix's live variables
    (`variables.remote`, kept apart as `remoteVariables`), read-only, never in the flow; `liveRows`/`bindable` say which
    a name the flow has hides, and the binding hints list the rest. The page's server has them too
    (`/__paperboat/variables.remote`, as `pageVariables`, with no station or before Julix finds one): `liveOf` shows
    the station's and then those, and `useEngine` hands the page's server's list to the station (`variables.set` with
    the source), so a station started later runs with them at once.
  - `src/needs.ts`: what a `.pss` needs (#282): its toolkits as `package check` needs (`pssNeeds`), the kit's
    NeedsNotice rows with the file's lost blocks each brings (`needRows`), and a refusal's words; App.tsx checks on
    open and when the toolkits change (`checkNeeds`), installs (`installPackage`) and restarts the station once.
  - `src/hubs.ts`: the workspace and its files, as the page's server gives them: the workspace, switched at runtime
    (`/__paperboat/workspace`: a folder, a hub, a file's folder or hub, nothing), the hubs (`/__paperboat/hubs`, which
    runs `paperboat hub list --json`: no Malachite, no hub), a workspace's tree and its `.psf` files
    (`/__paperboat/hub/files`, `/hub/file`, by `Root`: `hub=` or `folder=`; the kit's hub tree, `HubFiles`, over the bay from
    the well's Files key, its rows chosen with Shift and Ctrl click for Make a package from these…, `MakePackage.tsx`
    over the kit's `MakePackage` (the flow every app shares), Simplicial's words and Needs in `make.ts`; `/hub/apps`, `/hub/sessions` and `/hub/open` for a file of another app and Switch app…), the shared Recent and theme, and the examples
    (`listExamples`, once at load: Ctrl K's **Open example: <name>**, the kit's `exampleCommands`, in no menu; `--to`
    the window's folder). An example's window (`exampleFromUrl`, read at load beside `OPENING`; `toSearch` keeps its
    params), or one whose server names its example (`example.id`: a window opened without `?example=`), has the kit's
    `ExampleBanner` across the top of the bay. With no station in its address (`BARE`: `example open`'s), the example, a
    station folder, starts and the window switches to it (`switchTo`, as a window on a `.psf` does; #99). Copy is
    `copyExample` (`--to` the folder it was opened from, else one picked as Open folder… picks it), the copy opening in a new window. Such a window, or one whose folder the server
    marks `example`, is read-only (`READ_ONLY`): the Flow locked as in a run, the Station page
    and Variables (tunable ones too) locked, Save and Save as greyed (`fileItems`), a save refused with Copy offered;
    a run, Run settings and the Board's layout (the browser's) still work. App.tsx
    draws the one file workflow with the kit's `@paperboatlab/ui/workspace` and `/hub`: the Start page in the bay
    while no flow is open, the File menu (`fileMenu`, through `fileItems` in menus.ts), the `WorkspaceWell` after the
    menu bar (no document field in the bar: the Flow's head names the file), `AskOpen`, `ConnectHub`, `TypedPath`,
    `Unsaved`; in a hub, Open and Save as are the kit's `OpenFile` (`byParent`: By station) and `SaveFile`; outside
    one, the Paperboat window's `shell()` dialogs, else a typed path and a download. `WindowKeys` end the bar. An
    opened file is `file.open` in `engine.ts` (its flow, objects and variables; the canvas takes it over edits).
  - `src/project.ts` (pure, tested): the flow file (`StationFlow`, format 1: plans/2026-11-26_12-55_psf_pst_rework.md):
    the diff from the station's starter (`diff`: overridden variables, objects changed, added, removed; the flow's own
    variables) and applying it back (`applyOverrides`: what no longer fits kept apart as `Misfit`s), format 0 read
    (`upgrade`), building one (empty parts left out), checking one (`parseFlow`: what is wrong, and where; the kit's `@paperboatlab/ui/flowfile`, which Malachite reads a flow with too), and what
    the browser keeps (the unsaved work, per station). `src/projectSession.ts` (`useProject`): whether the project is
    saved (its snapshot against what was last opened or saved, once the canvas settles) and the restore offer after a
    reload. New flow is the station's starter (`starter` in `engine.ts`: the first `graph.load`, `station.load` and
    `variables.load`, before any edit). `src/stationLink.ts` (pure, tested): what opening a flow on its station says
    (E2–E4, E8, where E1 looked; E2's note offers Save, E3/E4's warning Review, as the kit's note keys) and the address across a station switch (`?open=<hub>:<path>`, `start`, `use`,
    `nostation`); App.tsx finds the station (`/__paperboat/station/find`), asks (E1, E5), starts it and reopens the
    window on it, and marks what the flow changed (a dot, Reset to the station's) on the Station page and Variables.
  - `src/StationPicker.tsx`, `src/stations.ts`: finding a station (the recent ones, the open one, the station ports);
    `useStations` feeds the picker and Ctrl K's Stations.
  - `src/flow/`: the Flow canvas on React Flow, ported from legacy's `FlowEditor`. Pure, and tested: `flowModel.ts`
    (blocks, wires, missing and linked blocks), `flowGraph.ts` (canvas ⇄ `Graph`), `pss.ts` (subsystem files, #235), `pssLinks.ts` (a flow's links to them), `groups.ts` (subsystems, stories,
    frames and what each level shows), `portBlocks.ts` (In and Out), `flowLayout.ts` (Arrange, on the kit's graph
    layout), `flowWires.ts` (routing, on the kit's router), `blockEdits.ts`, `portDirection.ts`, `wireRules.ts`, `librarySearch.ts`. Hooks:
    `canvasSync.ts` (graph.load, linked blocks), `flowLevels.ts`, `flowGroups.ts`, `flowClipboard.ts`, `wireDrag.ts`,
    `cardDrop.ts`, `litWires.ts`, `usePortDirections.ts`. Drawn with the kit's faces (`@paperboatlab/ui/canvas`:
    `CompactBlock`, `BlockCard`, `ParamRow`, `CanvasTools`): `FlowEditor.tsx` (the canvas, minimap, breadcrumb, drop
    hint), `Block.tsx` (plate, card, In and Out pills), `Groups.tsx`, `WireEdge.tsx`, `SelectionDialog.tsx`,
    `BlockLibrary.tsx` (Add block: the catalog's blocks as cards by toolkit in the kit's `Dialog`, on the kit's
    toolkit list and block cards, `@paperboatlab/ui/toolkits`, as the Launcher's Packages page; its shelves, with the
    User toolkit's place for simplicial#82, are `librarySearch.ts`; a click, Enter or a drop on the canvas adds one;
    `/` stays quick add, the kit's `Search` at the cursor);
    `flowContexts.ts` is what they share. A run locks the edits (`Lock`). The tests load the kit's TypeScript through
    `web/scripts/kit.ts` (node strips no types under `node_modules`).
  - `src/board/`: the Board, ported from legacy's `Board.tsx`. `boardLayout.ts` (pure, tested: the grid of equal cells,
    S/M/L/XL or, for an instrument its toolkit marks `resizable`, a custom span up to the grid's columns each way, tabs, decorations, `{block}` values in text, the automatic order), `boardWiring.ts` (the monitor blocks
    on the Flow are the instruments: kind, what feeds them, + tap), `Board.tsx` (the grid, Arrange: drag or arrow
    keys, sizes, a resizable instrument's corner grip, decorations, tabs), `host.ts` (the instrument registry and `InstrumentProps`, imported by the
    toolkits as `@paperboat/host`), `toolkits.ts` (calls each toolkit web part's `register(host)`, the built-in ones and the installed ones). The user's layout
    is kept per station in the browser, else the station's (`catalog.board`). Every instrument's face is the kit's
    (`@paperboatlab/ui/plot`: graph, display, lamp, switch, choice, speaker in its `Instrument` frame; `/scope`: the
    Scope); only view3d draws its own until the Station's 3D view lands.
  - Toolkit web parts: `engine/toolkit/src/<package>/<block>/web/index.tsx` exports `register(host)` and adapts its
    block to a kit face (reads the block's params and the run, hands the face plain values). The build
    gathers every built-in one into the bundle (`toolkit-web` in `scripts/build.ts`), `tsc` checks them with the page,
    and their `*.test.ts` run with `npm test`; the page names no instrument kind. An installed toolkit's part (#400):
    `toolkit install` bundles it into `<toolkits>/<name>/web-dist/` (`bundle_web`, React and `@paperboatlab/ui` kept
    external); a toolkit a station module links from the build image has the one `paperboat module build` put in
    `$PAPERBOAT_HOME/web-parts/<name>@<version>/` (the image bundles it, `scripts/bundle_web_part.sh`; paperboat#452).
    The page server lists and serves them (`/__paperboat/toolkits`, `toolkit::web_parts`: an installed one first; it
    serves only a part's `index.js` and `index.css`, never through a link out of those folders, `web_part_file`), and `toolkits.ts` loads it with the kit's
    `loadWebParts` after the built-in ones (an installed kind replaces a built-in one of its name); `main.tsx` waits for
    it before the first draw. The kit's loader takes only the page server's own files under that path. The page shares
    its React and kit with the parts through an import map in `index.html` and an entry per shared module,
    `dist/shared/<specifier>.js` (the kit's `sharedModules`, `WEB_PART_SHARED`), so the build splits (`dist/chunks/`).
    A toolkit that fails to load is named in the console and its kinds draw as the fallback (`webParts.test.ts`), as
    does a face that throws while it draws, alone (`Face` in `Board.tsx`, an error boundary); on
    the Board a fallback monitor of an optional toolkit names it, with Install when it isn't installed (`missingPart`).
  - `e2e/`: end to end (`npm run e2e`): the scratchpad station and the page server from `engine/build`, the built page in a
    headless Chromium over CDP (`harness.ts`): open a flow from a folder, edit it, save it, reopen it; bind params to a flow
    variable and to Julix's from the variable list, and run with them (`variables.test.ts`); Julix's variables with no
    station, then on a station started later (`julix.test.ts`); Choose a station with no file, a station picked from it
    and Open .pst… on a package, and none for a .psf (`picker.test.ts`). `PAPERBOAT_NO_SCRATCHPAD` keeps the page server from
    starting a scratchpad that outlives the test (#71). Skipped without an engine build, a page build or a browser.
  - Help ids, messages and the docs export (paperboat-ui `docs/export.md`): `docs.ts` names every panel, page and
    dialog (`INTERFACE`, `HELP.<name>`, in window order): the kit's `Panel`, `Notch` and `Dialog` take it as `data-help`
    (a kit dialog and the Console through `HelpScope`; the notices through a `display: contents` wrapper). F1 is the
    window's (`f1Key`): the docs' page (`https://paperboatlab.org/docs/simplicial/<docs>/help/<id>.html`) of the one
    around the focus (the kit's `helpAtFocus`), else Simplicial's docs (Help › Docs). `<docs>` is `__DOCS__`
    (`scripts/build.ts`, the kit's `docsVersion`): a release's version when the commit is its tag, else `next`. `messages.ts` is the message
    catalogue: every toast the page shows (`toast(id, values)`, `failed(id, e)`, or `news(said)` for a note
    `stationLink.ts` said) and every error the engine sends, each with what it means and what to do. The engine is
    C++: `npm run docs:export` writes the catalogue's `server` messages to `engine/core/include/paperboat/core/
    said.hpp` (the kit's `cppMessages`), whose `say` fills one in (`refuse(404, say("simplicial.msg.no-folder"))`); a refusal carries the id
    in `X-Paperboat-Msg` (`hubs.ts` gives the Error its `help`, so the toast's Learn more opens the engine's
    message), and a session's error line carries it as `msg` (`news.ts` toasts it, with Learn more, when no run is
    running). Simplicial declares the ids and messages; the behaviour (`HELP`, `toast`, `failed`, `f1Key`, `say`) is the
    kit's `appDocs` and `catalogue`. The window is in the kit's `DocsScope`, so the kit's own toasts link to Simplicial's docs too.
    `web/scripts/docs-export.ts` writes the keys (`menus.ts`), the Ctrl K commands, the settings, the messages and the
    help ids to `docs/export/` (committed; CI fails when it or the header is stale), where the docs build reads them.

## 3. Invariants

1. **No domain knowledge in the page.** Everything domain-specific arrives over the protocol.
2. **Equipment vs. procedure.** Equipment and initial conditions belong to `StationObject`s (`props`);
   a flow acts on one only through its linked block.
3. **Loops are not errors.** Non-feedthrough blocks emit their state before the signal pass and take
   their inputs after it; any other cycle is an algebraic loop, which `prepare_graph` groups and tears,
   never rejects.
4. **One engine.** Every framework capability (protocol, descriptors, variables, expressions, sorting,
   vector lifting, pacing) is implemented once in C++. An out-of-process adapter implements only
   `Block`, `Step`, `StationObject`, `Model` and `DomainState` (`remote.cpp`: all but `DomainState` so far).
5. **Dependencies point one way.** `engine/toolkit` never depends on `engine/core` or networking; the run core
   (`paperboat::run`, `paperboat::toolkit`, `paperboat::solvers`) never depends on the host (`paperboat::toolkit_host`,
   `paperboat::core`), a process, a plugin or the OS, so it builds for WebAssembly (#255); only
   `engine/core/src/serve.cpp` touches WebSockets; `Run` and `Executor` emit through the `Emit`
   callback, and the monitors' samples leave as flat records (`core::Sample`, `sample.hpp`) through a `Records` sink;
   `as_signal_messages` writes them as `signal` messages for every native caller (#255); core and toolkit never name
   an example station or an external simulation tool.
   The run core never reads a NaN's sign or payload (the NaN rule, #255): it compares doubles with
   `toolkit::same_number` and prints them with `toolkit::number_text` (`paperboat/toolkit/number.hpp`), and
   `scripts/nan_lint.py` checks it in CI.
6. **Variables are resolved before construction.** `{"var"}`/`{"expr"}` references are resolved before
   any `Block` or `StationObject` exists; `Context::set_variable` is buffered and committed at the end of
   the pass. A live client's variables (`variables.set` with a `source`: Julix, plans/2026-11-27_00-15) are the
   server's, not a session's flow (each connection's list kept apart and merged, since every Julix window
   connects: julix#44; `LiveLists` in `serve.cpp`). The page's server keeps the same merge: it writes a record
   (`station-<port>.json` with `"page": true`, which no station list has; its `ws_url` is `/__paperboat/share`, and a
   WebSocket at any other path is closed, so the page's own never takes it for a station, #88) so Julix finds it as it finds a station, and
   the page hands its list to its station (#80). Every resolve (the station's show, a run, a tuned list, an analysis) takes the
   flow's own first and `toolkit::with_live` adds the live ones under the names left, so they never reach a flow file.
7. **Threads.** The session handles messages on the socket thread and runs each `Run` on a
   `std::jthread` with a `std::stop_token`; keys and live variables are latched between steps; `Handle`
   payloads are immutable shared pointers.
8. **A toolkit is one folder.** `toolkit.toml` plus one folder per block holding its code, icon and
   `web/`; removing the folder leaves everything else building. Nothing in it points out of it: an install copies links
   as links and refuses a toolkit with a link that leaves its folder (`link_out`, paperboat#269), so a toolkit never
   carries, or lets its build read, a file of the user's.
9. **Every run leaves a record**, and a block reports only through its `Context`, never its own file.
10. **Station environments are isolated.** A station never inherits the host's `PYTHONPATH`,
    `JULIA_*` and the like; its environment is built from station-owned paths only. A Julia or Python station's
    code runs in its runtime (paperboatd's isolation, the project's package volume), never in the engine.
11. **The schema is the source of truth.** `protocol/schema/paperboat-0.schema.json` defines every
    message; `web/src/protocol.ts` is generated from it, never edited.
12. **A `.pst` is the station; a `.psf` is its child.** Simplicial never writes a `.pst` (a new version is packed);
    a `.psf` holds only what differs from its station's starter and points to it (name, version, sha256, a path
    relative to itself). An override that no longer fits is kept in the file, never dropped unasked. One station
    per window. A headless `--run --psf` reads it as the page does (`core::flow_start`, `flow_file.cpp`; the page's is
    `opened` and `applyOverrides` in `web/src/project.ts`): change one, change both. A station started on one (`--psf`,
    served) still sends its own starter; the page applies the file (`psf.load`) with `opened`, as File › Open does.
13. **An example is read-only.** Nothing Simplicial does writes into a paperboat-examples folder (`examples.hpp`):
    the page edits nothing there, the server refuses a write, a build goes to the user's cache, a Julia or Python
    station's lease is read-only (paperboatd refuses its code a write there), and neither Recent nor the hubs list one
    (tested: `examples_test.cpp`, `remote_test.cpp` against a real paperboatd, the e2e's example windows).
14. **A step looks nothing up by name (#258, E1).** `Run::plan` resolves the wiring once. Each wire keeps where it
    read its source's value and its own place in the input buffer. Those stay good while the outputs keep their shape
    (`Run::outputs_shape_`), which is bumped whenever a node's output ports change, so outputs are written through
    `Run::set_outputs`; it assigns in place when the ports are the same. Anything else that adds or removes a port
    (a story's release, the algebraic loop's torn outputs) bumps the shape itself. A node's rate (`Node::on_clock`,
    `rate_period`, `last_hit`) is set once by `sample_times`. A `NumericBlock` (block.hpp) runs on arrays of doubles
    (`Run::numbers_in`, `Run::put_numbers`, `numeric_of`), its ports set by whoever makes it from the instance's
    BlockDef; its Values forms are adapters. A `NumericModel` (model.hpp) is the same for a Model: the run
    (`Node::numeric_model`, `Continuous::numeric`, `Run::model_inputs`) and the station ABI (`System::numeric`) call
    its array forms, its ports set by `define_object` and the engine from its linked block. `engine/bench` measures this, and its WebAssembly digests must not change.
