/**
 * The picture of a whole diagram as SVG text (ANG-96): every card where it is now, every line,
 * in the colors of the current theme. Drawn from the diagram's data, not copied from the screen,
 * so it shows tables that are scrolled out of view and carries no interface around it.
 * Pure; only type imports from aliases (unit-tested in Node).
 */
import {
  CARD_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type Card,
  type Link,
  type Point,
} from "./layout.ts";
import { canCut, cutPlace, textCells } from "../../lib/cutText.ts";

/** Colors as the SVG needs them: plain `#rrggbb` or `rgb()`, which every viewer reads. */
export interface Palette {
  background: string;
  card: string;
  header: string;
  stub: string;
  text: string;
  muted: string;
  border: string;
  line: string;
  primaryKey: string;
  foreignKey: string;
}

export const MARGIN = 32;
const SANS = `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
const MONO = `'SF Mono', ui-monospace, Menlo, 'Cascadia Mono', Consolas, monospace`;
/** Average widths, to cut text that would not fit. SVG can't cut it by itself. */
const MONO_PX = 6.6;
const SANS_PX = 6.8;
const STUB = 24;
const RADIUS = 6;
const KIND_LABELS: Record<string, string> = {
  view: "view",
  materializedView: "mat. view",
  partitionedTable: "partitioned",
  foreignTable: "foreign",
};

const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** `text` cut with an ellipsis to fit `width` pixels at `charPx` a character. */
export function fit(text: string, width: number, charPx: number): string {
  const max = Math.max(1, Math.floor(width / charPx));
  if (textCells(text) <= max) return text;
  let end = cutPlace(text, text.length - 1);
  while (end > 1 && textCells(text.slice(0, end)) > max - 1) end = cutPlace(text, end - 1);
  // One letter is always left, whole.
  if (end <= 1) for (end = 1; !canCut(text, end);) end++;
  return `${text.slice(0, end)}…`;
}

const num = (n: number) => String(Math.round(n * 100) / 100);

/** Where on a card a column's row is: its vertical middle. A hidden or no column is the header. */
function rowMiddle(card: Card, column: string | null, at: Point): number {
  const index = column === null ? -1 : card.columns.findIndex((c) => c.name === column);
  return index === -1
    ? at.y + HEADER_HEIGHT / 2
    : at.y + HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

const handleColumn = (handle: string) => {
  const name = handle.slice(handle.indexOf(":") + 1);
  return name === "" ? null : name;
};

/** The corners of the line from the right edge of a referenced column to a key column's left. */
export function route(from: Point, to: Point): Point[] {
  const points: Point[] =
    to.x - from.x >= STUB * 2
      ? [from, { x: (from.x + to.x) / 2, y: from.y }, { x: (from.x + to.x) / 2, y: to.y }, to]
      : [
          from,
          { x: from.x + STUB, y: from.y },
          { x: from.x + STUB, y: from.y === to.y ? from.y + ROW_HEIGHT : (from.y + to.y) / 2 },
          { x: to.x - STUB, y: from.y === to.y ? from.y + ROW_HEIGHT : (from.y + to.y) / 2 },
          { x: to.x - STUB, y: to.y },
          to,
        ];
  return points.filter((p, i) => i === 0 || p.x !== points[i - 1]?.x || p.y !== points[i - 1]?.y);
}

/** A path through `points` with its corners rounded. */
export function roundedPath(points: Point[], radius = RADIUS): string {
  const [first, ...rest] = points;
  if (!first) return "";
  let d = `M${num(first.x)} ${num(first.y)}`;
  for (let i = 0; i < rest.length; i++) {
    const here = rest[i];
    const before = points[i];
    const after = rest[i + 1];
    if (!here || !before) continue;
    if (!after) {
      d += ` L${num(here.x)} ${num(here.y)}`;
      continue;
    }
    const lengthIn = Math.abs(here.x - before.x) + Math.abs(here.y - before.y);
    const lengthOut = Math.abs(after.x - here.x) + Math.abs(after.y - here.y);
    const r = Math.min(radius, lengthIn / 2, lengthOut / 2);
    const inX = Math.sign(here.x - before.x);
    const inY = Math.sign(here.y - before.y);
    const outX = Math.sign(after.x - here.x);
    const outY = Math.sign(after.y - here.y);
    d += ` L${num(here.x - inX * r)} ${num(here.y - inY * r)}`;
    d += ` Q${num(here.x)} ${num(here.y)} ${num(here.x + outX * r)} ${num(here.y + outY * r)}`;
  }
  return d;
}

function cardSvg(card: Card, at: Point, p: Palette): string {
  const { x, y } = at;
  const w = card.width;
  const h = card.height;
  const stub = card.kind === null;
  const title = stub ? `${card.schema}.${card.name}` : card.name;
  const kind = card.kind ? KIND_LABELS[card.kind] : undefined;
  const titleWidth = w - 20 - (kind ? kind.length * 5.6 + 8 : 0);
  const parts: string[] = [
    `<g>`,
    `<rect x="${num(x)}" y="${num(y)}" width="${w}" height="${h}" rx="${RADIUS}" fill="${stub ? p.stub : p.card}" stroke="${p.border}"${stub ? ` stroke-dasharray="4 3"` : ""}/>`,
    `<path d="M${num(x)} ${num(y + HEADER_HEIGHT)}V${num(y + RADIUS)}Q${num(x)} ${num(y)} ${num(x + RADIUS)} ${num(y)}H${num(x + w - RADIUS)}Q${num(x + w)} ${num(y)} ${num(x + w)} ${num(y + RADIUS)}V${num(y + HEADER_HEIGHT)}Z" fill="${p.header}"/>`,
    `<line x1="${num(x)}" y1="${num(y + HEADER_HEIGHT)}" x2="${num(x + w)}" y2="${num(y + HEADER_HEIGHT)}" stroke="${p.border}"/>`,
    `<text x="${num(x + 10)}" y="${num(y + HEADER_HEIGHT / 2 + 4)}" font-family="${SANS}" font-size="12" font-weight="600" fill="${stub ? p.muted : p.text}">${escape(fit(title, titleWidth, SANS_PX))}</text>`,
  ];
  if (kind) {
    parts.push(
      `<text x="${num(x + w - 10)}" y="${num(y + HEADER_HEIGHT / 2 + 3.5)}" text-anchor="end" font-family="${SANS}" font-size="10" fill="${p.muted}">${escape(kind)}</text>`,
    );
  }

  if (card.columns.length === 0) {
    parts.push(
      `<text x="${num(x + 10)}" y="${num(y + HEADER_HEIGHT + ROW_HEIGHT / 2 + 4)}" font-family="${SANS}" font-size="11" font-style="italic" fill="${p.muted}">No columns</text>`,
    );
  }
  const inner = w - 20 - 18;
  card.columns.forEach((c, i) => {
    const middle = y + HEADER_HEIGHT + i * ROW_HEIGHT + ROW_HEIGHT / 2;
    const type = fit(c.typeName, inner * 0.45, MONO_PX);
    const typeWidth = [...type].length * MONO_PX;
    const mark = c.primaryKey ? "PK" : c.foreignKey ? "FK" : "";
    if (mark) {
      parts.push(
        `<text x="${num(x + 8)}" y="${num(middle + 3)}" font-family="${SANS}" font-size="8" font-weight="700" fill="${c.primaryKey ? p.primaryKey : p.foreignKey}">${mark}</text>`,
      );
    }
    const notNull = !c.nullable && !c.primaryKey && c.typeName !== "" ? "*" : "";
    parts.push(
      `<text x="${num(x + 28)}" y="${num(middle + 4)}" font-family="${MONO}" font-size="11"${c.primaryKey ? ` font-weight="600"` : ""} fill="${p.text}">${escape(fit(c.name, inner - typeWidth - 8, MONO_PX) + notNull)}</text>`,
    );
    if (type) {
      parts.push(
        `<text x="${num(x + w - 10)}" y="${num(middle + 4)}" text-anchor="end" font-family="${MONO}" font-size="11" fill="${p.muted}">${escape(type)}</text>`,
      );
    }
  });
  if (card.hidden > 0) {
    const row = card.columns.length;
    parts.push(
      `<text x="${num(x + 10)}" y="${num(y + HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2 + 4)}" font-family="${SANS}" font-size="11" fill="${p.muted}">${card.hidden} more column${card.hidden === 1 ? "" : "s"}</text>`,
    );
  }
  parts.push(`</g>`);
  return parts.join("");
}

/** A crow's foot at the card that has the key, a bar at the one it points to. */
function endsSvg(points: Point[], p: Palette): string {
  const start = points[0];
  const end = points[points.length - 1];
  if (!start || !end) return "";
  const foot =
    `M${num(end.x - 12)} ${num(end.y)}L${num(end.x)} ${num(end.y - 6)}` +
    `M${num(end.x - 12)} ${num(end.y)}L${num(end.x)} ${num(end.y)}` +
    `M${num(end.x - 12)} ${num(end.y)}L${num(end.x)} ${num(end.y + 6)}`;
  const bar = `M${num(start.x + 7)} ${num(start.y - 6)}V${num(start.y + 6)}`;
  return `<path d="${foot}${bar}" fill="none" stroke="${p.line}" stroke-width="1.25"/>`;
}

/**
 * The diagram as one SVG document. `positions` is where each card is now; a card without one is
 * drawn at the origin, which `layoutCards` never leaves out.
 */
export function diagramSvg(
  cards: Card[],
  links: Link[],
  positions: ReadonlyMap<string, Point>,
  palette: Palette,
): { svg: string; width: number; height: number } {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const at = (id: string): Point => positions.get(id) ?? { x: 0, y: 0 };

  const lines = links.flatMap((l) => {
    const source = byId.get(l.source);
    const target = byId.get(l.target);
    if (!source || !target) return [];
    const from = at(l.source);
    const to = at(l.target);
    return [
      route(
        { x: from.x + source.width, y: rowMiddle(source, handleColumn(l.sourceHandle), from) },
        { x: to.x, y: rowMiddle(target, handleColumn(l.targetHandle), to) },
      ),
    ];
  });

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const card of cards) {
    const p = at(card.id);
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x + card.width);
    bottom = Math.max(bottom, p.y + card.height);
  }
  for (const line of lines) {
    for (const p of line) {
      left = Math.min(left, p.x - 12);
      top = Math.min(top, p.y);
      right = Math.max(right, p.x);
      bottom = Math.max(bottom, p.y);
    }
  }
  if (cards.length === 0) {
    left = top = 0;
    right = CARD_WIDTH;
    bottom = HEADER_HEIGHT;
  }
  const x0 = Math.floor(left - MARGIN);
  const y0 = Math.floor(top - MARGIN);
  const width = Math.ceil(right + MARGIN) - x0;
  const height = Math.ceil(bottom + MARGIN) - y0;

  const body = [
    `<rect x="${x0}" y="${y0}" width="${width}" height="${height}" fill="${palette.background}"/>`,
    ...lines.map(
      (points) =>
        `<path d="${roundedPath(points)}" fill="none" stroke="${palette.line}" stroke-width="1.25"/>`,
    ),
    ...lines.map((points) => endsSvg(points, palette)),
    ...cards.map((card) => cardSvg(card, at(card.id), palette)),
  ];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x0} ${y0} ${width} ${height}">` +
    body.join("") +
    `</svg>`;
  return { svg, width, height };
}
