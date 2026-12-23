import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  dropRecent,
  pushRecent,
  readRecents,
  type RecentNotebook,
} from "@/features/notebook/notebookRecents";

interface RecentNotebooksState {
  list: RecentNotebook[];
  /** A notebook was opened or saved. */
  add: (path: string, title: string) => void;
  /** A notebook that is not there any more. */
  forget: (path: string) => void;
}

export const useRecentNotebooks = create<RecentNotebooksState>()(
  persist(
    (set) => ({
      list: [],
      add: (path, title) =>
        set((state) => ({
          list: pushRecent(state.list, { path, title, at: new Date().toISOString() }),
        })),
      forget: (path) => set((state) => ({ list: dropRecent(state.list, path) })),
    }),
    {
      name: "angkordb.recentNotebooks",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ list }) => ({ list }),
      merge: (saved, current) => ({
        ...current,
        list: readRecents(
          typeof saved === "object" && saved !== null && "list" in saved ? saved.list : [],
        ),
      }),
    },
  ),
);
