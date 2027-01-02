import type { ObjectKind } from "@/bindings";
import type { Tab } from "@/stores/tabs";

export interface TabPath {
  schema: string | null;
  object: { name: string; kind: ObjectKind } | null;
}

/**
 * Where a tab is, below its database. A query, the activity or a notebook is about the whole
 * database. With no tab it is the schema that is browsed, so a table can be picked from there.
 */
export function pathOf(tab: Tab | undefined, browsed: string | null): TabPath {
  switch (tab?.kind) {
    case undefined:
      return { schema: browsed, object: null };
    case "table":
      return { schema: tab.schema, object: { name: tab.name, kind: tab.objectKind } };
    case "diagram":
    case "search":
      return { schema: tab.schema, object: null };
    default:
      return { schema: null, object: null };
  }
}
