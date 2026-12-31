/** Bookmarks read back from storage. Pure; no alias imports (unit-tested in Node). */
import { sanitizeLayout } from "../grid/columns.ts";
import { isObjectKind, readFilter, readSort } from "../workspace/snapshot.ts";
import type { Bookmark } from "./bookmark.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";

function readBookmark(value: unknown): Bookmark | null {
  if (!isRecord(value)) return null;
  const { id, name, schema, table, objectKind, shown } = value;
  if (!isName(id) || !isName(name) || !isName(schema) || !isName(table)) return null;
  if (!isObjectKind(objectKind)) return null;
  return {
    id,
    name,
    schema,
    table,
    objectKind,
    filter: readFilter({ applied: value["filter"] }).applied,
    sort: readSort(value["sort"]),
    layout: sanitizeLayout(value["layout"]),
    shown: Array.isArray(shown) ? shown.filter(isName) : [],
  };
}

/** Per connection and database; what can't be read is dropped, the rest stays. */
export function readBookmarks(value: unknown): Record<string, Bookmark[]> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([key, list]) => [
      key,
      Array.isArray(list) ? list.flatMap((entry: unknown) => readBookmark(entry) ?? []) : [],
    ]),
  );
}
