/**
 * Finding text in the rows that are loaded: what is on screen or was, not what the table holds.
 * Pure (unit-tested in Node).
 */
import type { CellValue } from "../../../bindings.ts";

export interface FindSource {
  /** `shownAs`: how a value is written in the grid, where that is not the value itself. */
  columns: readonly { name: string; shownAs?: (value: string) => string }[];
  rows: readonly (readonly (string | null)[])[];
  /** The number of the first of these rows, when those above it are not loaded. */
  start?: number;
  /** Rows to be inserted; the grid shows them above the others. */
  newRows: readonly { values: Readonly<Record<string, CellValue>> }[];
  /** Staged values, as `"row:column"`. */
  overrides: ReadonlyMap<string, CellValue>;
  /** The columns on screen from left to right, as indexes into `columns`. */
  shown: readonly number[];
}

export interface Match {
  /** Counted as the grid does: new rows first. */
  row: number;
  /** Where the column stands on screen. */
  col: number;
  /** Which column it is. */
  column: number;
  /** Only the way it is written has the text, not the value: the server would not find it. */
  written?: true;
}

export interface Found {
  /** Row by row, each from left to right. */
  matches: Match[];
  /** Columns that are not shown and have some too. */
  hidden: { column: string; count: number }[];
}

/** What is typed, as it is compared: upper and lower case are the same. */
export const needleOf = (query: string): string => query.toLowerCase();

/**
 * Look through every cell, a row at a time: it stops after each, so whoever runs it can let the
 * window breathe in between.
 */
export function* search(source: FindSource, needle: string): Generator<undefined, Found> {
  const { columns, rows, newRows, overrides, shown, start = 0 } = source;
  const matches: Match[] = [];
  const counts = new Map<number, number>();
  if (needle === "") return { matches, hidden: [] };

  const positions = new Map(shown.map((column, col) => [column, col]));
  const order = [
    ...shown.map((column, col) => ({ column, col })),
    ...columns.flatMap((_, column) => (positions.has(column) ? [] : [{ column, col: -1 }])),
  ];
  const where = (column: number, text: string | null): "value" | "written" | null => {
    if (text === null) return null;
    if (text.toLowerCase().includes(needle)) return "value";
    const written = columns[column]?.shownAs?.(text);
    return written !== undefined && written !== text && written.toLowerCase().includes(needle)
      ? "written"
      : null;
  };
  const textOf = (value: CellValue | undefined) => (value?.kind === "value" ? value.text : null);

  for (let row = 0; row < newRows.length + rows.length; row++) {
    const created = newRows[row];
    const at = row - newRows.length;
    for (const { column, col } of order) {
      const staged = created
        ? created.values[columns[column]?.name ?? ""]
        : overrides.size > 0
          ? overrides.get(`${start + at}:${column}`)
          : undefined;
      const text = staged || created ? textOf(staged) : (rows[at]?.[column] ?? null);
      const found = where(column, text);
      if (found === null) continue;
      if (col === -1) counts.set(column, (counts.get(column) ?? 0) + 1);
      else
        matches.push({
          row: created ? row : start + row,
          col,
          column,
          ...(found === "written" && { written: true }),
        });
    }
    yield;
  }
  return {
    matches,
    hidden: [...counts].map(([column, count]) => ({ column: columns[column]?.name ?? "", count })),
  };
}

export interface Place {
  row: number;
  col: number;
}

const before = (a: Place, b: Place) => a.row < b.row || (a.row === b.row && a.col < b.col);

/** The first match at `from` or after it; from the end it goes on at the top. -1 without any. */
export function firstFrom(matches: readonly Match[], from: Place | null): number {
  if (matches.length === 0) return -1;
  const at = from ? matches.findIndex((m) => !before(m, from)) : 0;
  return at === -1 ? 0 : at;
}

/** The next match after `from`, or the one before it, around the end. -1 without any. */
export function step(matches: readonly Match[], from: Place | null, by: 1 | -1): number {
  if (matches.length === 0) return -1;
  if (!from) return by === 1 ? 0 : matches.length - 1;
  if (by === 1) {
    const at = matches.findIndex((m) => before(from, m));
    return at === -1 ? 0 : at;
  }
  // The one before the first that is not before it, or, with none after it, the last.
  const after = matches.findIndex((m) => !before(m, from));
  return after > 0 ? after - 1 : matches.length - 1;
}

/** The text as a pattern for `ILIKE`: `%` and `_` in it are only themselves. */
export const likePattern = (query: string): string => `%${query.replace(/[\\%_]/g, "\\$&")}%`;
