/** Where the search opens: on its field in the title bar. Pure (unit-tested in Node). */

const WIDTH = 576;
/** From this window width on there is room for a preview beside it. */
export const PREVIEW_FROM = 1100;
export const PREVIEW_WIDTH = 300;
const GAP = 8;
/** The macOS window buttons are left of this. */
const LEFT = 84;
const RIGHT = 8;
/** From the top of the palette to the middle of its own text box. */
const TO_MIDDLE = 24;
/** Room for its rounded corners. */
const TOP = 4;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** `field` is `null` when the title bar has no field: then it opens where it would be. */
export function placePalette(
  field: Box | null,
  windowWidth: number,
): { left: number; top: number; width: number } {
  const width = Math.min(WIDTH, windowWidth - LEFT - RIGHT);
  const middle = field ? field.left + field.width / 2 : windowWidth / 2;
  // The place of the preview is always kept free: the list doesn't move when it appears.
  const beside = windowWidth >= PREVIEW_FROM ? GAP + PREVIEW_WIDTH : 0;
  const left = Math.max(LEFT, Math.min(middle - width / 2, windowWidth - RIGHT - beside - width));
  const top = field ? Math.max(TOP, field.top + field.height / 2 - TO_MIDDLE) : TOP;
  return { left, top, width };
}
