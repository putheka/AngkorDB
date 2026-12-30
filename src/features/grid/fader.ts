import { strengthAt } from "@/features/grid/changedCells";
import { displayOptions } from "@/lib/displayOptions";

/** Runs the fade of the marks on changed cells: how strong they are now, and when to draw them. */
export interface Fader {
  /** From 1 to 0, for whoever draws a cell. */
  strength: () => number;
  /** Start at full strength; `draw` is called for every step, the last time at 0. */
  start: (draw: () => void) => void;
  /** Done at once. */
  stop: () => void;
}

export function createFader(): Fader {
  let strength = 0;
  let frame = 0;
  let draw: () => void = () => undefined;
  const set = (next: number) => {
    if (next === strength) return;
    strength = next;
    draw();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    set(0);
  };
  return {
    strength: () => strength,
    stop,
    start: (onDraw) => {
      stop();
      draw = onDraw;
      const from = performance.now();
      const { reduceMotion } = displayOptions();
      const step = () => {
        set(strengthAt(performance.now() - from, reduceMotion));
        if (strength > 0) frame = requestAnimationFrame(step);
      };
      step();
    },
  };
}
