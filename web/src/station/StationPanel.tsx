// The Station page's panel: its head (the station and how many objects), its tools (the floor grid, 3D or Graph) and the
// page itself (StationPage.tsx). How the user looks at it (3D or Graph, the grid) is the window's, kept while the
// panel comes and goes: `useStationView`.
import { Key, Panel, Segmented } from "@paperboatlab/ui";
import { useEffect, useState, type ComponentProps, type ContextType } from "react";
import { HELP } from "../docs.ts";
import { sceneOf, type EngineState } from "../engine.ts";
import { Vars } from "../flow/flowContexts.ts";
import type { ClientMsg, Overrides } from "../protocol.ts";
import { StationPage } from "./StationPage.tsx";

/** How the station is looked at: 3D or Graph (the station's view.view asks for Graph), and the floor grid (the user's
 *  choice wins over the station's view.grid). */
export function useStationView(state: EngineState) {
  const [mode, setMode] = useState<"3d" | "graph">("3d");
  const [floor, setFloor] = useState<boolean | null>(null);
  useEffect(() => {
    if (state.stationView.view === "graph") setMode("graph");
  }, [state.stationView.view]);
  return { mode, setMode, grid: floor ?? (state.view.mode !== "3d" || state.view.grid !== false), setGrid: setFloor };
}

/** `inert`: another page is in view (Navigator); `focus`: this one is; `drawer`: its fit as a side panel (Lookout);
 *  `locked`: it can't be edited (a run, an example); `changed`: its objects' changes from the starter; `onBlock`: a
 *  block of the Flow picked from it; `vars`: the variables its params can be bound to. */
export function StationPanel({
  state,
  send,
  view,
  inert,
  focus,
  drawer,
  locked,
  changed,
  onBlock,
  vars,
}: {
  state: EngineState;
  send: (m: ClientMsg) => void;
  view: ReturnType<typeof useStationView>;
  inert: boolean;
  focus: boolean;
  drawer: Partial<ComponentProps<typeof Panel>>;
  locked: boolean;
  changed: Overrides["objects"];
  onBlock: (id: string) => void;
  vars: ContextType<typeof Vars>;
}) {
  const objects = state.station?.objects.length ?? Object.keys(state.entities).length;
  return (
    <div className="pg pg-station" inert={inert}>
      <Panel
        help={HELP.station}
        name="Station"
        side="left"
        width={380}
        icon="a-station"
        focus={focus}
        count={objects}
        {...drawer}
        head={<small className="sum">{`${state.engine} · ${objects} ${objects === 1 ? "object" : "objects"}`}</small>}
        tools={
          <>
            {view.mode === "3d" && (
              <Key
                size="sm"
                kind="quiet"
                aria-pressed={view.grid}
                title="The floor grid"
                onClick={() => view.setGrid(!view.grid)}
              >
                Grid
              </Key>
            )}
            <Segmented
              size="sm"
              label="Station view"
              value={view.mode}
              onChange={view.setMode}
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
            grid={view.grid}
            mode={view.mode}
            locked={locked}
            onChange={(station) => send({ type: "station.set", station })}
            onBlock={onBlock}
            starter={state.starter.station}
            changed={changed}
            name={state.engine}
          />
        </Vars.Provider>
      </Panel>
    </div>
  );
}
