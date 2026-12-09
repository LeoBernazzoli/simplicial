// npm run docs:export [-- --check]: what the docs build reads (paperboat-ui docs/export.md), from the code Simplicial
// runs: the help ids (web/src/docs.ts and the catalogue), the keys and Ctrl K commands (web/src/menus.ts and the
// kit's File menu, with a flow open), the settings Simplicial shows (the kit's schema) and the messages
// (web/src/messages.ts, then the kit's), written to docs/export/ and committed; and the engine's words,
// engine/core/include/paperboat/core/said.hpp, from the catalogue's `server` messages, so the C++ says them as the
// catalogue does. --check (CI): fails when a file differs from what the code makes now, is missing or is left over,
// and writes nothing. The kit bundles the page's modules (esbuild), as the browser gets them, and writes or checks
// the files.
import fs from "node:fs";
import path from "node:path";
import { runDocsExport } from "@paperboatlab/ui/export/files";

const root = path.join(import.meta.dirname, "../..");

const entry = `
import { KIT_MESSAGES } from "@paperboatlab/ui";
import { docsExport } from "@paperboatlab/ui/export";
import { fileMenu, hubCommands } from "@paperboatlab/ui/workspace";
import { screenshotCommands } from "@paperboatlab/ui/annotate";
import { fileItems, MENUS, registry } from "./web/src/menus.ts";
import { APP, INTERFACE } from "./web/src/docs.ts";
import { MESSAGES } from "./web/src/messages.ts";
const version = JSON.parse(${JSON.stringify(fs.readFileSync(path.join(root, "package.json"), "utf8"))}).version;
const none = () => {};
const on = new Proxy({}, { get: () => none });
// a window with a flow open on a station that has a Station page, in the Navigator, nothing running
const fileCommands = fileItems(fileMenu({ noun: "flow", workspace: null, file: true, hubs: true, recent: [],
  onNew: none, onOpenFile: none, onOpenFolder: none, onConnect: none, onSave: none, onSaveAs: none, onCloseFile: none, onCloseWorkspace: none, onSettings: none }), false);
const commands = [...fileCommands, ...registry({
  mode: "navigator", page: "flow", station: true, hidden: () => false, focus: false, console: false, theme: "system", running: false, whyNot: "",
  flow: { lock: "", undo: false, redo: false, copy: false, paste: false, arrange: true, picked: false }, board: false, sampleTimes: false,
}, on), ...hubCommands({ onFiles: none, onSwitch: none }),
  ...screenshotCommands({ onAnnotate: none, onCopy: none, onRetake: none })];  // the kit's, as App.tsx adds them
export const files = docsExport({ app: APP, version, commands, menus: MENUS, ids: [...INTERFACE],
  messages: [...MESSAGES], kitMessages: KIT_MESSAGES, pages: { simplicial: "Simplicial", editor: false } });  // no code editor: no Editor page
`;
// the engine's words, from the catalogue's `server` messages (the kit's cppMessages): checked with the rest
const cpp = {
  file: "engine/core/include/paperboat/core/said.hpp",
  namespace: "paperboat::core",
  source: "web/src/messages.ts",
};
process.exit(await runDocsExport({ root, entry, cpp }));
