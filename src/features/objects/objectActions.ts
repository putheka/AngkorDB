/**
 * What can be done with a table, view, function, sequence or type. The one list behind the
 * right-click menu of the explorer and the actions in the search. Pure (unit-tested in Node).
 */
import type { DbObject, ObjectKind } from "../../bindings.ts";
import { isOpenable } from "../sidebar/treeRows.ts";

export type ObjectActionId =
  | "open"
  | "beside"
  | "pin"
  | "structure"
  | "diagram"
  | "compare"
  | "query"
  | "definition"
  | "details"
  | "copyName"
  | "copyFullName"
  | "refresh"
  | "export"
  | "import"
  | "generate"
  | "rename"
  | "truncate"
  | "drop";

export interface ObjectActionItem {
  id: ObjectActionId;
  /** Three dots at the end: it asks something before it does anything. */
  label: string;
  /** Below the line: it is about the rows, or changes the object itself. */
  below: boolean;
  destructive: boolean;
}

const TABLES: ObjectKind[] = ["table", "partitionedTable"];
/** What can be written to a file: anything with rows. */
const EXPORTABLE: ObjectKind[] = [...TABLES, "foreignTable", "view", "materializedView"];
const RENAMEABLE = EXPORTABLE;
const ROUTINES: ObjectKind[] = ["function", "procedure"];
const VIEWS: ObjectKind[] = ["view", "materializedView"];

export function actionsFor(
  { kind }: Pick<DbObject, "kind">,
  {
    writable,
    pinned,
    besideTab = false,
  }: {
    /** The connection allows writes: without, the actions that write are left out. */
    writable: boolean;
    /** It is at the top of the sidebar. */
    pinned: boolean;
    /** A tab is open, and there is room for another beside it. */
    besideTab?: boolean;
  },
): ObjectActionItem[] {
  const openable = isOpenable(kind);
  const table = TABLES.includes(kind);
  const list: [ObjectActionId, string, boolean][] = [
    ["open", "Open in new tab", openable],
    ["beside", "Open beside", openable && besideTab],
    ["pin", pinned ? "Unpin from the explorer" : "Pin to the explorer", openable],
    ["structure", "Open structure", openable],
    ["diagram", "Show in diagram", openable],
    ["query", "New query from it", true],
    ["compare", "Compare data…", table],
    ["definition", "Open source in a query tab", ROUTINES.includes(kind)],
    ["definition", "Edit definition in a query tab", VIEWS.includes(kind)],
    ["refresh", "Refresh…", writable && kind === "materializedView"],
    ["details", "Sequence…", kind === "sequence"],
    ["details", "Values…", kind === "enumType"],
    ["copyName", "Copy name", true],
    ["copyFullName", "Copy as schema.name", true],
  ];
  const below: [ObjectActionId, string, boolean][] = [
    ["export", "Export…", EXPORTABLE.includes(kind)],
    ["import", "Import…", writable && table],
    ["generate", "Generate rows…", writable && table],
    ["rename", "Rename…", writable && RENAMEABLE.includes(kind)],
    ["truncate", "Truncate…", writable && table],
    ["drop", "Drop…", writable && RENAMEABLE.includes(kind)],
  ];
  const items = (from: typeof list, isBelow: boolean) =>
    from
      .filter(([, , there]) => there)
      .map(([id, label]) => ({ id, label, below: isBelow, destructive: id === "drop" }));
  return [...items(list, false), ...items(below, true)];
}
