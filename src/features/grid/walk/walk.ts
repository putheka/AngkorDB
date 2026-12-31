/**
 * Walking from row to row inside the details panel (ANG-208): the row of the grid, then each row
 * or list of rows that was gone to from there. Pure (unit-tested in Node).
 */
import type { IncomingForeignKey, RowIdentity } from "../../../bindings.ts";
import type { ForeignKeyGroup } from "../foreignKeys.ts";

export interface Stop {
  /** One row, or the rows of a table that point at the row before. */
  kind: "row" | "list";
  schema: string;
  table: string;
  /** All of them have to match. */
  conditions: { column: string; value: string }[];
}

type ValueOf = (column: string) => string | null;

function conditionsOf(pairs: readonly { from: string; to: string }[], valueOf: ValueOf) {
  const conditions: Stop["conditions"] = [];
  for (const { from, to } of pairs) {
    const value = valueOf(from);
    // A key with a NULL in it points at no row.
    if (value === null) return null;
    conditions.push({ column: to, value });
  }
  return conditions;
}

/** The row a foreign key points at. */
export function rowBehind(group: ForeignKeyGroup, valueOf: ValueOf): Stop | null {
  const pairs = group.pairs.map((p) => ({ from: p.column, to: p.target }));
  const conditions = conditionsOf(pairs, valueOf);
  return conditions && { kind: "row", schema: group.schema, table: group.table, conditions };
}

/** The rows of another table that point at this one. */
export function rowsPointingHere(fk: IncomingForeignKey, valueOf: ValueOf): Stop | null {
  const pairs = fk.columns.map((to, i) => ({ from: fk.referencedColumns[i] ?? "", to }));
  const conditions = conditionsOf(pairs, valueOf);
  return conditions && { kind: "list", schema: fk.schema, table: fk.table, conditions };
}

/** One row of a list, found by its key. `null` when the table has none. */
export function rowOfList(list: Stop, identity: RowIdentity, valueOf: ValueOf): Stop | null {
  if (!("columns" in identity)) return null;
  const conditions = conditionsOf(
    identity.columns.map((c) => ({ from: c, to: c })),
    valueOf,
  );
  return conditions && { kind: "row", schema: list.schema, table: list.table, conditions };
}

/**
 * The steps that were gone to from one row of the grid. Those after `depth` were left with Back:
 * they are kept to be seen sliding out, and dropped at the next step.
 */
export interface Walk {
  from: string;
  steps: readonly { id: number; stop: Stop }[];
  depth: number;
}

export const startWalk = (from: string): Walk => ({ from, steps: [], depth: 0 });

export function walkOn(walk: Walk, stop: Stop): Walk {
  const kept = walk.steps.slice(0, walk.depth);
  // Never the number of a step that was left: the new one has to come in, not turn into it.
  const id = Math.max(0, ...walk.steps.map((s) => s.id)) + 1;
  return { ...walk, steps: [...kept, { id, stop }], depth: kept.length + 1 };
}

/** Back to a step; 0 is the row of the grid. */
export const walkBack = (walk: Walk, depth: number): Walk => ({
  ...walk,
  depth: Math.max(0, Math.min(depth, walk.depth)),
});

/** `user 42` in the path: the table and what the row is found by. A list is only its table. */
export function stopName({ kind, schema, table, conditions }: Stop, home: string): string {
  const name = schema === home ? table : `${schema}.${table}`;
  return kind === "list" ? name : `${name} ${conditions.map((c) => c.value).join(", ")}`;
}

/** `3 rows`, `1,000+ rows`; `many rows` when counting took too long. */
export function countWords(found: { count: number; capped: boolean; timedOut: boolean }): string {
  if (found.timedOut) return "many rows";
  const number = found.count.toLocaleString("en-US");
  return `${number}${found.capped ? "+" : ""} ${found.count === 1 && !found.capped ? "row" : "rows"}`;
}
