/**
 * A random number generator that can be started again from the same seed (ANG-106): the preview
 * of generated rows and the real run draw the same values. Pure; no alias imports (unit-tested
 * in Node).
 */

/** A 32-bit hash of a text, to give each column its own stream from one seed. */
export function hashString(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** A stream of its own for `name`: changing what one column draws never moves another's. */
  static forColumn(seed: number, name: string): Rng {
    return new Rng((seed ^ hashString(name)) >>> 0);
  }

  /** Mulberry32: a number in [0, 1) with 32 bits of randomness. */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** A number in [0, 1) with 53 bits, for ranges wider than 32 bits. */
  float(): number {
    const high = Math.floor(this.next() * 2 ** 26);
    const low = Math.floor(this.next() * 2 ** 27);
    return (high * 2 ** 27 + low) / 2 ** 53;
  }

  /** A whole number from `min` to `max`, both included. */
  int(min: number, max: number): number {
    if (max <= min) return min;
    const span = max - min + 1;
    return min + Math.floor((span <= 2 ** 32 ? this.next() : this.float()) * span);
  }

  /** A number from `min` up to (not including) `max`. */
  between(min: number, max: number): number {
    return min + this.float() * (max - min);
  }

  pick<T>(list: readonly T[]): T {
    return list[this.int(0, list.length - 1)] as T;
  }

  /** `true` with the given probability (0 never, 1 always). */
  chance(probability: number): boolean {
    return probability >= 1 || (probability > 0 && this.next() < probability);
  }
}
