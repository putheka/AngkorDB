import type { ResultColumn } from "@/bindings";
import { textCells } from "../../lib/cutText.ts";

/** Which columns are shown, in what order and how wide. Kept per tab, by column name. */
export interface ColumnLayout {
  /** Every column name in display order. Names that no longer exist are ignored. */
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
  /** Kept at the left edge while the rest scrolls. */
  pinned: string[];
  /** Foreign keys that show the name of the row they point at beside the key. */
  named: string[];
}

export const EMPTY_LAYOUT: ColumnLayout = {
  order: [],
  hidden: [],
  widths: {},
  pinned: [],
  named: [],
};

export interface VisibleColumn {
  /** Position in the result's `columns`, and in each row. */
  index: number;
  column: ResultColumn;
}

/** The columns to draw: pinned ones, then the saved order, new columns last, hidden left out. */
export function visibleColumns(columns: ResultColumn[], layout: ColumnLayout): VisibleColumn[] {
  const all = columns.map((column, index) => ({ column, index }));
  const rank = new Map(layout.order.map((name, i) => [name, i]));
  const hidden = new Set(layout.hidden);
  const pinned = new Set(layout.pinned);
  return all
    .filter(({ column }) => !hidden.has(column.name))
    .sort((a, b) => {
      const side = Number(pinned.has(b.column.name)) - Number(pinned.has(a.column.name));
      if (side !== 0) return side;
      // Unknown names (new columns) sort after every saved one, in table order.
      const ra = rank.get(a.column.name) ?? layout.order.length + a.index;
      const rb = rank.get(b.column.name) ?? layout.order.length + b.index;
      return ra - rb;
    });
}

/** Every column name, in the order they would be shown if none were hidden. */
export function orderedNames(columns: ResultColumn[], layout: ColumnLayout): string[] {
  return visibleColumns(columns, { ...layout, hidden: [] }).map((v) => v.column.name);
}

/** The columns whose name or type holds every word of `query`; all of them when it is empty. */
export function matchColumns<T extends { name: string; typeName: string }>(
  columns: T[],
  query: string,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return columns;
  return columns.filter((column) => {
    const text = `${column.name} ${column.typeName}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * The columns to offer while someone types a name, best first: the exact name, names that start
 * with it, names that hold it, then the ones that only match by type. `userid` finds `user_id`.
 */
export function findColumns<T extends { name: string; typeName: string }>(
  columns: T[],
  query: string,
): T[] {
  const plain = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, "");
  const wanted = plain(query);
  if (wanted === "") return columns;
  const byWords = new Set(matchColumns(columns, query));
  const rank = (column: T): number => {
    const name = plain(column.name);
    if (name === wanted) return 0;
    if (name.startsWith(wanted)) return 1;
    if (name.includes(wanted)) return 2;
    return byWords.has(column) ? 3 : 4;
  };
  return columns
    .map((column) => ({ column, rank: rank(column) }))
    .filter((found) => found.rank < 4)
    .sort((a, b) => a.rank - b.rank)
    .map((found) => found.column);
}

/** Show or hide `names`, leaving every other column as it was. */
export function withHidden(layout: ColumnLayout, names: string[], hide: boolean): ColumnLayout {
  const changing = new Set(names);
  const rest = layout.hidden.filter((name) => !changing.has(name));
  return { ...layout, hidden: hide ? [...rest, ...names] : rest };
}

export function togglePinned(layout: ColumnLayout, name: string): ColumnLayout {
  const pinned = layout.pinned.includes(name)
    ? layout.pinned.filter((n) => n !== name)
    : [...layout.pinned, name];
  return { ...layout, pinned };
}

/** Wide enough for a key with a name beside it. */
const NAMED_WIDTH = 200;

/** Show the names of the rows a foreign key points at, or only the keys again. */
export function toggleNamed(layout: ColumnLayout, name: string): ColumnLayout {
  if (layout.named.includes(name)) {
    return { ...layout, named: layout.named.filter((n) => n !== name) };
  }
  const width = Math.max(layout.widths[name] ?? 0, NAMED_WIDTH);
  return {
    ...layout,
    named: [...layout.named, name],
    widths: { ...layout.widths, [name]: width },
  };
}

/** Room that stays free for scrolling however many columns are pinned. */
const SCROLL_ROOM = 240;

/** How many of the leading pinned columns can be held still in a grid this wide. */
export function frozenCount(pinnedWidths: number[], gridWidth: number): number {
  let used = 0;
  let count = 0;
  for (const width of pinnedWidths) {
    used += width;
    if (used > gridWidth - SCROLL_ROOM) break;
    count += 1;
  }
  return count;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** A layout read back from storage: anything odd in it is dropped. */
export function sanitizeLayout(value: unknown): ColumnLayout {
  const layout = isRecord(value) ? value : {};
  const widths: Record<string, number> = {};
  if (isRecord(layout["widths"])) {
    for (const [column, width] of Object.entries(layout["widths"])) {
      if (typeof width === "number" && Number.isFinite(width)) {
        widths[column] = Math.round(Math.min(Math.max(width, 20), 4000));
      }
    }
  }
  return {
    order: names(layout["order"]),
    hidden: names(layout["hidden"]),
    widths,
    pinned: names(layout["pinned"]),
    named: names(layout["named"]),
  };
}

/** Move `name` to where `target` is. The order of columns that are hidden is kept. */
export function moveColumn(names: string[], name: string, target: string): string[] {
  const from = names.indexOf(name);
  const to = names.indexOf(target);
  if (from === -1 || to === -1 || from === to) return names;
  const next = names.filter((n) => n !== name);
  next.splice(to, 0, name);
  return next;
}

// Postgres type OIDs that hold numbers: int8, int2, int4, oid, float4, float8, numeric.
const NUMERIC_OIDS = new Set([20, 21, 23, 26, 700, 701, 1700]);
export const isNumeric = (column: ResultColumn) => NUMERIC_OIDS.has(column.typeOid);
export const isBoolean = (column: ResultColumn) => column.typeOid === 16;
export const isJson = (column: ResultColumn) => column.typeOid === 114 || column.typeOid === 3802;

export const MIN_WIDTH = 60;
const MAX_AUTO_WIDTH = 320;
const SAMPLE_ROWS = 100;
const CHAR_WIDTH = 7.4;

/** A width that fits the title and what the first rows hold, within sane limits. */
export function autoWidth(column: ResultColumn, index: number, rows: (string | null)[][]): number {
  let longest = textCells(column.name) + 7; // room for the type, a key or link and the sort arrow
  for (const row of rows.slice(0, SAMPLE_ROWS)) {
    const text = row[index];
    longest = Math.max(
      longest,
      Math.min(text === null || text === undefined ? 4 : textCells(text.slice(0, 120)), 60),
    );
  }
  return Math.round(Math.min(Math.max(longest * CHAR_WIDTH + 28, 80), MAX_AUTO_WIDTH));
}
