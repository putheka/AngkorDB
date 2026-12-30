/**
 * Which cells are different after the same rows were read again (a save, an undo, a refresh).
 * Pure (unit-tested in Node).
 */
import type { RowPage } from "../../bindings.ts";
import { keyOf, rowRefOf } from "./editing/changes.ts";

/** More than this at once is a number to read, not places to look at. */
export const MOST_MARKED = 200;

type Page = Pick<RowPage, "columns" | "rows" | "identity" | "ctids" | "hasMore">;

/**
 * The cells of `after` that differ from the same row in `before`, as `row * columns + column`.
 * Rows are told apart by their key; without one nothing is said to have changed.
 */
export function changedCells(before: Page, after: Page): ReadonlySet<number> {
  const cells = new Set<number>();
  const { identity, columns } = after;
  if (identity.kind === "ctid" || identity.kind === "readOnly") return cells;
  const same =
    columns.length === before.columns.length &&
    columns.every((c, i) => c.name === before.columns[i]?.name);
  if (!same) return cells;

  const old = new Map<string, readonly (string | null)[]>();
  before.rows.forEach((row, i) => {
    const ref = rowRefOf(before, i);
    if (ref) old.set(keyOf(ref), row);
  });
  after.rows.forEach((row, i) => {
    const ref = rowRefOf(after, i);
    if (!ref) return;
    const was = old.get(keyOf(ref));
    // One that was not here is new only if all rows were: else it may have moved up from below.
    if (!was && before.hasMore) return;
    row.forEach((value, c) => {
      if (!was || was[c] !== value) cells.add(i * columns.length + c);
    });
  });
  return cells;
}

/** How long the marks are there, and how much of that they stand still before they fade. */
export const MARKED_MS = 1200;
const STILL = 0.25;

/** How strong a mark is after `ms`, from 1 to 0. Without motion it is there, and then it is not. */
export function strengthAt(ms: number, reducedMotion: boolean): number {
  const part = ms / MARKED_MS;
  if (part >= 1) return 0;
  if (reducedMotion || part <= STILL) return 1;
  const left = 1 - (part - STILL) / (1 - STILL);
  return left * left;
}
