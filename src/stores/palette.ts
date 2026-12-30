import { create } from "zustand";

import type { Scope } from "@/features/palette/ranking";

interface PaletteState {
  /** What it searches; `null` when it is closed. */
  scope: Scope | null;
  open: (scope: Scope) => void;
  close: () => void;
  /** The shortcut: open with that scope, close it if it already has it. */
  toggle: (scope: Scope) => void;
}

/** The one search of the app: ⌘K for everything, ⌘P for tables, ⌘O for databases. */
export const usePaletteStore = create<PaletteState>()((set, get) => ({
  scope: null,
  open: (scope) => set({ scope }),
  close: () => set({ scope: null }),
  toggle: (scope) => set({ scope: get().scope === scope ? null : scope }),
}));
