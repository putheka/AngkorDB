/**
 * Where each grid was: how far down, and which cell was selected. Kept per tab and per way of
 * sorting, paging and filtering it, so coming back to the same rows lands on the same place.
 */

export interface GridPosition {
  /** The first row in view. */
  top: number;
  cell: [col: number, row: number] | null;
}

const LIMIT = 200;
const positions = new Map<string, GridPosition>();

export const positionOf = (key: string): GridPosition | undefined => positions.get(key);

export function rememberPosition(key: string, position: GridPosition) {
  positions.delete(key);
  positions.set(key, position);
  if (positions.size > LIMIT) {
    const oldest = positions.keys().next().value;
    if (oldest !== undefined) positions.delete(oldest);
  }
}
