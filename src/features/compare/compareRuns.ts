import { create } from "zustand";

import type { Direction } from "@/features/compare/syncScript";
import { commands } from "@/lib/ipc";
import { useTabsStore } from "@/stores/tabs";

/** What a Compare tab holds, so it is still there when another tab is in front. */
export interface CompareRun {
  /** The connection the run was started on, so it can be stopped. */
  connectionId: string;
  /** The comparison that is shown, or `null` before the first one. */
  compareId: string | null;
  /** Set when the tab is opened from the dialog: it starts by itself, once. */
  autoStart: boolean;
  /** The chosen group of rows, or `null` for all of them. */
  chip: "onlySource" | "onlyTarget" | "changed" | null;
  /** Which side Sync writes to. */
  direction: Direction;
}

interface CompareRunsState {
  byTab: Record<string, CompareRun>;
  update: (tabId: string, patch: Partial<CompareRun>) => void;
}

export const useCompareRuns = create<CompareRunsState>()((set) => ({
  byTab: {},
  update: (tabId, patch) =>
    set((state) => ({
      byTab: {
        ...state.byTab,
        [tabId]: {
          connectionId: "",
          compareId: null,
          autoStart: false,
          chip: null,
          direction: "toTarget",
          ...state.byTab[tabId],
          ...patch,
        },
      },
    })),
}));

export const runOf = (tabId: string): CompareRun | undefined =>
  useCompareRuns.getState().byTab[tabId];

// A closed tab takes its results with it, and stops what it was still comparing.
useTabsStore.subscribe((state) => {
  const open = new Set(state.tabs.map((t) => t.id));
  const { byTab } = useCompareRuns.getState();
  const stale = Object.keys(byTab).filter((id) => !open.has(id));
  if (stale.length === 0) return;
  for (const id of stale) {
    const gone = byTab[id];
    if (gone?.compareId)
      void commands.cancelDataCompare(gone.connectionId, gone.compareId).catch(() => undefined);
  }
  useCompareRuns.setState({
    byTab: Object.fromEntries(Object.entries(byTab).filter(([id]) => open.has(id))),
  });
});
