/** Cells the grid draws itself, for reading: a check, a date apart from its time, array items. */
import type { Rectangle, Theme } from "@glideapps/glide-data-grid";
import { isRightToLeft } from "@/lib/cutText";

const PADDING_LEFT = 0.5;

function ready(ctx: CanvasRenderingContext2D, rect: Rectangle, theme: Theme) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.font = `${theme.baseFontStyle} ${theme.fontFamily}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  return rect.y + rect.height / 2 + PADDING_LEFT;
}

/** True is a check, false an empty ring; neither looks like a disabled checkbox. */
export function drawBoolean(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  value: boolean,
  checkColor: string,
  ringColor: string,
) {
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (value) {
    ctx.strokeStyle = checkColor;
    ctx.lineWidth = 2;
    ctx.moveTo(x - 5, y);
    ctx.lineTo(x - 1.5, y + 3.5);
    ctx.lineTo(x + 5, y - 4);
  } else {
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 1.4;
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();
}

/** The date in ink, the time after it muted. */
export function drawDateTime(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  theme: Theme,
  date: string,
  time: string,
) {
  const middle = ready(ctx, rect, theme);
  const x = rect.x + theme.cellHorizontalPadding;
  ctx.fillStyle = theme.textDark;
  ctx.fillText(date, x, middle);
  ctx.fillStyle = theme.textMedium;
  ctx.fillText(time, x + ctx.measureText(`${date} `).width, middle);
  ctx.restore();
}

/** The items side by side; the ones that don't fit are counted: `a, b, +3`. */
export function drawItems(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  theme: Theme,
  { items, total }: { items: string[]; total: number },
) {
  const middle = ready(ctx, rect, theme);
  const x = rect.x + theme.cellHorizontalPadding;
  const room = rect.width - 2 * theme.cellHorizontalPadding;
  const textOf = (count: number) => {
    const head = items.slice(0, count).join(", ");
    return count === total ? head : `${head}, +${total - count}`;
  };
  // Upwards from one item, so the work follows what fits, not how long the array is.
  let text = textOf(1);
  for (let count = 2; count <= items.length; count++) {
    const longer = textOf(count);
    if (ctx.measureText(longer).width > room) break;
    text = longer;
  }
  ctx.fillStyle = theme.textDark;
  ctx.fillText(text, x, middle);
  ctx.restore();
}

/** A tint and a corner: this value will not be saved the way it is. */
export function drawProblem(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  colors: { text: string; fill: string },
) {
  const size = 7;
  const right = rect.x + rect.width - 1;
  ctx.save();
  ctx.fillStyle = colors.fill;
  ctx.fillRect(rect.x, rect.y, rect.width - 1, rect.height - 1);
  ctx.fillStyle = colors.text;
  ctx.beginPath();
  ctx.moveTo(right - size, rect.y);
  ctx.lineTo(right, rect.y);
  ctx.lineTo(right, rect.y + size);
  ctx.fill();
  ctx.restore();
}

/**
 * Behind the text of a cell, the places where `needle` is. Where they can't be pointed at (the
 * text is cut off, or something else is drawn for the value) the whole cell is tinted.
 */
export function drawFound(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  theme: Theme,
  { text, right, inset }: { text: string; right: boolean; inset: number },
  needle: string,
  colors: { text: string; fill: string; line: string },
) {
  ready(ctx, rect, theme);
  const lower = text.toLowerCase();
  const left = rect.x + theme.cellHorizontalPadding + inset;
  const end = rect.x + rect.width - theme.cellHorizontalPadding;
  const from = right ? end - ctx.measureText(text).width : left;
  const height = Math.min(18, rect.height - 6);
  const top = rect.y + (rect.height - height) / 2;
  let marked = false;
  // A letter that gets longer in lower case would put the marks in the wrong place.
  // Text from the right is drawn in another order than it is stored.
  const sure = lower.length === text.length && !isRightToLeft(text);
  for (let at = lower.indexOf(needle); sure && at !== -1;) {
    const x = from + ctx.measureText(text.slice(0, at)).width;
    if (x > end - 4) break;
    const width = ctx.measureText(text.slice(at, at + needle.length)).width;
    ctx.fillStyle = colors.line;
    ctx.beginPath();
    ctx.roundRect(x - 1, top, width + 2, height, 3);
    ctx.fill();
    marked = true;
    at = lower.indexOf(needle, at + needle.length);
  }
  if (!marked) {
    ctx.fillStyle = colors.fill;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height - 1);
    ctx.fillStyle = colors.text;
    ctx.fillRect(rect.x, rect.y, 2, rect.height - 1);
  }
  ctx.restore();
}

/** A fill that fades: this value is not what it was a moment ago. */
export function drawChanged(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  color: string,
  strength: number,
) {
  ctx.save();
  // Softer than the marks of Find: there can be many side by side.
  ctx.globalAlpha = strength * 0.65;
  ctx.fillStyle = color;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height - 1);
  ctx.restore();
}
