// The page's state, shared: one reducer over the parts the window's pieces read, given to them by one context
// (`PageProvider` around `App`, `usePage()` inside). Each part is a pure module in src/state/ with its own tests.
import { createContext, type Dispatch, type ReactNode, useContext, useMemo, useReducer } from "react";
import { type DialogsAction, dialogsReducer, type DialogsView, NO_DIALOGS } from "./dialogs.ts";

export type PageState = {
  /** The window's dialogs and which is open (src/state/dialogs.ts). */
  dialogs: DialogsView;
};

export type PageAction = DialogsAction;

/** The page as it opens: no dialog. */
export const firstPage = (): PageState => ({ dialogs: NO_DIALOGS });

export function pageReducer(s: PageState, a: PageAction): PageState {
  const dialogs = dialogsReducer(s.dialogs, a);
  return dialogs === s.dialogs ? s : { ...s, dialogs };
}

const Page = createContext<{ state: PageState; dispatch: Dispatch<PageAction> } | null>(null);

export function PageProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(pageReducer, undefined, firstPage);
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <Page value={value}>{children}</Page>;
}

/** The page's state and its dispatch; inside `PageProvider` only. */
export function usePage() {
  const page = useContext(Page);
  if (!page) throw new Error("usePage outside PageProvider");
  return page;
}
