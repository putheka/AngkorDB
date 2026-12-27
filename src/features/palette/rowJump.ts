/**
 * `users 42` and `users email=ana@example.com` in the command field (ANG-161). Pure; no alias
 * imports (unit-tested in Node). The values only ever reach the database as typed parameters of
 * a filter, never as SQL text.
 */
import type { Filter } from "../../bindings.ts";

export interface RowJump {
  /** `null` when the table was written without one. */
  schema: string | null;
  table: string;
  /** What follows the table's name: the key, or `column=value` pairs. */
  rest: string;
}

/** `table rest` or `schema.table rest`; `null` while there is nothing after the name. */
export function parseRowJump(query: string): RowJump | null {
  const match = /^\s*(?:([^\s.=]+)\.)?([^\s.=]+)\s+(\S[\s\S]*?)\s*$/.exec(query);
  if (!match) return null;
  const [, schema, table = "", rest = ""] = match;
  return { schema: schema ?? null, table, rest };
}

/** `"Ana Lee"` and `'Ana Lee'` without the quotes; anything else as it is. */
function unquote(text: string): string {
  const quote = text.charAt(0);
  const quoted = text.length > 1 && (quote === '"' || quote === "'") && text.endsWith(quote);
  return quoted ? text.slice(1, -1) : text;
}

/** The column called `name`: exactly, else ignoring case when only one fits. */
function columnNamed(name: string, columns: readonly string[]): string | null {
  if (columns.includes(name)) return name;
  const loose = columns.filter((c) => c.toLowerCase() === name.toLowerCase());
  return loose.length === 1 ? (loose[0] ?? null) : null;
}

const equals = (column: string, value: string): Filter => ({
  column,
  op: "eq",
  values: [value],
});

export type RowFilters = { filters: Filter[] } | { error: string };

/** What `rest` asks for in a table with these columns, keyed by `keyColumns`. */
export function rowFilters(
  table: string,
  rest: string,
  columns: readonly string[],
  keyColumns: readonly string[],
): RowFilters {
  // `column=value`, but only when what is before the `=` really is a column: a text key may
  // itself hold an `=`.
  const first = /^([^\s=,]+)\s*=/.exec(rest)?.[1];
  if (first !== undefined && columnNamed(first, columns) !== null) {
    const filters: Filter[] = [];
    // Split only at commas that start another pair, so a value may hold commas.
    for (const part of rest.split(/,(?=\s*[^\s=,]+\s*=)/)) {
      const [, name = "", value = ""] = /^\s*([^\s=]+)\s*=\s*([\s\S]*?)\s*$/.exec(part) ?? [];
      const column = columnNamed(name, columns);
      if (column === null) return { error: `${table} has no column “${name}”.` };
      filters.push(equals(column, unquote(value)));
    }
    return { filters };
  }

  if (keyColumns.length === 0) {
    return { error: `${table} has no primary key. Write column=value.` };
  }
  const [only] = keyColumns;
  if (keyColumns.length === 1 && only !== undefined) {
    return { filters: [equals(only, unquote(rest))] };
  }
  const values = rest.split(/[\s,]+/).filter((v) => v !== "");
  if (values.length !== keyColumns.length) {
    return {
      error: `${table} needs ${keyColumns.length} values: ${keyColumns.join(", ")}.`,
    };
  }
  return { filters: keyColumns.map((column, i) => equals(column, unquote(values[i] ?? ""))) };
}
