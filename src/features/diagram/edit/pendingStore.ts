import { create } from "zustand";

interface PendingState {
  /** Diagram tab id → how many changes are waiting to be applied in it. */
  byTab: Record<string, number>;
  set: (tabId: string, count: number) => void;
}

/** What each open diagram has pending, so closing the tab or quitting can ask first (ANG-112). */
export const usePendingDiagrams = create<PendingState>()((set) => ({
  byTab: {},
  set: (tabId, count) =>
    set((state) => {
      const rest = Object.fromEntries(Object.entries(state.byTab).filter(([id]) => id !== tabId));
      return { byTab: count > 0 ? { ...rest, [tabId]: count } : rest };
    }),
}));
