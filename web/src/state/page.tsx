// The page's state, shared: one reducer over the parts the window's pieces read, given to them by one context
// (`PageProvider` around `App`, `usePage()` inside). Each part is a pure module in src/state/ with its own tests.
import { readStored, writeStored } from "@paperboatlab/ui";
import { createContext, type Dispatch, type ReactNode, useContext, useEffect, useMemo, useReducer } from "react";
import type { Mode, Page as PageName } from "../menus.ts";
import { type DialogsAction, dialogsReducer, type DialogsView, NO_DIALOGS } from "./dialogs.ts";
import {
  FIRST_LAYOUT,
  isHidden,
  isLayout,
  isMode,
  isPage,
  type LayoutAction,
  layoutReducer,
  type LayoutView,
} from "./layout.ts";
import { NO_WORKFLOW, type WorkflowAction, workflowReducer, workflowSetters, type WorkflowView } from "./workflow.ts";

export type PageState = {
  /** The window's dialogs and which is open (src/state/dialogs.ts). */
  dialogs: DialogsView;
  /** The workflow's dialogs and what each holds (src/state/workflow.ts). */
  workflow: WorkflowView;
  /** The view mode, Navigator's page and the hidden panels (src/state/layout.ts). */
  layout: LayoutView;
};

export type PageAction = DialogsAction | WorkflowAction | LayoutAction;

/** The page as it opens: no dialog, and the layout given (the one kept from the last visit, `storedLayout()`). */
export const firstPage = (layout: LayoutView = FIRST_LAYOUT): PageState => ({
  dialogs: NO_DIALOGS,
  workflow: NO_WORKFLOW,
  layout,
});

/** The layout the window kept from its last visit, each part it can't read as new. */
export const storedLayout = (): LayoutView => ({
  mode: readStored("simplicial.mode", isMode) ?? FIRST_LAYOUT.mode,
  page: readStored("simplicial.page", isPage) ?? FIRST_LAYOUT.page,
  hidden: readStored("simplicial.hidden", isHidden) ?? FIRST_LAYOUT.hidden,
});

export function pageReducer(s: PageState, a: PageAction): PageState {
  if (isLayout(a)) {
    const layout = layoutReducer(s.layout, a);
    return layout === s.layout ? s : { ...s, layout };
  }
  if (a.type === "workflow/show") {
    const workflow = workflowReducer(s.workflow, a);
    return workflow === s.workflow ? s : { ...s, workflow };
  }
  const dialogs = dialogsReducer(s.dialogs, a);
  return dialogs === s.dialogs ? s : { ...s, dialogs };
}

const Page = createContext<{ state: PageState; dispatch: Dispatch<PageAction> } | null>(null);

export function PageProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(pageReducer, undefined, () => firstPage(storedLayout()));
  const { mode, page, hidden } = state.layout;
  useEffect(() => writeStored("simplicial.mode", mode), [mode]);
  useEffect(() => writeStored("simplicial.page", page), [page]);
  useEffect(() => writeStored("simplicial.hidden", hidden), [hidden]);
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <Page value={value}>{children}</Page>;
}

/** The page's state and its dispatch; inside `PageProvider` only. */
export function usePage() {
  const page = useContext(Page);
  if (!page) throw new Error("usePage outside PageProvider");
  return page;
}

/** The workflow's dialogs: what each holds, and its setter (`setAsk`, `setFilePick`, …); inside `PageProvider` only. */
export function useWorkflow() {
  const { state, dispatch } = usePage();
  const setters = useMemo(() => workflowSetters(dispatch), [dispatch]);
  return { ...state.workflow, ...setters };
}

/** The window's layout, and what changes it: the view mode, Navigator's page, going to a page; inside `PageProvider`. */
export function useLayout() {
  const { state, dispatch } = usePage();
  const does = useMemo(
    () => ({
      setMode: (mode: Mode) => dispatch({ type: "layout/mode", mode }),
      setPage: (page: PageName) => dispatch({ type: "layout/page", page }),
    }),
    [dispatch],
  );
  return { ...state.layout, ...does, dispatch };
}
