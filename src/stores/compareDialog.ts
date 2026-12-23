import { create } from "zustand";

/** The table the Compare data dialog was opened for. */
export interface CompareSeed {
  schema: string;
  table: string;
}

interface CompareDialogState {
  seed: CompareSeed | null;
  open: (seed: CompareSeed) => void;
  close: () => void;
}

export const useCompareDialog = create<CompareDialogState>()((set) => ({
  seed: null,
  open: (seed) => set({ seed }),
  close: () => set({ seed: null }),
}));
