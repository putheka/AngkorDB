/** What to show of the row a foreign key points at. Pure (unit-tested in Node). */
import type { ColumnInfo, ResultColumn } from "../../../bindings.ts";
import { nameColumns, rowTitle } from "../detail/rowTitle.ts";
import { cutText } from "../../../lib/cutText.ts";

/** How many of its fields the card has room for. */
const FIELDS = 6;
const LONGEST = 120;

export interface LinkedField {
  column: string;
  typeName: string;
  /** `null` is NULL. */
  value: string | null;
}

export interface LinkedRow {
  /** What the row is called, if it has a name. */
  title: string | null;
  fields: LinkedField[];
  /** Columns that are left out. */
  more: number;
}

// json, jsonb, bytea: nothing to read at a glance.
const BULKY = new Set([17, 114, 3802]);

/** The name of the row and its first fields: those with a value before the empty ones. */
export function linkedRow(
  columns: readonly ResultColumn[],
  row: readonly (string | null)[],
  keys: readonly string[],
): LinkedRow {
  const valueOf = (name: string) => row[columns.findIndex((c) => c.name === name)] ?? null;
  const title = rowTitle([...columns], valueOf, "") || null;
  const named = title === null ? undefined : nameColumns(columns).find((c) => valueOf(c)?.trim());
  const rest = columns
    .map((c, i) => ({ ...c, value: row[i] ?? null }))
    .filter((c) => !keys.includes(c.name) && c.name !== named);
  const readable = rest.filter((c) => !BULKY.has(c.typeOid) && c.value !== null && c.value !== "");
  const shown = new Set(readable.slice(0, FIELDS).map((c) => c.name));
  for (const c of rest) {
    if (shown.size >= FIELDS) break;
    if (!BULKY.has(c.typeOid)) shown.add(c.name);
  }
  return {
    title,
    fields: rest
      .filter((c) => shown.has(c.name))
      .map(({ name, typeName, value }) => ({
        column: name,
        typeName,
        value: value === null ? null : cutText(value, LONGEST),
      })),
    more: rest.length - shown.size,
  };
}

// char, name, text, bpchar, varchar.
const TEXT = new Set([18, 19, 25, 1042, 1043]);

/** The column that says what a row is called, else the first text of it. `null` without any. */
export function nameColumnOf(columns: readonly ColumnInfo[], keys: readonly string[]) {
  const others = columns.filter((c) => !keys.includes(c.name));
  return nameColumns(others)[0] ?? others.find((c) => TEXT.has(c.typeOid))?.name ?? null;
}

/** The different keys on a page, always in the same order. */
export function keysOf(rows: readonly (readonly (string | null)[])[], column: number): string[] {
  const keys = new Set<string>();
  for (const row of rows) {
    const key = row[column];
    if (key !== null && key !== undefined) keys.add(key);
  }
  return [...keys].sort();
}
