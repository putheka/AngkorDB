/** The physics and the places of dragging something in a list (ANG-232). Pure (unit-tested in Node). */
import { give, pastFor } from "./splitter.ts";

export interface Spring {
  /** Pixels away from where the item is laid out, and how fast that changes, per second. */
  x: number;
  v: number;
  target: number;
}

/** A spring without bounce, home in about this many seconds. */
const RESPONSE = 0.3;
const OMEGA = (2 * Math.PI) / RESPONSE;

/** `dt` seconds further. Exact, so slow frames end up at the same place. */
export function advance({ x, v, target }: Spring, dt: number): Spring {
  const away = x - target;
  const pull = v + OMEGA * away;
  const fade = Math.exp(-OMEGA * dt);
  return { x: target + (away + pull * dt) * fade, v: (v - OMEGA * pull * dt) * fade, target };
}

export const atRest = ({ x, v, target }: Spring): boolean =>
  Math.abs(x - target) < 0.3 && Math.abs(v) < 8;

/** Where an item is laid out, along the list. */
export interface Slot {
  start: number;
  size: number;
}

/** The place in the list for item `from`, dragged by `by` pixels, and how far each item gives way. */
export function placed(slots: readonly Slot[], from: number, by: number) {
  const own = slots[from] as Slot;
  const next = slots[from + 1];
  const last = slots[from - 1];
  const gap = next
    ? next.start - own.start - own.size
    : last
      ? own.start - last.start - last.size
      : 0;
  const room = own.size + gap;
  let to = from;
  // An item gives way once the edge that comes towards it is past its middle. So items of any
  // size change places once, and don't jump back and forth.
  const shifts = slots.map(({ start, size }, i) => {
    const middle = start + size / 2;
    if (i > from && own.start + own.size + by > middle) {
      to += 1;
      return -room;
    }
    if (i < from && own.start + by < middle) {
      to -= 1;
      return room;
    }
    return 0;
  });
  return { to, shifts };
}

/** How far the item can go to either end of the list. */
function ends(slots: readonly Slot[], from: number) {
  const own = slots[from] as Slot;
  const first = slots[0] as Slot;
  const last = slots[slots.length - 1] as Slot;
  return { min: first.start - own.start, max: last.start + last.size - own.start - own.size };
}

/** How far the item is drawn from its slot: at the ends of the list it gives way less and less. */
export function held(slots: readonly Slot[], from: number, by: number): number {
  const { min, max } = ends(slots, from);
  return by < min ? min - give(min - by) : by > max ? max + give(by - max) : by;
}

/** The way back from `held`, for an item that is caught past the end: it must not jump. */
export function askedFor(slots: readonly Slot[], from: number, x: number): number {
  const { min, max } = ends(slots, from);
  return x < min ? min - pastFor(min - x) : x > max ? max + pastFor(x - max) : x;
}

/** Pixels per second at the end of a drag, from its last tenth of a second. */
export function speedOf(samples: readonly { at: number; x: number }[], now: number): number {
  const recent = samples.filter((s) => now - s.at < 100);
  const [a, b] = [recent[0], recent[recent.length - 1]];
  return !a || !b || b.at - a.at < 5 ? 0 : ((b.x - a.x) / (b.at - a.at)) * 1000;
}
