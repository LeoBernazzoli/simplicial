// Simplicial's page: React Flow's base styles, the kit's styles, then the app's own (app.css), then the app.
import "@xyflow/react/dist/base.css";
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "./app.css";
import { ReactFlowProvider } from "@xyflow/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { loadSettings } from "@paperboatlab/ui/workspace";
import { App } from "./App.tsx";
import { installedParts } from "./board/toolkits.ts";
import { settingsIO } from "./hubs.ts";
import { PageProvider } from "./state/page.tsx";

document.documentElement.dataset.app = "simplicial";
// the settings first (theme, size: the first frame has them), and the installed toolkits' parts (the Board draws
// with what they register, #400), then the app
void Promise.all([loadSettings(settingsIO), installedParts]).then(([settings]) =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ReactFlowProvider>
        <PageProvider>
          <App settings={settings} />
        </PageProvider>
      </ReactFlowProvider>
    </StrictMode>,
  ),
);
