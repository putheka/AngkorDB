import { create } from "zustand";

/** The table the Generate rows dialog was opened for. */
export interface GenerateSeed {
  schema: string;
  table: string;
}

interface GenerateDialogState {
  seed: GenerateSeed | null;
  open: (seed: GenerateSeed) => void;
  close: () => void;
}

export const useGenerateDialog = create<GenerateDialogState>()((set) => ({
  seed: null,
  open: (seed) => set({ seed }),
  close: () => set({ seed: null }),
}));
