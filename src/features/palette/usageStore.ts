import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { useDatabaseRecents } from "@/features/palette/databaseRecents";
import { useRecents } from "@/features/palette/recents";
import { noteUse, readUses, type Use } from "@/features/palette/usage";

interface UsageState {
  /** Per connection: what was chosen in the search. It stays on this Mac. */
  byConnection: Record<string, Use[]>;
  note: (connectionId: string, id: string) => void;
}

export const useUsage = create<UsageState>()(
  persist(
    (set) => ({
      byConnection: {},
      note: (connectionId, id) =>
        set(({ byConnection }) => ({
          byConnection: {
            ...byConnection,
            [connectionId]: noteUse(byConnection[connectionId] ?? [], id, Date.now()),
          },
        })),
    }),
    {
      name: "angkordb.searchUsage",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ byConnection }) => ({ byConnection }),
      merge: (saved, current) => ({ ...current, byConnection: readUses(saved) }),
    },
  ),
);

/** Everything the search remembers, for every connection. */
export function clearSearchHistory() {
  useUsage.setState({ byConnection: {} });
  useRecents.setState({ byConnection: {} });
  useDatabaseRecents.setState({ byConnection: {} });
}
