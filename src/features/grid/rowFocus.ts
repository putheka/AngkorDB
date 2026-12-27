import { create } from "zustand";

/** A table tab that should select its first row once its rows are there ("jump to a row"). */
interface RowFocusState {
  tabId: string | null;
  request: (tabId: string) => void;
  clear: () => void;
}

export const useRowFocus = create<RowFocusState>()((set) => ({
  tabId: null,
  request: (tabId) => set({ tabId }),
  clear: () => set({ tabId: null }),
}));
