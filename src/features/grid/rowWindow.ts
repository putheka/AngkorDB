/**
 * Which rows of a table are held while it is scrolled: one stretch around what is on screen, that
 * grows ahead of the scroll and lets go of what is far away. Row numbers count from the first row
 * of the table. Pure (unit-tested in Node).
 */
import type { RowAnchor, RowPage } from "../../bindings.ts";

/** Rows read at a time. A stretch starts at a multiple of it. */
export const CHUNK = 500;
/** Rows held at most: what keeps the memory flat. */
export const MOST_ROWS = 5000;

export interface RowWindow extends RowPage {
  /** The number of its first row. */
  start: number;
  /** How many rows there are, once the last one was seen. */
  total: number | null;
  /** Goes up when the same rows are read again, not when others are added. */
  reads: number;
  /** How long the last read took, in ms. */
  ms: number;
}

/** Rows from `from` up to and without `to`. */
export interface Stretch {
  from: number;
  to: number;
}

/** A read: `limit` rows from row `start` on. */
export interface Read {
  kind: "down" | "up" | "jump";
  start: number;
  limit: number;
}

export const endOf = (w: Pick<RowWindow, "start" | "rows">): number => w.start + w.rows.length;

const atEnd = (w: RowWindow) => w.total !== null && endOf(w) >= w.total;

const chunks = (rows: number) => Math.ceil(rows / CHUNK) * CHUNK;

/** What to read next so that `wanted` and a chunk around it are there; `null` when they are. */
export function nextRead(w: RowWindow, wanted: Stretch): Read | null {
  const { from } = wanted;
  const to = Math.min(wanted.to, from + MOST_ROWS - 2 * CHUNK);
  const end = endOf(w);
  const near = from <= end + CHUNK && to >= w.start - CHUNK;
  if (!near) {
    const start = Math.max(0, Math.floor(from / CHUNK) * CHUNK - CHUNK);
    return { kind: "jump", start, limit: chunks(to - start) + CHUNK };
  }
  // What is on screen comes first: below it when its end is missing, else above.
  if (!atEnd(w) && to + CHUNK > end && from >= w.start) {
    return { kind: "down", start: end, limit: Math.max(CHUNK, chunks(to - end)) };
  }
  if (w.start > 0 && from - CHUNK < w.start) {
    const limit = Math.min(w.start, Math.max(CHUNK, chunks(w.start - from)));
    return { kind: "up", start: w.start - limit, limit };
  }
  if (!atEnd(w) && to + CHUNK > end) {
    return { kind: "down", start: end, limit: Math.max(CHUNK, chunks(to - end)) };
  }
  return null;
}

/** The values that place a row, or `null` when only its number does. */
function placeOf(w: RowWindow, at: number): string[] | null {
  const row = w.rows[at];
  if (!w.orderKey || !row) return null;
  const values = w.orderKey.map((i) => row[i] ?? null);
  return values.every((value) => value !== null) ? (values as string[]) : null;
}

/**
 * How to ask the server for rows: from the nearest row that is known, since every row that is
 * skipped has to be read. `exactly`: how many rows there are, if that is certain.
 */
export function askFor(
  w: RowWindow | undefined,
  start: number,
  limit: number,
): { offset: number; anchor: RowAnchor | null } {
  const best: { offset: number; anchor: RowAnchor | null }[] = [{ offset: start, anchor: null }];
  const offer = (offset: number, side: RowAnchor["side"], values: string[] | null) => {
    if (values && offset >= 0) best.push({ offset, anchor: { side, values } });
  };
  if (w) {
    const last = w.rows.length - 1;
    offer(start - endOf(w), "after", placeOf(w, last));
    offer(start - w.start, "from", placeOf(w, 0));
    // Read backwards: skip what lies between the last row wanted and the one that is known.
    offer(w.start - (start + limit), "before", placeOf(w, 0));
    if (w.total !== null) offer(w.total - (start + limit), "before", w.orderKey ? [] : null);
  }
  return best.reduce((a, b) => (b.offset < a.offset ? b : a));
}

/** A window from one read of `limit` rows at `start`. */
export function opened(
  page: RowPage,
  start: number,
  anchor: RowAnchor | null,
  before: { reads: number; total: number | null; ms: number },
): RowWindow {
  const backwards = anchor?.side === "before";
  const end = start + page.rows.length;
  // Nothing at all this far down says nothing about how many there are.
  const seenEnd = !backwards && !page.hasMore && (page.rows.length > 0 || start === 0);
  // More rows than there were said to be: then that is no longer true.
  const outdated = !backwards && page.hasMore && before.total !== null && before.total <= end;
  const total = seenEnd ? end : outdated ? null : before.total;
  return complete({ ...page, ...before, start, total });
}

/** `hasMore` of a window: there are rows that it doesn't hold. */
const complete = (w: RowWindow): RowWindow => ({ ...w, hasMore: w.start > 0 || !atEnd(w) });

/** The window with the rows of a read added, and the far ones on the other side let go. */
export function extended(w: RowWindow, page: RowPage, read: Read, wanted: Stretch): RowWindow {
  const down = read.kind === "down";
  const rows = down ? [...w.rows, ...page.rows] : [...page.rows, ...w.rows];
  const ctids = down ? [...w.ctids, ...page.ctids] : [...page.ctids, ...w.ctids];
  let start = down ? w.start : w.start - page.rows.length;
  const end = start + rows.length;
  const total = down && !page.hasMore ? end : w.total;

  // Whole chunks, and never what is on screen or right beside it.
  const over = Math.max(0, rows.length - MOST_ROWS);
  const spare = down ? wanted.from - CHUNK - start : end - (wanted.to + CHUNK);
  const drop = Math.max(0, Math.min(chunks(over), Math.floor(spare / CHUNK) * CHUNK));
  const kept: Stretch = down
    ? { from: drop, to: rows.length }
    : { from: 0, to: rows.length - drop };
  if (down) start += drop;
  return complete({
    ...w,
    rows: rows.slice(kept.from, kept.to),
    ctids: ctids.slice(kept.from, kept.to),
    start,
    total,
  });
}

/**
 * How many rows the grid has: as many as there are when that is known, else the estimate, and
 * always a few more than are held while there are more to come.
 */
export function rowsToShow(w: RowWindow, count: { count: number; exact: boolean } | null): number {
  if (w.total !== null) return Math.max(w.total, endOf(w));
  if (count?.exact) return Math.max(count.count, endOf(w));
  return Math.max(count?.count ?? 0, endOf(w) + CHUNK);
}
