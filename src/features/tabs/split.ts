/**
 * Two tabs side by side (ANG-146). One of them is the front tab, `activeId`: it has the focus, and
 * shortcuts, the toolbar and the sidebar are about it. The split only says which tab is beside it.
 * Pure (unit-tested in Node); the tab store keeps it.
 */
export type Side = "left" | "right";

export interface Split {
  /** The tab in the half without the focus. Never the front tab. */
  other: string;
  /** Where that half is. */
  otherIs: Side;
}

export interface Shown {
  /** The open tabs, in the order of the strip. */
  ids: readonly string[];
  activeId: string | null;
  split: Split | null;
}

/** Narrow, so that both halves stay when the details open beside them in a common window. */
export const HALF_MIN = 280;
/** Between the two. */
export const HALF_GAP = 8;
export const fits = (width: number) => width >= 2 * HALF_MIN + HALF_GAP;

const SMALLEST_SHARE = 0.15;
/** The part of the width that the left half has. */
export const validShare = (share: unknown): number =>
  typeof share === "number" && Number.isFinite(share)
    ? Math.min(Math.max(share, SMALLEST_SHARE), 1 - SMALLEST_SHARE)
    : 0.5;

/** The part that the left half gets of `width`: a smaller window leaves neither below its minimum. */
export function shareIn(width: number, share: number): number {
  const room = width - HALF_GAP;
  if (!fits(width)) return share;
  return Math.min(Math.max(share, HALF_MIN / room), 1 - HALF_MIN / room);
}

export const opposite = (side: Side): Side => (side === "left" ? "right" : "left");

/** The tab in each half; only `left` when there is one. */
export function halves({ activeId, split }: Pick<Shown, "activeId" | "split">): {
  left: string | null;
  right: string | null;
} {
  if (!split || activeId === null) return { left: activeId, right: null };
  return split.otherIs === "right"
    ? { left: activeId, right: split.other }
    : { left: split.other, right: activeId };
}

/**
 * The split after the front tab or the open tabs changed. Going to the tab in the other half only
 * moves the focus there; any other tab takes the place of the front one. A half whose tab is gone
 * is gone too.
 */
export function settleSplit(before: Shown, after: Shown): Split | null {
  const { split, activeId, ids } = after;
  if (!split || activeId === null || !ids.includes(split.other)) return null;
  if (activeId !== split.other) return split;
  const left = before.activeId;
  return left !== null && left !== activeId && ids.includes(left)
    ? { other: left, otherIs: opposite(split.otherIs) }
    : null;
}

/** The nearest other tab: the one to the right, else the one to the left. */
export function neighbourOf(ids: readonly string[], id: string): string | null {
  const at = ids.indexOf(id);
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/**
 * `id` in the half at `side`, with the focus. Beside it stays what was in the other half; when that
 * is the tab itself, the two change places. `null`: there is nothing to have beside it.
 */
export function placeBeside(
  before: Shown,
  id: string,
  side: Side,
): { activeId: string; split: Split } | null {
  const was = halves(before);
  const candidates = before.split
    ? [was[opposite(side)], was[side]]
    : [before.activeId, neighbourOf(before.ids, id)];
  const other = candidates.find((c) => c !== null && c !== id && before.ids.includes(c));
  return other ? { activeId: id, split: { other, otherIs: opposite(side) } } : null;
}

/** The half that "Open beside" fills: the one without the focus. */
export const besideSide = ({ split }: Pick<Shown, "split">): Side => split?.otherIs ?? "right";
