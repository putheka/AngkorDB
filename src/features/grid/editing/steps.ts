/** Undo and redo of anything that is replaced and never changed in place. Pure. */
export interface Steps<T> {
  /** Oldest first: the last one is where undo goes. */
  past: readonly T[];
  /** The last one is where redo goes. */
  future: readonly T[];
}

export const NO_STEPS: Steps<never> = { past: [], future: [] };

/** Steps that can be taken back. */
export const MAX_STEPS = 100;

/** Something new was done, starting from `before`: what was undone can't be done again. */
export const step = <T>(steps: Steps<T>, before: T): Steps<T> => ({
  past: [...steps.past, before].slice(-MAX_STEPS),
  future: [],
});

export function back<T>(steps: Steps<T>, now: T): { now: T; steps: Steps<T> } | null {
  if (steps.past.length === 0) return null;
  return {
    now: steps.past[steps.past.length - 1] as T,
    steps: { past: steps.past.slice(0, -1), future: [...steps.future, now] },
  };
}

export function forward<T>(steps: Steps<T>, now: T): { now: T; steps: Steps<T> } | null {
  if (steps.future.length === 0) return null;
  return {
    now: steps.future[steps.future.length - 1] as T,
    steps: { past: [...steps.past, now], future: steps.future.slice(0, -1) },
  };
}
