/**
 * Where the user dragged the cards of a diagram (ANG-95): what is kept, how it is read back from
 * storage, and how it is mixed with a fresh layout. Pure (unit-tested in Node).
 */

import type { Point } from "./layout.ts";

export type { Point };

/** Card id (`schema.table`) → top-left corner. */
export type Positions = Record<string, Point>;

/** Diagrams kept at most, so storage can't grow without bound across many schemas. */
export const MAX_DIAGRAMS = 100;
/** Cards kept per diagram; the diagram itself draws at most 500 tables plus a few stubs. */
export const MAX_CARDS = 1000;
/** Positions beyond this are a bug or a corrupt file, not a place anyone dragged a card to. */
const LIMIT = 1_000_000;

/** One diagram per connection, database and schema. */
export const diagramKey = (connectionId: string, database: string, schema: string) =>
  JSON.stringify([connectionId, database, schema]);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const coord = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= LIMIT ? v : null;

/** The positions of one diagram from whatever storage held: bad entries are left out. */
export function readPositions(value: unknown): Positions {
  if (!isObj(value)) return {};
  const result: Positions = {};
  for (const [id, point] of Object.entries(value)) {
    if (Object.keys(result).length >= MAX_CARDS) break;
    if (!isObj(point)) continue;
    const x = coord(point["x"]);
    const y = coord(point["y"]);
    if (x !== null && y !== null) result[id] = { x, y };
  }
  return result;
}

/** Every diagram's positions from storage. Newest are kept when there are too many. */
export function readAll(value: unknown): Record<string, Positions> {
  if (!isObj(value)) return {};
  const entries = Object.entries(value).slice(-MAX_DIAGRAMS);
  const result: Record<string, Positions> = {};
  for (const [key, positions] of entries) {
    const read = readPositions(positions);
    if (Object.keys(read).length > 0) result[key] = read;
  }
  return result;
}

/**
 * The places to draw the cards at: where the user left a card if it is still there, else where
 * the automatic layout put it. Saved places of cards that no longer exist are dropped.
 */
export function mergePositions(
  fresh: ReadonlyMap<string, Point>,
  saved: Positions,
): Map<string, Point> {
  const result = new Map<string, Point>();
  for (const [id, point] of fresh) result.set(id, saved[id] ?? point);
  return result;
}

/**
 * What to keep after a card moved: only the cards that are not where the automatic layout would
 * put them, so a diagram nobody touched stores nothing, and a changed schema still lays out new
 * tables around the ones that stayed.
 */
export function movedCards(
  now: ReadonlyMap<string, Point>,
  fresh: ReadonlyMap<string, Point>,
): Positions {
  const result: Positions = {};
  for (const [id, point] of now) {
    const base = fresh.get(id);
    if (!base) continue;
    if (Math.round(base.x) !== Math.round(point.x) || Math.round(base.y) !== Math.round(point.y)) {
      result[id] = { x: Math.round(point.x), y: Math.round(point.y) };
    }
  }
  return result;
}
