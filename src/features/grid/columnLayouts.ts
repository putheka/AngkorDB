import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { sanitizeLayout, type ColumnLayout } from "@/features/grid/columns";

/** How many tables are remembered; the ones saved longest ago are forgotten first. */
const MAX_TABLES = 500;

interface ColumnLayoutsState {
  layouts: Record<string, ColumnLayout>;
  save: (key: string, layout: ColumnLayout) => void;
}

export const layoutKey = (connectionId: string, schema: string, table: string) =>
  JSON.stringify([connectionId, schema, table]);

/** Order, width, hidden and pinned columns of each table, kept on this Mac (ANG-179). */
export const useColumnLayouts = create<ColumnLayoutsState>()(
  persist(
    (set) => ({
      layouts: {},
      save: (key, layout) =>
        set((state) => {
          // Re-added at the end, so the oldest entry is always the first one.
          const entries: [string, ColumnLayout][] = [
            ...Object.entries(state.layouts).filter(([saved]) => saved !== key),
            [key, layout],
          ];
          return { layouts: Object.fromEntries(entries.slice(-MAX_TABLES)) };
        }),
    }),
    {
      name: "angkordb.columnLayouts",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => {
        const layouts = (saved as { layouts?: unknown } | undefined)?.layouts;
        if (typeof layouts !== "object" || layouts === null) return current;
        return {
          ...current,
          layouts: Object.fromEntries(
            Object.entries(layouts).map(([key, value]) => [key, sanitizeLayout(value)]),
          ),
        };
      },
    },
  ),
);
