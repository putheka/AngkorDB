import { create } from "zustand";

import { EMPTY_CHANGES, type ChangeSet } from "@/features/grid/editing/changes";
import { back, forward, NO_STEPS, step, type Steps } from "@/features/grid/editing/steps";
import { omit } from "@/lib/omit";
import { useTabsStore } from "@/stores/tabs";

interface ChangesState {
  byTab: Record<string, ChangeSet>;
  /** What each tab's changes were before each step, for ⌘Z, and what was undone, for ⇧⌘Z. */
  steps: Record<string, Steps<ChangeSet>>;
  /** Replace a tab's staged changes with what `update` makes of them: one step to undo. */
  change: (tabId: string, update: (changes: ChangeSet) => ChangeSet) => void;
  /** Take back the last step, or do it again. `false` when there is none. */
  undo: (tabId: string) => boolean;
  redo: (tabId: string) => boolean;
  /** Throw away everything staged for a tab, and the steps that led to it. */
  discard: (tabId: string) => void;
}

export const useChangesStore = create<ChangesState>()((set, get) => {
  const move = (tabId: string, by: typeof back<ChangeSet>): boolean => {
    const { byTab, steps } = get();
    const moved = by(steps[tabId] ?? NO_STEPS, byTab[tabId] ?? EMPTY_CHANGES);
    if (!moved) return false;
    set({
      byTab: { ...byTab, [tabId]: moved.now },
      steps: { ...steps, [tabId]: moved.steps },
    });
    return true;
  };
  return {
    byTab: {},
    steps: {},
    change: (tabId, update) =>
      set((state) => {
        const before = state.byTab[tabId] ?? EMPTY_CHANGES;
        const after = update(before);
        if (after === before) return state;
        return {
          byTab: { ...state.byTab, [tabId]: after },
          steps: { ...state.steps, [tabId]: step(state.steps[tabId] ?? NO_STEPS, before) },
        };
      }),
    undo: (tabId) => move(tabId, back),
    redo: (tabId) => move(tabId, forward),
    // After a save the steps must go too: undoing one would stage rows that are saved already.
    discard: (tabId) =>
      set((state) => ({ byTab: omit(state.byTab, tabId), steps: omit(state.steps, tabId) })),
  };
});

/** The changes staged for a table tab. */
export function useTabChanges(tabId: string): ChangeSet {
  return useChangesStore((s) => s.byTab[tabId] ?? EMPTY_CHANGES);
}

// Closing a tab drops what was staged in it. (ANG-29 asks first, once there is something to lose.)
useTabsStore.subscribe((state) => {
  const open = new Set(state.tabs.map((t) => t.id));
  const { byTab, steps } = useChangesStore.getState();
  if ([...Object.keys(byTab), ...Object.keys(steps)].every((id) => open.has(id))) return;
  const ofOpen = <T>(all: Record<string, T>) =>
    Object.fromEntries(Object.entries(all).filter(([id]) => open.has(id)));
  useChangesStore.setState({ byTab: ofOpen(byTab), steps: ofOpen(steps) });
});
