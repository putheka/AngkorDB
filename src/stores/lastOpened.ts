import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { OpenedAt } from "@/features/connections/connectionList";

interface LastOpenedState {
  openedAt: OpenedAt;
  opened: (connectionId: string) => void;
}

/** Stored values that are not times are dropped. */
function readTimes(saved: unknown): OpenedAt {
  const times =
    typeof saved === "object" && saved !== null && "openedAt" in saved ? saved.openedAt : null;
  if (typeof times !== "object" || times === null) return {};
  return Object.fromEntries(
    Object.entries(times).filter((e): e is [string, number] => Number.isFinite(e[1])),
  );
}

/** When each connection was last opened, kept on this Mac. */
export const useLastOpened = create<LastOpenedState>()(
  persist(
    (set) => ({
      openedAt: {},
      opened: (id) => set((s) => ({ openedAt: { ...s.openedAt, [id]: Date.now() } })),
    }),
    {
      name: "angkordb.lastOpened",
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => ({ ...current, openedAt: readTimes(saved) }),
    },
  ),
);
