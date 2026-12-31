/**
 * A column header on the grid's canvas: the icon of the type, a key or link mark, the name, and on
 * the right the filter and sort marks. The name is what gets cut when a column is narrow.
 */
import type { Rectangle, Theme } from "@glideapps/glide-data-grid";

import { KEY_PATH, LINK_PATH, TYPE_PATHS } from "@/components/icons/paths";
import type { TypeKind } from "@/features/grid/columnHeader";
import { cutPlace } from "@/lib/cutText";

export interface HeaderMarks {
  kind: TypeKind;
  key: "primary" | "foreign" | null;
  /** `order` is shown when rows are sorted by more than one column. */
  sort: { dir: "asc" | "desc"; order: number | null } | null;
  filtered: boolean;
}

const FUNNEL_PATH = "M3 4h18l-7 9v6l-4 2v-8Z";

/** The key of the row is gold whatever the theme. */
const GOLD = "#d9a021";
const ICON = 12;
const GAP = 4;

function icon(
  ctx: CanvasRenderingContext2D,
  path: string,
  x: number,
  middle: number,
  color: string,
) {
  ctx.save();
  ctx.translate(x, middle - ICON / 2);
  ctx.scale(ICON / 24, ICON / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D(path));
  ctx.restore();
}

/** `text`, cut with an ellipsis to fit `width`. */
function fitted(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let end = cutPlace(text, text.length - 1);
  while (end > 0 && ctx.measureText(`${text.slice(0, end)}…`).width > width) {
    end = cutPlace(text, end - 1);
  }
  return end > 0 ? `${text.slice(0, end)}…` : "";
}

export function drawColumnHeader(
  ctx: CanvasRenderingContext2D,
  rect: Rectangle,
  theme: Theme,
  name: string,
  marks: HeaderMarks,
) {
  const pad = theme.cellHorizontalPadding;
  const middle = rect.y + rect.height / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.font = `${theme.headerFontStyle} ${theme.fontFamily}`;
  ctx.textBaseline = "middle";

  let right = rect.x + rect.width - pad;
  if (marks.sort) {
    if (marks.sort.order !== null) {
      ctx.textAlign = "right";
      ctx.fillStyle = theme.accentColor;
      ctx.fillText(String(marks.sort.order), right, middle + 0.5);
      right -= ctx.measureText(String(marks.sort.order)).width + 1;
    }
    right -= ICON;
    const up = marks.sort.dir === "asc";
    icon(
      ctx,
      up ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6",
      right,
      middle,
      theme.accentColor,
    );
    right -= GAP;
  }
  if (marks.filtered) {
    right -= ICON;
    icon(ctx, FUNNEL_PATH, right, middle, theme.accentColor);
    right -= GAP;
  }

  let left = rect.x + pad;
  // In a column too narrow for everything, the type gives way first: the name, the key and the
  // marks say more. A long name may still be cut beside it.
  const keyWidth = marks.key ? ICON + GAP : 0;
  const least = Math.min(ctx.measureText(name).width, ctx.measureText("abcd…").width);
  if (right - left >= ICON + GAP + 1 + keyWidth + least) {
    icon(ctx, TYPE_PATHS[marks.kind], left, middle, theme.textHeader);
    left += ICON + GAP + 1;
  }
  if (marks.key) {
    const gold = marks.key === "primary";
    icon(ctx, gold ? KEY_PATH : LINK_PATH, left, middle, gold ? GOLD : theme.accentColor);
    left += ICON + GAP;
  }

  ctx.textAlign = "left";
  ctx.fillStyle = theme.textHeader;
  ctx.fillText(fitted(ctx, name, right - left), left, middle + 0.5);
  ctx.restore();
}
