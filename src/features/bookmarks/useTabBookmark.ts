import { useMemo } from "react";

import {
  isAbout,
  isChanged,
  missingColumns,
  prune,
  shownColumns,
  type Arrangement,
  type Bookmark,
} from "@/features/bookmarks/bookmark";
import { typeKind, type TypeKind } from "@/features/grid/columnHeader";
import { useTableView } from "@/features/grid/tableViews";
import { useTableColumns } from "@/features/grid/useTableData";
import { useTableLayout } from "@/features/grid/useTableLayout";
import { useBookmarks, useBookmarkStore } from "@/stores/bookmarks";
import type { TableTab } from "@/stores/tabs";

/** What a table tab shows now, the bookmark it is on, and how the two differ. */
export function useTabBookmark(connectionId: string, tab: TableTab) {
  const { view, update } = useTableView(tab.id);
  const { layout } = useTableLayout(connectionId, tab, view, update);
  const described = useTableColumns(connectionId, tab).data;
  const all = useBookmarks(connectionId);
  const { schema, name } = tab;

  const ofTable = useMemo(
    () => all.filter((b) => isAbout(b, { schema, name })),
    [all, schema, name],
  );
  const bookmark = ofTable.find((b) => b.id === view.bookmarkId) ?? null;
  const names = useMemo(() => described?.columns.map((c) => c.name) ?? [], [described]);
  const current: Arrangement = { filter: view.filter.applied, sort: view.sort, layout };
  const known = names.length > 0;

  const kindOf = (column: string): TypeKind => {
    const found = described?.columns.find((c) => c.name === column);
    return typeKind(found?.typeName ?? "", found?.typeOid);
  };
  /** What is on screen now, as a bookmark of this table. */
  const asBookmark = (id: string, title: string): Bookmark => ({
    ...prune(current, names),
    id,
    name: title.trim(),
    schema,
    table: name,
    objectKind: tab.objectKind,
    shown: shownColumns(names, layout),
  });

  return {
    bookmark,
    ofTable,
    names,
    current,
    kindOf,
    /** The columns are known: without them nothing can be kept or compared. */
    known,
    changed: bookmark !== null && known && isChanged(bookmark, current, names),
    missing: bookmark && known ? missingColumns(bookmark, names) : [],
    /** Keep what is on screen under a new name, and be on it. */
    saveNew: (title: string) => {
      const made = asBookmark(crypto.randomUUID(), title);
      useBookmarkStore.getState().save(connectionId, made);
      update({ bookmarkId: made.id, layout });
    },
    /** Keep what is on screen in the bookmark the tab is on. */
    saveChanges: () => {
      if (bookmark) {
        useBookmarkStore.getState().save(connectionId, asBookmark(bookmark.id, bookmark.name));
      }
    },
  };
}
