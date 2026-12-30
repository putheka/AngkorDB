import { create } from "zustand";

/** A table tab that should select its first row once its rows are there ("jump to a row"). */
interface RowFocusState {
  tabId: string | null;
  /** The column to select in it; the first one if there is none. */
  column: string | null;
  request: (tabId: string, column?: string) => void;
  clear: () => void;
}

export const useRowFocus = create<RowFocusState>()((set) => ({
  tabId: null,
  column: null,
  request: (tabId, column) => set({ tabId, column: column ?? null }),
  clear: () => set({ tabId: null, column: null }),
}));
