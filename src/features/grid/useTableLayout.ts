import { useCallback } from "react";

import { layoutKey, useColumnLayouts } from "@/features/grid/columnLayouts";
import type { ColumnLayout } from "@/features/grid/columns";
import type { TableView } from "@/features/grid/tableViews";
import { useBookmarks, useBookmarkStore } from "@/stores/bookmarks";
import type { TableTab } from "@/stores/tabs";

/**
 * The columns of a table tab. A table has its own order, widths and hidden columns, kept on this
 * Mac; on a bookmark they are the bookmark's, and changing them leaves the table's alone.
 */
export function useTableLayout(
  connectionId: string,
  tab: TableTab,
  view: TableView,
  update: (patch: Partial<TableView>) => void,
) {
  const bookmark = useBookmarks(connectionId).find((b) => b.id === view.bookmarkId);
  const key = layoutKey(connectionId, tab.schema, tab.name);
  // What was saved for this table wins over what the tab had.
  const own = useColumnLayouts((s) => s.layouts[key]);
  const saveOwn = useColumnLayouts((s) => s.save);
  const saveBookmark = useBookmarkStore((s) => s.save);
  const layout = bookmark ? view.layout : (own ?? view.layout);

  const onLayoutChange = useCallback(
    (next: ColumnLayout) => {
      update({ layout: next });
      if (!bookmark) {
        saveOwn(key, next);
      } else if (next.widths !== layout.widths) {
        // Not worth asking about: a bookmark keeps its widths as they are dragged.
        saveBookmark(connectionId, {
          ...bookmark,
          layout: { ...bookmark.layout, widths: next.widths },
        });
      }
    },
    [update, bookmark, layout.widths, saveOwn, saveBookmark, connectionId, key],
  );
  return { layout, onLayoutChange };
}
