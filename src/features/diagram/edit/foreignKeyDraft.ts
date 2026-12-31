/**
 * Checks for a foreign key drawn between two columns of the diagram (ANG-111): the answer is
 * `null` when it can be queued, or the reason it can't. Pure; only type imports from aliases
 * (unit-tested in Node).
 */
import type { RefAction, SchemaDiagram } from "../../../bindings.ts";
import { foreignKeyKey } from "./diagramEdits.ts";

export interface KeyEnd {
  schema: string;
  table: string;
  column: string;
}

/** What `ON DELETE` and `ON UPDATE` can be, in the order the form lists them. */
export const REF_ACTIONS: { value: RefAction; label: string }[] = [
  { value: "noAction", label: "No action" },
  { value: "restrict", label: "Restrict" },
  { value: "cascade", label: "Cascade" },
  { value: "setNull", label: "Set NULL" },
  { value: "setDefault", label: "Set default" },
];

const FAMILIES = new Map<string, string>([
  ["smallint", "int"],
  ["integer", "int"],
  ["bigint", "int"],
  ["int2", "int"],
  ["int4", "int"],
  ["int8", "int"],
  ["int", "int"],
  ["text", "text"],
  ["varchar", "text"],
  ["character varying", "text"],
  ["char", "text"],
  ["character", "text"],
  ["bpchar", "text"],
  ["numeric", "numeric"],
  ["decimal", "numeric"],
  ["real", "float"],
  ["float4", "float"],
  ["double precision", "float"],
  ["float8", "float"],
  ["boolean", "bool"],
  ["bool", "bool"],
  ["date", "datetime"],
  ["timestamp", "datetime"],
  ["timestamp without time zone", "datetime"],
  ["timestamp with time zone", "datetime"],
  ["timestamptz", "datetime"],
]);

/** The kind of a type for comparing two columns: `varchar(20)` and `text` are both text. */
function family(type: string): string {
  const t = type.trim().toLowerCase().replace(/\s+/g, " ");
  const array = t.endsWith("[]");
  const base = t
    .replace(/(\[\])+$/, "")
    .replace(/\(.*\)/, "")
    .trim();
  const kind = FAMILIES.get(base) ?? base;
  return array ? `${kind}[]` : kind;
}

/** Whether Postgres can compare the two types, which a foreign key needs. */
export function typesCompatible(a: string, b: string): boolean {
  const x = family(a);
  const y = family(b);
  return x === y || (x === "int" && y === "numeric") || (x === "numeric" && y === "int");
}

const editable = (kind: string) => kind === "table" || kind === "partitionedTable";

/**
 * Why a foreign key from `from` to `to` can't be queued, or `null`. `diagram` is the diagram
 * with the pending changes applied; `dropped` holds the keys marked to be dropped.
 */
export function checkForeignKey(
  diagram: SchemaDiagram,
  from: KeyEnd,
  to: KeyEnd,
  dropped: ReadonlySet<string> = new Set(),
): string | null {
  if (from.schema !== diagram.schema) {
    return `${from.schema}.${from.table} is in another schema: its keys can't be changed here.`;
  }
  if (to.schema !== diagram.schema) {
    return `${to.schema}.${to.table} is in another schema: a key to it can't be checked here.`;
  }
  const owner = diagram.tables.find((t) => t.name === from.table);
  const target = diagram.tables.find((t) => t.name === to.table);
  if (!owner) return `There is no table ${from.table}.`;
  if (!target) return `There is no table ${to.table}.`;
  if (!editable(owner.kind)) return `${from.table} is not a table: it can't have a foreign key.`;
  if (!editable(target.kind)) return `${to.table} is not a table: a key can't point at it.`;
  const column = owner.columns.find((c) => c.name === from.column);
  const referenced = target.columns.find((c) => c.name === to.column);
  if (!column) return `${from.table} has no column ${from.column}.`;
  if (!referenced) return `${to.table} has no column ${to.column}.`;
  if (from.table === to.table && from.column === to.column) {
    return "A column can't point at itself.";
  }
  if (!referenced.unique) {
    return referenced.primaryKey
      ? `${to.table}.${to.column} is only part of a composite primary key: a key needs a column that is unique on its own.`
      : `${to.table}.${to.column} is not unique on its own: a foreign key needs a primary key or a unique constraint on just that column.`;
  }
  if (!typesCompatible(column.typeName, referenced.typeName)) {
    return `${from.table}.${from.column} is ${column.typeName} but ${to.table}.${to.column} is ${referenced.typeName}: PostgreSQL can't compare them.`;
  }
  const same = diagram.foreignKeys.find(
    (k) =>
      k.schema === from.schema &&
      k.table === from.table &&
      k.columns.length === 1 &&
      k.columns[0] === from.column &&
      k.targetSchema === to.schema &&
      k.targetTable === to.table &&
      k.targetColumns[0] === to.column,
  );
  // A key marked to be dropped can be drawn again (to change its actions, say): the old one goes,
  // the new one comes.
  if (same && !dropped.has(foreignKeyKey(same.table, same.name))) {
    return `${from.table}.${from.column} already points at ${to.table}.${to.column} (${same.name}).`;
  }
  return null;
}
