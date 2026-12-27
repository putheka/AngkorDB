import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { sanitizePins, type PinnedTable } from "@/features/sidebar/pinList";
import { useCurrentDatabase } from "@/stores/currentDatabase";

interface PinsState {
  /** Per connection and database. */
  lists: Record<string, PinnedTable[]>;
  set: (key: string, pins: PinnedTable[]) => void;
}

const useStore = create<PinsState>()(
  persist(
    (set) => ({
      lists: {},
      set: (key, pins) => set((state) => ({ lists: { ...state.lists, [key]: pins } })),
    }),
    {
      name: "angkordb.pinnedTables",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => {
        const lists = (saved as { lists?: unknown } | undefined)?.lists;
        if (typeof lists !== "object" || lists === null) return current;
        return {
          ...current,
          lists: Object.fromEntries(
            Object.entries(lists).map(([key, pins]) => [key, sanitizePins(pins)]),
          ),
        };
      },
    },
  ),
);

const NONE: PinnedTable[] = [];

/** The pinned tables of the database this connection is on, and how to change them. */
export function usePins(connectionId: string) {
  const database = useCurrentDatabase((s) => s.byConnection[connectionId]) ?? "";
  const key = JSON.stringify([connectionId, database]);
  const pins = useStore((s) => s.lists[key]) ?? NONE;
  const save = useStore((s) => s.set);
  return { pins, setPins: (next: PinnedTable[]) => save(key, next) };
}
