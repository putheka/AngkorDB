import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { flushSync } from "react-dom";

import {
  advance,
  askedFor,
  atRest,
  held,
  placed,
  speedOf,
  type Slot,
  type Spring,
} from "@/lib/sortMath";

/** Pointer travel before a press turns into a drag. */
const THRESHOLD = 5;
/** And away from the list, when it can go elsewhere: a click may slip a little. */
const AWAY_THRESHOLD = 20;
/** This close to the edge of a list that scrolls, it does. */
const EDGE = 28;
const FASTEST_SCROLL = 14;

interface Options {
  axis: "x" | "y";
  /**
   * The item goes to place `to`. It is laid out there when this returns, or it springs back. The
   * order is only changed here, at the end: until then the others just make room.
   */
  onMove: (id: string, to: number) => void;
  /** Where it would go now; `null` once it is over. */
  onPlace?: (place: { id: string; to: number } | null) => void;
  /** Places outside of the list where an item can go too. */
  away?: {
    /** Where the pointer is; `null` once it is over. */
    onMove: (id: string, point: Point | null) => void;
    /** Let go there. `true`: it was taken, and the order stays as it was. */
    onDrop: (id: string, point: Point) => boolean;
  };
}

interface Point {
  x: number;
  y: number;
}

const lessMotion = () => document.documentElement.dataset["motion"] === "less";

/** The nearest element around `inside`, or it, that scrolls along `axis`. */
function scrollerOf(inside: HTMLElement, axis: "x" | "y"): HTMLElement | null {
  for (let el: HTMLElement | null = inside; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (/auto|scroll/.test(axis === "x" ? style.overflowX : style.overflowY)) return el;
  }
  return null;
}

/** Everything of one list. It moves the elements itself: React draws only the new order. */
class Sorter {
  options: Options;
  private readonly list: () => HTMLElement | null;
  private readonly springs = new Map<string, Spring>();
  private frame = 0;
  private last = 0;
  private scroller: HTMLElement | null = null;
  private press: {
    id: string;
    pointer: number;
    /** Where it was pressed, with the scrolling of the list at that time. */
    from: number;
    scrolled: number;
    now: number;
    /** The pointer, and how far it was from the list's own direction. */
    point: Point;
    across: number;
    /** How far the item was from its place: it can be caught while it settles. */
    offset: number;
  } | null = null;
  private drag: {
    index: number;
    slots: Slot[];
    ids: string[];
    to: number;
    samples: { at: number; x: number }[];
  } | null = null;

  constructor(list: () => HTMLElement | null, options: Options) {
    this.list = list;
    this.options = options;
  }

  private items(): HTMLElement[] {
    return [...(this.list()?.querySelectorAll<HTMLElement>("[data-sort]") ?? [])];
  }

  private element(id: string) {
    return this.list()?.querySelector<HTMLElement>(`[data-sort="${CSS.escape(id)}"]`) ?? null;
  }

  private along = (e: { clientX: number; clientY: number }) =>
    this.options.axis === "x" ? e.clientX : e.clientY;

  private scrolled = () =>
    (this.options.axis === "x" ? this.scroller?.scrollLeft : this.scroller?.scrollTop) ?? 0;

  /** Where the items are laid out, whatever moves them now. */
  private slots(items: HTMLElement[]): Slot[] {
    const scrolled = this.scrolled();
    return items.map((el) => {
      const r = el.getBoundingClientRect();
      const x = this.springs.get(el.dataset["sort"] ?? "")?.x ?? 0;
      return this.options.axis === "x"
        ? { start: r.left - x + scrolled, size: r.width }
        : { start: r.top - x + scrolled, size: r.height };
    });
  }

  private draw(id: string) {
    const el = this.element(id);
    if (!el) return;
    const x = this.springs.get(id)?.x ?? 0;
    const r = Math.round(x * 100) / 100;
    el.style.transform =
      r === 0 ? "" : this.options.axis === "x" ? `translateX(${r}px)` : `translateY(${r}px)`;
  }

  private send(id: string, target: number) {
    const spring = this.springs.get(id) ?? { x: 0, v: 0, target: 0 };
    this.springs.set(id, { ...spring, target });
    this.run();
  }

