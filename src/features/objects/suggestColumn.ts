/**
 * What a column's name says about its type, and which names cause trouble (ANG-226). Pure
 * (unit-tested in Node).
 */
import type { ColumnTarget } from "../../bindings.ts";
import { quoteIdent } from "../../lib/sql.ts";

export interface KnownTable {
  schema: string;
  name: string;
  columns: readonly { name: string; typeName: string }[];
}

export interface Suggestion {
  typeName: string;
  /** The column that this one probably points at. Offered, never set by itself. */
  target: ColumnTarget | null;
}

/** `createdAt` and `Created At` as `created_at`. */
const snake = (name: string) =>
  name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .toLowerCase();

const BY_NAME: readonly [RegExp, string][] = [
  [/_at$|(^|_)timestamp$/, "timestamptz"],
  [/_on$|(^|_)date$|^(birthday|dob)$/, "date"],
  [/^(is|has|can|should)_|^(active|enabled|deleted|archived|verified|published)$/, "boolean"],
  [/(^|_)(price|amount|total|cost|balance|fee|salary)$/, "numeric(12,2)"],
  [/(^|_)(count|quantity|qty|position|age|year|stock)$/, "integer"],
  [/(^|_)(uuid|guid)$/, "uuid"],
  [/(^|_)(json|metadata|settings|payload|config|preferences)$/, "jsonb"],
  [/(^|_)ip(_address)?$/, "inet"],
  [/^duration$/, "interval"],
  [/^tags$/, "text[]"],
  [/^id$|_id$/, "bigint"],
];

/** `category` as the table names it: `category`, `categories`. */
const tableNames = (one: string) => [
  one,
  `${one}s`,
  `${one}es`,
  ...(one.endsWith("y") ? [`${one.slice(0, -1)}ies`] : []),
];

/** The type that the name asks for. `null`: it says nothing, and `text` is as good as any. */
export function suggestColumn(
  name: string,
  tables: readonly KnownTable[],
  schema: string,
): Suggestion | null {
  const key = snake(name);
  const one = /^(.+)_id$/.exec(key)?.[1];
  if (one) {
    const names = tableNames(one);
    const table = tables
      .filter((t) => names.includes(t.name.toLowerCase()))
      .sort((a, b) => Number(b.schema === schema) - Number(a.schema === schema))[0];
    const column = table?.columns.find((c) => c.name === "id" || c.name === key);
    if (table && column) {
      const target = { schema: table.schema, table: table.name, column: column.name };
      return { typeName: column.typeName, target };
    }
  }
  const typeName = BY_NAME.find(([pattern]) => pattern.test(key))?.[1];
  return typeName ? { typeName, target: null } : null;
}

/** A name that has to be written in quotes everywhere: why, and one that hasn't. */
export function quotingHint(name: string): { why: string; plain: string | null } | null {
  const text = name.trim();
  if (text === "" || quoteIdent(text) === text) return null;
  const plain = snake(text).replace(/^_+|_+$/g, "");
  if (plain === text) {
    return { why: `${text} is a word of SQL: every query has to quote it.`, plain: null };
  }
  const usable = plain !== "" && quoteIdent(plain) === plain;
  return {
    why: `Every query has to write it as ${quoteIdent(text)}.`,
    plain: usable ? plain : null,
  };
}
