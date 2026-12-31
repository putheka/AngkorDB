import type { SavedOrigin } from "@/features/query/history/savedOrigin";
import { create } from "zustand";

import type { ObjectKind } from "@/bindings";
import { compareTitle, type CompareSpec } from "@/features/compare/compareSetup";
import { titleFromPath } from "@/features/notebook/notebookFile";
import {
  besideSide,
  placeBeside,
  settleSplit,
  validShare,
  type Shown,
  type Side,
  type Split,
} from "@/features/tabs/split";

interface TabBase {
  id: string;
  /** Opened with a single click: shown in italics, and the next single click replaces it. */
  preview: boolean;
}

/** A table, view or materialized view. */
export interface TableTab extends TabBase {
  kind: "table";
  schema: string;
  name: string;
  objectKind: ObjectKind;
}

/** A SQL editor. `number` is what the title says: Query 1, Query 2, … */
export interface QueryTab extends TabBase {
  kind: "query";
  number: number;
  /** The saved query it was opened from or saved to: its name is the title, and ⌘S updates it. */
  saved?: SavedOrigin;
}

/** The process list. There is one per connection. */
export interface ActivityTab extends TabBase {
  kind: "activity";
}

/** Roles, their privileges and the default privileges. There is one per connection. */
export interface RolesTab extends TabBase {
  kind: "roles";
}

/** The ER diagram of one schema (ANG-93). There is one per schema. */
export interface DiagramTab extends TabBase {
  kind: "diagram";
  schema: string;
}

/** Searching a schema for a value (ANG-103). There is one per schema. */
export interface SearchTab extends TabBase {
  kind: "search";
  schema: string;
}

/** Comparing the rows of two tables (ANG-113). The id is `compare:` and a number. */
export interface CompareTab extends TabBase {
  kind: "compare";
  spec: CompareSpec;
}

/**
 * A SQL notebook (ANG-118). The id is `notebook:` and a number. `path` is its file, or `null`
 * while it has never been saved; only a notebook with a file is restored at the next launch.
 */
export interface NotebookTab extends TabBase {
  kind: "notebook";
  path: string | null;
}

export type Tab =
  TableTab | QueryTab | ActivityTab | RolesTab | DiagramTab | SearchTab | CompareTab | NotebookTab;

export const ACTIVITY_TAB_ID = "activity";
export const ROLES_TAB_ID = "roles";

export const tableTabId = (schema: string, name: string) => `table:${schema}.${name}`;
export const diagramTabId = (schema: string) => `diagram:${schema}`;
export const searchTabId = (schema: string) => `search:${schema}`;

export const tabTitle = (tab: Tab) => {
  switch (tab.kind) {
    case "table":
      return tab.name;
    case "activity":
      return "Activity";
    case "roles":
      return "Roles";
    case "diagram":
      return `${tab.schema} diagram`;
    case "search":
      return `Search ${tab.schema}`;
    case "compare":
      return compareTitle(tab.spec);
    case "notebook":
      return tab.path ? titleFromPath(tab.path) : `Untitled ${tab.id.slice("notebook:".length)}`;
    case "query":
      return tab.saved?.name ?? `Query ${tab.number}`;
  }
};

interface TabsState {
  tabs: Tab[];
  /** The front tab. With two side by side: the one with the focus. */
  activeId: string | null;
  /** The tab beside the front one, if any (ANG-146). It follows `activeId` and `tabs`. */
  split: Split | null;
  /** The part of the width that the left half has. */
  share: number;
  nextQueryNumber: number;

  /**
   * Show a table: focus its tab, or open one. Without `pin` a new tab is a preview that takes
   * the place of the current preview; with it (double-click, Enter) the tab stays.
   */
  openTable: (object: { schema: string; name: string; kind: ObjectKind }, pin?: boolean) => void;
  newQuery: (saved?: SavedOrigin) => void;
  /** Tie a query tab to a saved query. */
  setSaved: (id: string, saved: SavedOrigin) => void;
  /** A saved query has another name now. */
  renameSaved: (savedId: number, name: string) => void;
  /** Show the process list: focus its tab, or open one. */
  openActivity: () => void;
  /** Show roles and privileges: focus its tab, or open one. */
  openRoles: () => void;
  /** Show the ER diagram of a schema: focus its tab, or open one. */
  openDiagram: (schema: string) => void;
  /** Search a schema for a value: focus its tab, or open one. */
  openSearch: (schema: string) => void;
  /** A new Compare tab (there can be several). */
  /** Opens a Compare tab and returns its id. */
  openCompare: (spec: CompareSpec) => string;
  /**
   * A notebook: the tab already showing the file at `path`, or a new one (`path` `null` for a
   * new empty notebook). Returns the tab's id.
   */
  openNotebook: (path: string | null) => string;
  /** The notebook of a tab was saved to `path`. */
  setNotebookPath: (id: string, path: string) => void;
  activate: (id: string) => void;
  /** 0-based; out of range picks the last tab. */
  activateIndex: (index: number) => void;
  /** Next (`1`) or previous (`-1`) tab, wrapping around. */
  cycle: (direction: 1 | -1) => void;
  /**
   * Show a tab in one half, with the focus, and keep it open. `side`: the half without the focus
   * when left out. `before`: what was shown before the tab was opened or pressed.
   */
  showBeside: (id: string, side?: Side, before?: Shown) => void;
  /** Only the half with the focus stays. Both tabs stay open. */
  endSplit: () => void;
  /** Close the half that shows this tab. The tab stays open. */
  closeHalf: (id: string) => void;
  setShare: (share: number) => void;
  /** Turn a preview into a permanent tab. */
  pin: (id: string) => void;
  move: (id: string, toIndex: number) => void;
  close: (id: string) => void;
  closeOthers: (id: string) => void;
  closeToRight: (id: string) => void;
  closeAll: () => void;
}

