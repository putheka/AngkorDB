/** What the row under the cursor of the search is about. Pure (unit-tested in Node). */
import type { ConnectionConfig, DbObject, SavedQuery } from "../../bindings.ts";
import { cutText } from "../../lib/cutText.ts";

export type Subject =
  | {
      kind: "table";
      object: DbObject;
      /** The row stands for this column of it. */
      column: string | null;
    }
  | { kind: "query"; query: SavedQuery }
  | { kind: "connection"; connection: ConnectionConfig };

export interface Known {
  objects: readonly DbObject[];
  queries: readonly SavedQuery[];
  connections: readonly ConnectionConfig[];
}

const WITH_COLUMNS = new Set<DbObject["kind"]>([
  "table",
  "partitionedTable",
  "foreignTable",
  "view",
  "materializedView",
]);

/** `value`: as the rows of the results have it. `null`: there is nothing more to say about it. */
export function subjectOf(value: string, { objects, queries, connections }: Known): Subject | null {
  const at = value.indexOf(":");
  const group = value.slice(0, at);
  const rest = value.slice(at + 1);
  const table = (is: (o: DbObject) => boolean, column: string | null = null): Subject | null => {
    const object = objects.find((o) => WITH_COLUMNS.has(o.kind) && is(o));
    return object ? { kind: "table", object, column } : null;
  };

  switch (group) {
    case "query": {
      const query = queries.find((q) => String(q.id) === rest);
      return query ? { kind: "query", query } : null;
    }
    case "connection": {
      const connection = connections.find((c) => c.id === rest);
      return connection ? { kind: "connection", connection } : null;
    }
    case "row":
      return table((o) => String(o.oid) === rest);
    case "tab":
      return table((o) => rest === `table:${o.schema}.${o.name}`);
    case "column": {
      // Names can have dots of their own: the longest table that fits is the one.
      const start = (o: DbObject) => `${o.schema}.${o.name}.`;
      const owner = objects
        .filter((o) => WITH_COLUMNS.has(o.kind) && rest.startsWith(start(o)))
        .sort((a, b) => start(b).length - start(a).length)[0];
      return owner
        ? { kind: "table", object: owner, column: rest.slice(start(owner).length) }
        : null;
    }
    default:
      // `recent:table:16422`. A function can have the number of a table, so the kind counts.
      return table((o) => rest === `${o.kind}:${o.oid}`);
  }
}

/** The table, view, function, … a row of the results stands for, with everything it can do. */
export function objectOf(value: string, objects: readonly DbObject[]): DbObject | null {
  const subject = subjectOf(value, { objects, queries: [], connections: [] });
  if (subject?.kind === "table") return subject.object;
  const rest = value.slice(value.indexOf(":") + 1);
  return objects.find((o) => rest === `${o.kind}:${o.oid}`) ?? null;
}

/** More than fits the preview; colouring a script of megabytes would hold up the search. */
const SQL_SHOWN = 4000;

export const previewSql = (sql: string): string => cutText(sql, SQL_SHOWN);
