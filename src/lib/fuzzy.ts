/** Where the query's characters were found in the text, and how good a match that is. */
export interface FuzzyMatch {
  score: number;
  /** Positions in the text of each query character, ascending. */
  indices: number[];
}

const SEPARATORS = new Set(["_", "-", ".", " ", "/"]);

/** Starting a word (`user_orders` → `o`, `userOrders` → `O`) counts for more than the middle of one. */
function boundaryBonus(text: string, index: number): number {
  if (index === 0) return 12;
  const prev = text.charAt(index - 1);
  const current = text.charAt(index);
  if (SEPARATORS.has(prev)) return 10;
  const isLower = (c: string) => c === c.toLowerCase() && c !== c.toUpperCase();
  const isUpper = (c: string) => c === c.toUpperCase() && c !== c.toLowerCase();
  return isLower(prev) && isUpper(current) ? 6 : 0;
}

/**
 * Subsequence match, case-insensitive: `usord` matches `user_orders`. `null` when the query's
 * characters don't all appear in order. Higher scores are better: exact and prefix matches first,
 * then matches that are tight and start on word boundaries.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  if (query.length === 0) return { score: 0, indices: [] };
  const q = query.toLowerCase();
  const lowered = text.toLowerCase();
  // A few characters change length when lowercased; positions would no longer line up.
  const t = lowered.length === text.length ? lowered : text;
  if (q.length > t.length) return null;

  // Forward: find the earliest place where every character has appeared in order...
  let found = 0;
  let end = -1;
  for (let i = 0; i < t.length && found < q.length; i++) {
    if (t.charAt(i) === q.charAt(found)) {
      found++;
      if (found === q.length) end = i;
    }
  }
  if (found < q.length) return null;

  // ...then walk back from there to take the tightest window that ends at it.
  const reversed: number[] = [];
  let want = q.length - 1;
  for (let i = end; i >= 0 && want >= 0; i--) {
    if (t.charAt(i) === q.charAt(want)) {
      reversed.push(i);
      want--;
    }
  }
  const indices = reversed.reverse();

  let score = 0;
  indices.forEach((index, n) => {
    score += 10 + boundaryBonus(text, index);
    const previous = indices[n - 1];
    if (previous !== undefined && index === previous + 1) score += 8;
  });
  const first = indices[0] ?? 0;
  const last = indices[indices.length - 1] ?? 0;
  score -= (last - first + 1 - q.length) * 1.5; // gaps inside the match
  score -= first * 0.5; // starting late
  score -= text.length * 0.05; // shorter names first
  if (t === q) score += 40;
  else if (t.startsWith(q)) score += 20;

  return { score, indices };
}

/** Shorter words have too many neighbours one letter away. */
const TYPO_FROM = 4;
/** Every typo costs this, so that what was typed right goes first. */
const TYPO_COST = 25;

const isDigit = (char: string) => char >= "0" && char <= "9";

/**
 * Where `q` is found at `at` in `t` with one letter wrong, missing, extra or swapped with the
 * next: the positions that are right. The first letter has to be, and a digit is never a typo:
 * `users1` is not `users2`.
 */
function oneOff(q: string, t: string, at: number): number[] | null {
  let same = 0;
  while (same < q.length && t.charAt(at + same) === q.charAt(same)) same++;
  if (same === 0 || same === q.length) return null;
  const typed = q.charAt(same);
  const there = t.charAt(at + same);
  if (isDigit(typed) || isDigit(there)) return null;
  const rest = (fromQuery: number, fromText: number, extra: number[] = []) =>
    t.startsWith(q.slice(fromQuery), at + fromText)
      ? [
          ...Array.from({ length: same }, (_, i) => at + i),
          ...extra,
          ...Array.from({ length: q.length - fromQuery }, (_, i) => at + fromText + i),
        ]
      : null;
  const swapped =
    there !== "" && typed === t.charAt(at + same + 1) && q.charAt(same + 1) === there
      ? rest(same + 2, same + 2, [at + same, at + same + 1])
      : null;
  return (
    swapped ??
    (there === "" ? null : rest(same + 1, same + 1)) ?? // another letter
    (there === "" ? null : rest(same, same + 1)) ?? // one left out
    rest(same + 1, same) // one too many
  );
}

/** A match that may be a guess: `ordres` finds `orders`. */
export interface NearMatch extends FuzzyMatch {
  guess: boolean;
}

/** `fuzzyMatch`, and where that finds nothing, a word of the text with one typo in it. */
export function nearMatch(query: string, text: string): NearMatch | null {
  const exact = fuzzyMatch(query, text);
  if (exact) return { ...exact, guess: false };
  if (query.length < TYPO_FROM) return null;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.length !== text.length) return null;
  for (let i = 0; i < t.length; i++) {
    if (t.charAt(i) !== q.charAt(0)) continue;
    const bonus = boundaryBonus(text, i);
    const indices = bonus > 0 ? oneOff(q, t, i) : null;
    if (indices) {
      // As much as the word would get when typed right, less the typo.
      const end = (indices[indices.length - 1] ?? 0) + 1;
      const whole = i === 0 ? (end === t.length ? 40 : 20) : 0;
      const letters = q.length * 10 + (q.length - 1) * 8 + bonus + whole;
      const score = letters - TYPO_COST - i * 0.5 - text.length * 0.05;
      return { score, indices, guess: true };
    }
  }
  return null;
}

/** Guesses are dropped once something has the typed letters in one piece: then it was no typo. */
export function withoutPoorGuesses<T extends { indices: readonly number[]; guess?: boolean }>(
  hits: readonly T[],
): T[] {
  const inOnePiece = ({ indices, guess }: T) =>
    !guess &&
    indices.length > 0 &&
    (indices[indices.length - 1] ?? 0) - (indices[0] ?? 0) + 1 === indices.length;
  return hits.some(inOnePiece) ? hits.filter((h) => !h.guess) : [...hits];
}
