// The Board page's panel: its head (the layout's tabs; in Commander with its drawer hidden, the latest readouts), its
// Arrange key, and the Board itself (Board.tsx) on the tab picked.
import { formatNumber, Key, Panel, Tabs } from "@paperboatlab/ui";
import { useState, type ComponentProps } from "react";
import { HELP } from "../docs.ts";
import { Board, type BoardProps } from "./Board.tsx";
import { readoutsOf } from "./boardWiring.ts";

const fmt = (v: unknown) => (typeof v === "number" ? formatNumber(v) : String(v));

/** The Board's props, and: `inert`: another page is in view (Navigator); `focus`: this one is; `main`: it is the main
 *  page (Lookout); `drawer`: its fit as a drawer (Commander); `folded`: that drawer is hidden, its head the readouts;
 *  `onArrange`: Arrange, or Done. */
export function BoardPanel({
  inert,
  focus,
  main,
  drawer,
  folded,
  onArrange,
  ...board
}: Omit<BoardProps, "tab" | "onTab"> & {
  inert: boolean;
  focus: boolean;
  main: boolean;
  drawer: Partial<ComponentProps<typeof Panel>>;
  folded: boolean;
  onArrange: () => void;
}) {
  const [tab, setTab] = useState("");
  // the Board's tabs (the layout's; a strip only with two or more) and its latest readouts (the hidden drawer's head)
  const tabs = [...new Set(board.layout?.tabs ?? [])];
  const readouts = readoutsOf(board.monitors, board.state.latest);
  const arranging = board.arrange;
  return (
    <div className="pg pg-board" inert={inert} data-main={main || undefined}>
      <Panel
        help={HELP.board}
        name="Board"
        side="bottom"
        focus={focus}
        {...drawer}
        head={
          <>
            {tabs.length > 1 && !folded && (
              <Tabs
                label="Board tabs"
                value={tab || tabs[0]}
                onChange={setTab}
                tabs={tabs.map((t) => ({ value: t, label: t }))}
              />
            )}
            {folded && readouts.length > 0 && (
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
            title={arranging ? "Done arranging" : "Move and size the instruments, add decorations and tabs"}
            onClick={onArrange}
          >
            {arranging ? "Done" : "Arrange"}
          </Key>
        }
      >
        <Board {...board} tab={tab} onTab={setTab} />
      </Panel>
    </div>
  );
}
