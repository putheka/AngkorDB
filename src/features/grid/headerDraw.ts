/**
 * A column header on the grid's canvas: the icon of the type, a key or link mark, the name, and on
 * the right the filter and sort marks. The name is what gets cut when a column is narrow.
 */
import type { Rectangle, Theme } from "@glideapps/glide-data-grid";

import type { TypeKind } from "@/features/grid/columnHeader";
import { cutPlace } from "@/lib/cutText";

export interface HeaderMarks {
  kind: TypeKind;
  key: "primary" | "foreign" | null;
  /** `order` is shown when rows are sorted by more than one column. */
  sort: { dir: "asc" | "desc"; order: number | null } | null;
  filtered: boolean;
}

/** Outlines on a 24 × 24 box. */
export const TYPE_PATHS: Record<TypeKind, string> = {
  number: "M5 9h15M4 15h15M10 4 8 20M16 4l-2 16",
  text: "M5 7V5h14v2M9 19h6M12 5v14",
  boolean: "M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7Zm8 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  time: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2",
  json: "M8 4H7a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h1M16 4h1a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-1",
  uuid: "M4 6h16v12H4ZM8 10v4M12 10v4M16 10v4",
  binary: "M5 4h5v6H5ZM14 14h5v6h-5ZM16 4v6M8 14v6",
  network: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  array: "M8 4H5v16h3M16 4h3v16h-3",
  custom: "M4 12V4h8l8 8-8 8ZM8.5 8.5h.01",
  other: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
};
const KEY_PATH = "M7 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm4 4h10m-3 0v4m-3-4v3";
export const LINK_PATH =
  "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1";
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
