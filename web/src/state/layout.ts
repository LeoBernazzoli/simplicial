// The window's layout: its view mode (Navigator, Commander, Lookout), the page Navigator shows, and the panels each mode
// has hidden; the window keeps them between visits (src/state/page.tsx). Pure; web/test/layoutState.test.ts runs it.
import { MODES, type Mode, type Page, PAGES, PANES, type Pane } from "../menus.ts";

export type LayoutView = {
  mode: Mode;
  /** The page Navigator shows. */
  page: Page;
  /** The panels each mode has hidden. */
  hidden: Record<Mode, Pane[]>;
};

export type LayoutAction =
  | { type: "layout/mode"; mode: Mode }
  | { type: "layout/page"; page: Page }
  /** Go to a page: Navigator, on that page; the Station page only when the flow has a station. */
  | { type: "layout/go"; page: Page; station: boolean }
  /** The current mode's panels as the kit's usePanelFit leaves them: hidden or not, each. */
  | { type: "layout/panels"; hidden: Partial<Record<string, boolean>> }
  /** Focus mode's drawers (`<mode>.<pane>`) as it leaves them; a mode's panels it doesn't name stay as they were. */
  | { type: "layout/drawers"; hidden: Partial<Record<string, boolean>> };

/** The panels hidden in a new window: Lookout's Flow drawer and its Variables, so the Board has the room. */
export const HIDDEN: Record<Mode, Pane[]> = { navigator: [], commander: [], lookout: ["fl", "r"] };

export const FIRST_LAYOUT: LayoutView = { mode: "navigator", page: "flow", hidden: HIDDEN };

export const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);
export const isPage = (v: unknown): v is Page => PAGES.includes(v as Page);
export const isHidden = (v: unknown): v is Record<Mode, Pane[]> =>
  !!v && typeof v === "object" && MODES.every((m) => Array.isArray((v as Record<string, unknown>)[m]));

/** An action for this part. */
export const isLayout = (a: { type: string }): a is LayoutAction => a.type.startsWith("layout/");

/** Every mode's drawers for focus mode, `<mode>.<pane>`: hidden or not; the Station's only with a station. */
export const drawersOf = (hidden: Record<Mode, Pane[]>, station: boolean): Record<string, boolean> =>
  Object.fromEntries(
    MODES.flatMap((m) =>
      PANES[m].filter((p) => station || p !== "st").map((p) => [`${m}.${p}`, hidden[m].includes(p)]),
    ),
  );

export function layoutReducer(s: LayoutView, a: LayoutAction): LayoutView {
  switch (a.type) {
    case "layout/mode":
      return s.mode === a.mode ? s : { ...s, mode: a.mode };
    case "layout/page":
      return s.page === a.page ? s : { ...s, page: a.page };
    case "layout/go":
      if (a.page === "station" && !a.station) return s;
      return s.mode === "navigator" && s.page === a.page ? s : { ...s, mode: "navigator", page: a.page };
    case "layout/panels":
      return { ...s, hidden: { ...s.hidden, [s.mode]: PANES[s.mode].filter((p) => a.hidden[p]) } };
    case "layout/drawers": {
      const next = a.hidden;
      const hidden = Object.fromEntries(
        MODES.map((m) => [
          m,
          [...s.hidden[m].filter((p) => !(`${m}.${p}` in next)), ...PANES[m].filter((p) => next[`${m}.${p}`])],
        ]),
      ) as Record<Mode, Pane[]>;
      return { ...s, hidden };
    }
  }
}
