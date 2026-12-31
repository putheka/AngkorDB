import {
  prune,
  toSql,
  type Arrangement,
  type Bookmark,
  type TableRef,
} from "@/features/bookmarks/bookmark";
import { EMPTY_LAYOUT } from "@/features/grid/columns";
import { EMPTY_FILTER, settle } from "@/features/grid/filters";
import { useTableViews } from "@/features/grid/tableViews";
import { rememberBeforeChanging } from "@/features/navigation/navigation";
import { openQueryWith } from "@/features/palette/openObject";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";
import { queryClient } from "@/lib/queryClient";
import { useBookmarkStore } from "@/stores/bookmarks";
import { useBrowserStore } from "@/stores/browser";
import { useGeneral } from "@/stores/general";
import { useLayoutStore } from "@/stores/layout";
import { useSessionStore } from "@/stores/session";
import { tableTabId, useTabsStore } from "@/stores/tabs";

/** The table as it is now, not as it was read before: a column may be gone since. */
const describe = (connectionId: string, { schema, name }: TableRef) =>
  queryClient.fetchQuery({
    queryKey: ["schema", connectionId, "describe", schema, name],
    queryFn: () => commands.describeTable(connectionId, schema, name),
    staleTime: 0,
  });

/** Runs `then` with the table's columns, unless another connection came to the front meanwhile. */
function withColumns(
  connectionId: string,
  bookmark: Bookmark,
  then: (names: string[]) => void,
): void {
  describe(connectionId, { schema: bookmark.schema, name: bookmark.table }).then(
    (table) => {
      if (useSessionStore.getState().activeConnectionId !== connectionId) return;
      then(table.columns.map((c) => c.name));
    },
    (error: unknown) =>
      notify(`${bookmark.name} did not open`, {
        description: errorMessage(error),
        failed: true,
        id: "bookmark",
      }),
  );
}

/**
 * Show a bookmark in its table's tab. What it says about columns that are gone is left out (the
 * table says so); Back returns to what the tab showed before.
 */
export function openBookmark(connectionId: string, bookmark: Bookmark): void {
  withColumns(connectionId, bookmark, (names) => {
    const { schema, table: name, objectKind: kind, id } = bookmark;
    const { filter, sort, layout } = prune(bookmark, names);
    const tabId = tableTabId(schema, name);
    rememberBeforeChanging(tabId);
    useBrowserStore.getState().setSchema(schema);
    useTabsStore.getState().openTable({ schema, name, kind }, true);
    useTableViews.getState().update(tabId, {
      bookmarkId: id,
      mode: "data",
      page: 0,
      sort,
      layout,
      filter: settle({
        ...EMPTY_FILTER,
        open: filter.filters.length > 0 || filter.rawWhere !== null,
        applied: filter,
      }),
    });
    useLayoutStore.getState().closeDrawer();
  });
}

/** The whole table again, with its own columns. */
export function leaveBookmark({ schema, name }: TableRef): void {
  const tabId = tableTabId(schema, name);
  rememberBeforeChanging(tabId);
  useTableViews.getState().update(tabId, {
    bookmarkId: null,
    page: 0,
    sort: [],
    filter: EMPTY_FILTER,
    layout: EMPTY_LAYOUT,
  });
}

/** Whether the table's tab is on a bookmark now. */
export const onBookmark = ({ schema, name }: TableRef): boolean =>
  (useTableViews.getState().views[tableTabId(schema, name)]?.bookmarkId ?? null) !== null;

export function deleteBookmark(connectionId: string, { id, name }: Bookmark): void {
  const undo = useBookmarkStore.getState().remove(connectionId, id);
  notify(`Deleted ${name}`, { id: "bookmark", action: { label: "Undo", onClick: undo } });
}

export const openArrangementAsSql = (
  table: TableRef,
  arrangement: Arrangement,
  names: readonly string[],
) => openQueryWith(toSql(table, arrangement, names, useGeneral.getState().pageSize));

export const openBookmarkAsSql = (connectionId: string, bookmark: Bookmark): void =>
  withColumns(connectionId, bookmark, (names) =>
    openArrangementAsSql({ schema: bookmark.schema, name: bookmark.table }, bookmark, names),
  );