/** What is left after removing tabs: the same front tab if it survived, else `fallback`. */
function keepFront(tabs: Tab[], activeId: string | null, fallback: string | null) {
  return tabs.some((t) => t.id === activeId) ? activeId : fallback;
}

const shownOf = ({ tabs, activeId, split }: Pick<TabsState, "tabs" | "activeId" | "split">) => ({
  ids: tabs.map((t) => t.id),
  activeId,
  split,
});

export const useTabsStore = create<TabsState>()((write, get) => {
  /** Whatever changes the tabs or the front one, the split follows. */
  const set = (change: Partial<TabsState> | ((state: TabsState) => Partial<TabsState>)) =>
    write((state) => {
      const patch = typeof change === "function" ? change(state) : change;
      if (patch === state || "split" in patch) return patch;
      const split = settleSplit(shownOf(state), shownOf({ ...state, ...patch }));
      return split === state.split ? patch : { ...patch, split };
    });
  return {
    tabs: [],
    activeId: null,
    split: null,
    share: 0.5,
    nextQueryNumber: 1,

    openTable: ({ schema, name, kind }, pin = false) =>
      set((state) => {
        const id = tableTabId(schema, name);
        const existing = state.tabs.find((t) => t.id === id);
        if (existing) {
          const tabs =
            pin && existing.preview
              ? state.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t))
              : state.tabs;
          return { tabs, activeId: id };
        }

        const tab: TableTab = { id, kind: "table", schema, name, objectKind: kind, preview: !pin };
        // Not the one beside it: that half was not asked to change.
        const previewAt = pin
          ? -1
          : state.tabs.findIndex((t) => t.preview && t.id !== state.split?.other);
        const tabs =
          previewAt === -1
            ? [...state.tabs, tab]
            : state.tabs.map((t, i) => (i === previewAt ? tab : t));
        return { tabs, activeId: id };
      }),

    setSaved: (id, saved) =>
      set((state) => ({
        tabs: state.tabs.map((t) => (t.id === id && t.kind === "query" ? { ...t, saved } : t)),
      })),

    renameSaved: (savedId, name) =>
      set((state) =>
        state.tabs.some(
          (t) => t.kind === "query" && t.saved?.id === savedId && t.saved.name !== name,
        )
          ? {
              tabs: state.tabs.map((t) =>
                t.kind === "query" && t.saved?.id === savedId
                  ? { ...t, saved: { ...t.saved, name } }
                  : t,
              ),
            }
          : state,
      ),

    newQuery: (saved) =>
      set((state) => {
        const number = state.nextQueryNumber;
        const tab: QueryTab = {
          id: `query:${number}`,
          kind: "query",
          number,
          preview: false,
          ...(saved ? { saved } : {}),
        };
        return { tabs: [...state.tabs, tab], activeId: tab.id, nextQueryNumber: number + 1 };
      }),

    openActivity: () =>
      set((state) => {
        if (state.tabs.some((t) => t.id === ACTIVITY_TAB_ID)) return { activeId: ACTIVITY_TAB_ID };
        const tab: ActivityTab = { id: ACTIVITY_TAB_ID, kind: "activity", preview: false };
        return { tabs: [...state.tabs, tab], activeId: tab.id };
      }),

    openRoles: () =>
      set((state) => {
        if (state.tabs.some((t) => t.id === ROLES_TAB_ID)) return { activeId: ROLES_TAB_ID };
        const tab: RolesTab = { id: ROLES_TAB_ID, kind: "roles", preview: false };
        return { tabs: [...state.tabs, tab], activeId: tab.id };
      }),

    openDiagram: (schema) =>
      set((state) => {
        const id = diagramTabId(schema);
        if (state.tabs.some((t) => t.id === id)) return { activeId: id };
        const tab: DiagramTab = { id, kind: "diagram", schema, preview: false };
        return { tabs: [...state.tabs, tab], activeId: id };
      }),

    openSearch: (schema) =>
      set((state) => {
        const id = searchTabId(schema);
        if (state.tabs.some((t) => t.id === id)) return { activeId: id };
        const tab: SearchTab = { id, kind: "search", schema, preview: false };
        return { tabs: [...state.tabs, tab], activeId: id };
      }),

    openCompare: (spec) => {
      const taken = get().tabs.flatMap((t) =>
        t.kind === "compare" ? [Number(t.id.slice("compare:".length))] : [],
      );
      const id = `compare:${Math.max(0, ...taken) + 1}`;
      const tab: CompareTab = { id, kind: "compare", spec, preview: false };
      set((state) => ({ tabs: [...state.tabs, tab], activeId: id }));
      return id;
    },

    openNotebook: (path) => {
      const open = path
        ? get().tabs.find((t) => t.kind === "notebook" && t.path === path)
        : undefined;
      if (open) {
        set({ activeId: open.id });
        return open.id;
      }
      const taken = get().tabs.flatMap((t) =>
        t.kind === "notebook" ? [Number(t.id.slice("notebook:".length))] : [],
      );
      const id = `notebook:${Math.max(0, ...taken) + 1}`;
      const tab: NotebookTab = { id, kind: "notebook", path, preview: false };
      set((state) => ({ tabs: [...state.tabs, tab], activeId: id }));
      return id;
    },

    setNotebookPath: (id, path) =>
      set((state) => ({
        tabs: state.tabs.map((t) => (t.id === id && t.kind === "notebook" ? { ...t, path } : t)),
      })),

    activate: (id) =>
      set((state) => (state.tabs.some((t) => t.id === id) ? { activeId: id } : state)),

    activateIndex: (index) =>
      set((state) => {
        const tab = state.tabs[index] ?? state.tabs[state.tabs.length - 1];
        return tab ? { activeId: tab.id } : state;
      }),

    cycle: (direction) =>
      set((state) => {
        const count = state.tabs.length;
        if (count < 2) return state;
        const current = state.tabs.findIndex((t) => t.id === state.activeId);
        const next = state.tabs[(current + direction + count) % count];
        return next ? { activeId: next.id } : state;
      }),

    showBeside: (id, side, before) =>
      set((state) => {
        const shown = before ?? shownOf(state);
        const placed = placeBeside(shown, id, side ?? besideSide(shown));
        if (!placed || !state.tabs.some((t) => t.id === id)) return state;
        return {
          ...placed,
          tabs: state.tabs.map((t) => (t.id === id && t.preview ? { ...t, preview: false } : t)),
        };
      }),

    endSplit: () => set({ split: null }),

    closeHalf: (id) =>
      set((state) =>
        state.split
          ? { split: null, activeId: id === state.activeId ? state.split.other : state.activeId }
          : state,
      ),

    setShare: (share) => set({ share: validShare(share) }),

    pin: (id) =>
      set((state) => ({
        tabs: state.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t)),
      })),

    move: (id, toIndex) =>
      set((state) => {
        const from = state.tabs.findIndex((t) => t.id === id);
        const tab = state.tabs[from];
        if (!tab || from === toIndex || toIndex < 0 || toIndex >= state.tabs.length) return state;
        const tabs = state.tabs.filter((t) => t.id !== id);
        tabs.splice(toIndex, 0, tab);
        return { tabs };
      }),

    close: (id) =>
      set((state) => {
        const index = state.tabs.findIndex((t) => t.id === id);
        if (index === -1) return state;
        const tabs = state.tabs.filter((t) => t.id !== id);
        // Closing the front tab leaves the other half; without one its right neighbour comes
        // forward, else the left one.
        const neighbour = state.split?.other ?? (tabs[index] ?? tabs[index - 1])?.id ?? null;
        return { tabs, activeId: keepFront(tabs, state.activeId, neighbour) };
      }),

    closeOthers: (id) =>
      set((state) => {
        const tabs = state.tabs.filter((t) => t.id === id);
        return { tabs, activeId: tabs[0]?.id ?? null };
      }),

    closeToRight: (id) =>
      set((state) => {
        const index = state.tabs.findIndex((t) => t.id === id);
        if (index === -1) return state;
        const tabs = state.tabs.slice(0, index + 1);
        return { tabs, activeId: keepFront(tabs, state.activeId, id) };
      }),

    closeAll: () => set({ tabs: [], activeId: null, nextQueryNumber: 1 }),
  };
});

/** What is shown now: to compare with after a tab was opened. */
export const shownNow = (): Shown => shownOf(useTabsStore.getState());
