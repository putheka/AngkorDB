import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { MAX_DIAGRAMS, readAll, type Positions } from "@/features/diagram/positions";

interface PositionsState {
  /** Per diagram (`diagramKey`): the cards the user moved, kept across restarts. */
  byDiagram: Record<string, Positions>;
  /** Replace what is kept for a diagram; nothing moved means nothing is kept. */
  save: (key: string, moved: Positions) => void;
  forget: (key: string) => void;
}

const without = (all: Record<string, Positions>, key: string) =>
  Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));

export const useDiagramPositions = create<PositionsState>()(
  persist(
    (set) => ({
      byDiagram: {},
      save: (key, moved) =>
        set((state) => {
          const rest = without(state.byDiagram, key);
          if (Object.keys(moved).length === 0) return { byDiagram: rest };
          // Re-adding moves it to the end, which is what "newest" means when too many are kept.
          const all = { ...rest, [key]: moved };
          const keys = Object.keys(all);
          return {
            byDiagram: Object.fromEntries(keys.slice(-MAX_DIAGRAMS).map((k) => [k, all[k] ?? {}])),
          };
        }),
      forget: (key) => set((state) => ({ byDiagram: without(state.byDiagram, key) })),
    }),
    {
      name: "angkordb.diagramPositions",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ byDiagram }) => ({ byDiagram }),
      merge: (saved, current) => ({
        ...current,
        byDiagram:
          typeof saved === "object" && saved !== null && "byDiagram" in saved
            ? readAll(saved.byDiagram)
            : {},
      }),
    },
  ),
);
