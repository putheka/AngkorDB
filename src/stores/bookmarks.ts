import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { isAbout, type Bookmark, type TableRef } from "@/features/bookmarks/bookmark";
import { readBookmarks } from "@/features/bookmarks/readBookmarks";
import { useCurrentDatabase } from "@/stores/currentDatabase";

interface BookmarksState {
  /** Per connection and database, in the order they were made. */
  lists: Record<string, Bookmark[]>;
  /** Add one, or put it in the place of the one with its id. */
  save: (connectionId: string, bookmark: Bookmark) => void;
  /** Take one away, and return what puts it back where it was. */
  remove: (connectionId: string, id: string) => () => void;
  /** A table has another name now. */
  renamed: (connectionId: string, from: TableRef, to: TableRef) => void;
  renamedSchema: (connectionId: string, from: string, to: string) => void;
}

/** The database a connection is on now has bookmarks of its own. */
const keyOf = (connectionId: string) =>
  JSON.stringify([connectionId, useCurrentDatabase.getState().byConnection[connectionId] ?? ""]);

/** Filter, sort and columns of tables, kept under a name on this Mac (ANG-184). */
export const useBookmarkStore = create<BookmarksState>()(
  persist(
    (set, get) => {
      const change = (key: string, next: (list: Bookmark[]) => Bookmark[]) =>
        set((state) => ({ lists: { ...state.lists, [key]: next(state.lists[key] ?? []) } }));
      return {
        lists: {},
        save: (connectionId, bookmark) =>
          change(keyOf(connectionId), (list) =>
            list.some((b) => b.id === bookmark.id)
              ? list.map((b) => (b.id === bookmark.id ? bookmark : b))
              : [...list, bookmark],
          ),
        remove: (connectionId, id) => {
          const key = keyOf(connectionId);
          const list = get().lists[key] ?? [];
          const at = list.findIndex((b) => b.id === id);
          const removed = list[at];
          change(key, (now) => now.filter((b) => b.id !== id));
          return () => {
            if (removed) change(key, (now) => [...now.slice(0, at), removed, ...now.slice(at)]);
          };
        },
        renamed: (connectionId, from, to) =>
          change(keyOf(connectionId), (list) =>
            list.map((b) => (isAbout(b, from) ? { ...b, schema: to.schema, table: to.name } : b)),
          ),
        renamedSchema: (connectionId, from, to) =>
          change(keyOf(connectionId), (list) =>
            list.map((b) => (b.schema === from ? { ...b, schema: to } : b)),
          ),
      };
    },
    {
      name: "angkordb.bookmarks",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => ({
        ...current,
        lists: readBookmarks((saved as { lists?: unknown } | undefined)?.lists),
      }),
    },
  ),
);

const NONE: Bookmark[] = [];

/** The bookmarks of the database this connection is on. */
export function useBookmarks(connectionId: string | null): Bookmark[] {
  const database = useCurrentDatabase((s) =>
    connectionId === null ? undefined : s.byConnection[connectionId],
  );
  return useBookmarkStore((s) => s.lists[JSON.stringify([connectionId, database ?? ""])] ?? NONE);
}
