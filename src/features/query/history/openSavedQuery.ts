import type { SavedQuery } from "@/bindings";
import { versionOf } from "@/features/query/history/savedOrigin";
import { useQueryViews } from "@/features/query/queryViews";
import { useTabsStore } from "@/stores/tabs";

/**
 * Open SQL in a new query tab. Given a saved query the tab belongs to it: it has its name, and ⌘S
 * writes it back.
 */
export function openSavedQuery(query: string | SavedQuery) {
  const sql = typeof query === "string" ? query : query.sql;
  useTabsStore
    .getState()
    .newQuery(
      typeof query === "string"
        ? undefined
        : { id: query.id, name: query.name, version: versionOf(sql) },
    );
  const tabId = useTabsStore.getState().activeId;
  if (tabId) {
    useQueryViews
      .getState()
      .update(tabId, { text: sql, selection: { anchor: sql.length, head: sql.length } });
  }
}
