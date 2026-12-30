import { create } from "zustand";

import { DEFAULT_FORM, type Retry, type SearchForm } from "@/features/search/searchModel";
import { commands } from "@/lib/ipc";
import { searchTabId, useTabsStore } from "@/stores/tabs";

/** What one "Search everywhere" tab holds, so it is still there when another tab is in front. */
export interface SearchTabState {
  form: SearchForm;
  connectionId: string | null;
  /** The search that is shown, or `null` before the first one. */
  searchId: string | null;
  /** Tables searched again after they ran out of time. */
  retries: Retry[];
  /** Set by "Find this value everywhere": the tab starts the search by itself, once. */
  autoStart: boolean;
}

const FRESH: SearchTabState = {
  form: DEFAULT_FORM,
  connectionId: null,
  searchId: null,
  retries: [],
  autoStart: false,
};

interface SearchTabsState {
  byTab: Record<string, SearchTabState>;
  update: (tabId: string, patch: Partial<SearchTabState>) => void;
  /** Change the form only. */
  setForm: (tabId: string, patch: Partial<SearchForm>) => void;
}

export const useSearchTabs = create<SearchTabsState>()((set) => ({
  byTab: {},
  update: (tabId, patch) =>
    set((state) => ({
      byTab: { ...state.byTab, [tabId]: { ...(state.byTab[tabId] ?? FRESH), ...patch } },
    })),
  setForm: (tabId, patch) =>
    set((state) => {
      const now = state.byTab[tabId] ?? FRESH;
      return { byTab: { ...state.byTab, [tabId]: { ...now, form: { ...now.form, ...patch } } } };
    }),
}));

export const tabState = (tabId: string) => useSearchTabs.getState().byTab[tabId] ?? FRESH;

// A closed tab takes its form and its results with it, and stops what it was still searching.
useTabsStore.subscribe((state) => {
  const open = new Set(state.tabs.map((t) => t.id));
  const { byTab } = useSearchTabs.getState();
  const stale = Object.keys(byTab).filter((id) => !open.has(id));
  if (stale.length === 0) return;
  for (const id of stale) {
    const gone = byTab[id];
    if (!gone?.connectionId) continue;
    for (const searchId of [gone.searchId, ...gone.retries.map((r) => r.id)]) {
      if (searchId)
        void commands.cancelValueSearch(gone.connectionId, searchId).catch(() => undefined);
    }
  }
  useSearchTabs.setState({
    byTab: Object.fromEntries(Object.entries(byTab).filter(([id]) => open.has(id))),
  });
});

/** Open the search tab of `schema`, or bring it forward. */
export function openSearch(schema: string) {
  useTabsStore.getState().openSearch(schema);
}

/**
 * "Find this value everywhere": the schema's search tab with the value in the box, compared
 * exactly (a cell is one whole value) or as a part, started at once. A search that was running
 * there stops.
 */
export function findEverywhere(schema: string, value: string, mode: SearchForm["mode"] = "exact") {
  useSearchTabs.getState().update(searchTabId(schema), {
    form: { ...DEFAULT_FORM, value, mode },
    autoStart: true,
  });
  openSearch(schema);
}
