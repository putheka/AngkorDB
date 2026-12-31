import type { DbObject, Filter } from "@/bindings";
import { EMPTY_FILTER, newDraft } from "@/features/grid/filters";
import { useRowFocus } from "@/features/grid/rowFocus";
import { useTableViews } from "@/features/grid/tableViews";
import { rowFilters } from "@/features/palette/rowJump";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";
import { useLayoutStore } from "@/stores/layout";
import { tableTabId, useTabsStore } from "@/stores/tabs";

/** The row's table opened, filtered to it, selected, with its details showing. */
function show(object: DbObject, filters: Filter[]): void {
  const { schema, name, kind } = object;
  useTabsStore.getState().openTable({ schema, name, kind }, true);
  const tabId = tableTabId(schema, name);
  useTableViews.getState().update(tabId, {
    mode: "data",
    page: 0,
    bookmarkId: null,
    filter: {
      ...EMPTY_FILTER,
      open: true,
      drafts: filters.map((f) => newDraft(f.column, f.op, f.values)),
      applied: { filters, rawWhere: null },
    },
  });
  if (!useLayoutStore.getState().detailOpen) useLayoutStore.getState().toggleDetail();
  useRowFocus.getState().request(tabId);
}

/**
 * Finds the row `rest` names in `object`, and returns how to show it, or why there is nothing to
 * show. Nothing changes on screen until the returned function is called.
 */
export async function findRow(
  connectionId: string,
  object: DbObject,
  rest: string,
): Promise<{ open: () => void } | { error: string }> {
  const { schema, name } = object;
  const table = await queryClient.fetchQuery({
    queryKey: ["schema", connectionId, "describe", schema, name],
    queryFn: () => commands.describeTable(connectionId, schema, name),
  });
  const { identity } = table;
  const key =
    identity.kind === "primaryKey" || identity.kind === "uniqueIndex" ? identity.columns : [];
  const wanted = rowFilters(
    name,
    rest,
    table.columns.map((c) => c.name),
    key,
  );
  if ("error" in wanted) return wanted;
  const { count, timedOut } = await commands.countMatching(
    connectionId,
    schema,
    name,
    wanted.filters,
    1,
  );
  if (count === 0 && !timedOut) {
    const what = wanted.filters.map((f) => `${f.column} ${f.values[0] ?? ""}`).join(", ");
    return { error: `No row with ${what} in ${name}.` };
  }
  return { open: () => show(object, wanted.filters) };
}