  private run() {
    if (this.frame !== 0) return;
    this.last = performance.now();
    // No frames come while the window is hidden: everything is at its place at once.
    if (document.hidden) this.step(Infinity);
    else this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    const dt = Math.min(0.064, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.drag) this.scrollAtEdge();
    this.step(lessMotion() ? Infinity : dt);
    if (this.springs.size > 0 || this.drag) this.frame = requestAnimationFrame(this.tick);
  };

  private step(dt: number) {
    const inHand = this.drag ? this.press?.id : undefined;
    for (const [id, spring] of this.springs) {
      if (id === inHand) continue;
      const next =
        dt === Infinity ? { x: spring.target, v: 0, target: spring.target } : advance(spring, dt);
      const rests = atRest(next);
      if (rests && next.target === 0) {
        this.springs.delete(id);
        this.element(id)?.removeAttribute("data-lifted");
      } else this.springs.set(id, rests ? { x: next.target, v: 0, target: next.target } : next);
      this.draw(id);
    }
  }

  down(e: ReactPointerEvent<HTMLElement>) {
    if (e.button !== 0 || e.ctrlKey || this.press) return;
    const target = e.target as Element;
    const list = this.list();
    const item = target.closest<HTMLElement>("[data-sort]");
    const id = item?.dataset["sort"];
    if (!list || !item || id === undefined || !list.contains(item)) return;
    if (item.hasAttribute("data-sort-fixed") || target.closest("[data-no-drag]")) return;
    // With a handle, only that is for dragging; what can be clicked in it is not.
    const handle = target.closest("[data-sort-handle]");
    if (item.querySelector("[data-sort-handle]") && (!handle || target.closest("button"))) return;

    this.scroller = scrollerOf(list, this.options.axis);
    const at = this.along(e);
    const offset = this.springs.get(id)?.x ?? 0;
    this.press = {
      id,
      pointer: e.pointerId,
      from: at,
      scrolled: this.scrolled(),
      now: at,
      point: { x: e.clientX, y: e.clientY },
      across: 0,
      offset,
    };
    window.addEventListener("pointermove", this.move);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.cancel);
    window.addEventListener("blur", this.cancel);
    window.addEventListener("keydown", this.key, true);
    // Caught on its way home: it stops right there.
    if (offset !== 0) this.begin();
  }

  private begin() {
    const press = this.press;
    if (!press) return;
    const items = this.items();
    const ids = items.map((el) => el.dataset["sort"] ?? "");
    const index = ids.indexOf(press.id);
    const el = items[index];
    if (!el) return this.end();
    const slots = this.slots(items);
    this.drag = { index, ids, slots, to: index, samples: [] };
    press.offset = askedFor(slots, index, press.offset);
    el.setAttribute("data-lifted", "");
    try {
      el.setPointerCapture(press.pointer);
    } catch {
      // The pointer is gone already; the listeners on the window see how it ends.
    }
    this.follow();
    this.run();
  }

  /** The item under the pointer, at the point where it was grabbed; the others make room. */
  private follow() {
    const { press, drag } = this;
    if (!press || !drag) return;
    const by = press.offset + press.now - press.from + this.scrolled() - press.scrolled;
    const x = held(drag.slots, drag.index, by);
    this.springs.set(press.id, { x, v: 0, target: 0 });
    this.draw(press.id);
    const now = performance.now();
    drag.samples = [...drag.samples.filter((s) => now - s.at < 100), { at: now, x }];

    const { to, shifts } = placed(drag.slots, drag.index, by);
    drag.ids.forEach((id, i) => {
      const shift = shifts[i] ?? 0;
      if (i !== drag.index && (this.springs.get(id)?.target ?? 0) !== shift) this.send(id, shift);
    });
    if (to !== drag.to) {
      drag.to = to;
      this.options.onPlace?.({ id: press.id, to });
    }
  }

  private scrollAtEdge() {
    const { scroller, press } = this;
    if (!scroller || !press) return;
    const r = scroller.getBoundingClientRect();
    const [start, end] = this.options.axis === "x" ? [r.left, r.right] : [r.top, r.bottom];
    const into =
      press.now < start + EDGE ? press.now - start - EDGE : Math.max(0, press.now - end + EDGE);
    if (into === 0) return;
    const by = Math.max(-1, Math.min(1, into / EDGE)) * FASTEST_SCROLL;
    const before = this.scrolled();
    if (this.options.axis === "x") scroller.scrollLeft += by;
    else scroller.scrollTop += by;
    if (this.scrolled() !== before) this.follow();
  }

  private move = (e: PointerEvent) => {
    const press = this.press;
    if (!press || e.pointerId !== press.pointer) return;
    press.now = this.along(e);
    const { x, y } = press.point;
    press.across += Math.abs(this.options.axis === "x" ? e.clientY - y : e.clientX - x);
    press.point = { x: e.clientX, y: e.clientY };
    if (this.drag) this.follow();
    else if (this.travelled(press)) this.begin();
    if (this.drag) this.options.away?.onMove(press.id, press.point);
  };

  private travelled = (press: { now: number; from: number; across: number }) =>
    Math.abs(press.now - press.from) >= THRESHOLD ||
    (this.options.away !== undefined && press.across >= AWAY_THRESHOLD);

  private up = (e: PointerEvent) => {
    const { press, drag } = this;
    if (!press || e.pointerId !== press.pointer) return;
    if (!drag) return this.end();
    const moved = this.travelled(press);
    const { x = 0 } = this.springs.get(press.id) ?? {};
    const speed = speedOf(drag.samples, performance.now());
    this.springs.set(press.id, { x, v: speed, target: 0 });
    if (moved) {
      // The click that ends a drag is not a click on the item.
      const stop = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", stop, true));
    }
    const { ids, slots, index, to } = drag;
    const taken = this.options.away?.onDrop(press.id, press.point) === true;
    this.end();
    if (taken) return this.home();
    if (to === index) return this.home();

    // In the new order everything stays where it is on the screen, and springs home from there.
    const seen = new Map(
      ids.map((id, i) => [id, (slots[i]?.start ?? 0) + (this.springs.get(id)?.x ?? 0)]),
    );
    flushSync(() => this.options.onMove(press.id, to));
    const items = this.items();
    // An item that went to another folder is a new element: what was drawn on the old one is gone.
    for (const el of items) this.draw(el.dataset["sort"] ?? "");
    const after = this.slots(items);
    items.forEach((el, i) => {
      const id = el.dataset["sort"] ?? "";
      const was = seen.get(id);
      if (was === undefined) return;
      this.springs.set(id, {
        x: was - (after[i]?.start ?? was),
        v: this.springs.get(id)?.v ?? 0,
        target: 0,
      });
      if (id === press.id) el.setAttribute("data-lifted", "");
      this.draw(id);
    });
    this.run();
  };

  /** Everything back to its place. */
  private home() {
    for (const id of this.springs.keys()) this.send(id, 0);
  }

  private cancel = () => {
    this.end();
    this.home();
  };

  private key = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !this.drag) return;
    e.preventDefault();
    e.stopPropagation();
    this.cancel();
  };

  private end() {
    const dragged = this.drag !== null;
    const id = this.press?.id;
    this.press = null;
    this.drag = null;
    window.removeEventListener("pointermove", this.move);
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.cancel);
    window.removeEventListener("blur", this.cancel);
    window.removeEventListener("keydown", this.key, true);
    if (dragged) this.options.onPlace?.(null);
    if (dragged && id !== undefined) this.options.away?.onMove(id, null);
  }

  stop() {
    this.end();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.springs.clear();
  }
}

/**
 * Dragging the items of a list into another order (ANG-232). Put the result on the list, and
 * `data-sort="<id>"` on each item. `data-sort-fixed`: it makes room, but can't be dragged.
 * `data-sort-handle`: only this part of the item is for dragging. `data-no-drag`: not this part.
 *
 * The item stays under the pointer where it was grabbed, the others make room with a spring, and
 * it settles with the speed of the hand. It can be caught again before it is home. Escape puts it
 * back. With less motion it still follows the pointer, and the others change place at once.
 */
export function useSortable(list: RefObject<HTMLElement | null>, options: Options) {
  const sorter = useRef<Sorter | null>(null);
  useEffect(() => {
    if (sorter.current) sorter.current.options = options;
  });
  useEffect(() => () => sorter.current?.stop(), []);
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      sorter.current ??= new Sorter(() => list.current, options);
      sorter.current.down(e);
    },
  };
}
