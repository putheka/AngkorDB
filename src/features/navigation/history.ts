/** A browser's back and forward, over any kind of place. Pure (unit-tested in Node). */

export const HISTORY_LIMIT = 50;

export interface History<T> {
  /** Oldest first: the last one is where "back" goes. */
  back: T[];
  /** The last one is where "forward" goes. */
  forward: T[];
}

export const emptyHistory = <T>(): History<T> => ({ back: [], forward: [] });

/** Somewhere new was opened from `leaving`: there is no "forward" from here any more. */
export function visit<T>(history: History<T>, leaving: T): History<T> {
  return { back: [...history.back, leaving].slice(-HISTORY_LIMIT), forward: [] };
}

/**
 * Go `steps` places back (negative) or forward from `current`. Places that can't be shown any
 * more are dropped on the way. `null` when there is nowhere to go.
 */
export function travel<T>(
  history: History<T>,
  steps: number,
  current: T,
  usable: (place: T) => boolean,
): { history: History<T>; target: T } | null {
  const from = [...(steps < 0 ? history.back : history.forward)].filter(usable);
  const to = [...(steps < 0 ? history.forward : history.back)];
  let here = current;
  let left = Math.abs(steps);
  while (left > 0) {
    const next = from.pop();
    if (next === undefined) break;
    to.push(here);
    here = next;
    left -= 1;
  }
  if (here === current) return null;
  return {
    history: steps < 0 ? { back: from, forward: to } : { back: to, forward: from },
    target: here,
  };
}
