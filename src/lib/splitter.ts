/** How the edge of a panel follows the pointer. Pure (unit-tested in Node). */

/** Past a limit the edge gives way less and less, and never more than this. */
export const GIVE = 32;
const STIFFNESS = 0.55;
/** A panel dragged to less than this part of its smallest size is meant to go. */
const HIDES_BELOW = 0.5;

export const give = (past: number) => (past * GIVE * STIFFNESS) / (GIVE + STIFFNESS * past);

/** The way back from `give`: how far past the limit gives this much. */
export const pastFor = (given: number): number => {
  const g = Math.min(given, GIVE * 0.98);
  return (g * GIVE) / (STIFFNESS * (GIVE - g));
};

export const within = (size: number, min: number, max: number): number =>
  Math.round(Math.min(Math.max(size, min), Math.max(min, max)));

/**
 * The size to draw for a pointer that asks for `asked`: exactly that between the limits, a bit
 * past them outside. `hide`: letting go here puts the panel away.
 */
export function followed(asked: number, min: number, max: number): { size: number; hide: boolean } {
  const most = Math.max(min, max);
  const size =
    asked < min ? min - give(min - asked) : asked > most ? most + give(asked - most) : asked;
  return { size: Math.round(size), hide: asked < min * HIDES_BELOW };
}
