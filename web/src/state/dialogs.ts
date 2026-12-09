// The window's dialogs and which of them is open: About, Run settings, Choose a station, the block library, E4's review,
// the Console window, Settings (on a page), the command search (or quick add at a point), and Toolkits (with the
// toolkit the Board's Install… asked about). Pure; web/test/dialogsState.test.ts runs it.

/** A dialog that is only open or shut. */
export type Dialog = "about" | "runSettings" | "picker" | "library" | "review" | "console";

export type DialogsView = Record<Dialog, boolean> & {
  /** The page Settings is open on; null: shut. */
  settings: string | null;
  /** The command search; `at`: quick add there (a block placed at that point); null: shut. */
  search: { at?: { x: number; y: number } } | null;
  /** Toolkits, and the toolkit the Board's Install… asked about (QA B1); null: shut. */
  toolkits: { asked?: string } | null;
};

export type DialogsAction =
  | { type: "dialogs/open"; dialog: Dialog }
  | { type: "dialogs/toggle"; dialog: Dialog }
  | { type: "dialogs/settings"; page: string }
  | { type: "dialogs/search"; at?: { x: number; y: number } }
  | { type: "dialogs/toggleSearch" }
  | { type: "dialogs/toolkits"; asked?: string }
  | { type: "dialogs/close"; dialog: Dialog | "settings" | "search" | "toolkits" };

export const NO_DIALOGS: DialogsView = {
  about: false,
  runSettings: false,
  picker: false,
  library: false,
  review: false,
  console: false,
  settings: null,
  search: null,
  toolkits: null,
};

export function dialogsReducer(s: DialogsView, a: DialogsAction): DialogsView {
  switch (a.type) {
    case "dialogs/open":
      return s[a.dialog] ? s : { ...s, [a.dialog]: true };
    case "dialogs/toggle":
      return { ...s, [a.dialog]: !s[a.dialog] };
    case "dialogs/settings":
      return s.settings === a.page ? s : { ...s, settings: a.page };
    case "dialogs/search":
      return { ...s, search: a.at ? { at: a.at } : {} };
    case "dialogs/toggleSearch":
      return { ...s, search: s.search ? null : {} };
    case "dialogs/toolkits":
      return { ...s, toolkits: a.asked === undefined ? {} : { asked: a.asked } };
    case "dialogs/close": {
      const shut = a.dialog === "settings" || a.dialog === "search" || a.dialog === "toolkits" ? null : false;
      return s[a.dialog] === shut ? s : { ...s, [a.dialog]: shut };
    }
  }
}
