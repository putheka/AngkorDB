/**
 * Quick look (ANG-176): where the panel stands, and long values in pieces. Pure (unit-tested in
 * Node).
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Place {
  left: number;
  /** Under the cell or beside it: from the top. Above it: from the bottom, to touch the cell. */
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

const WIDTH = 420;
const HEIGHT = 360;
/** Less room than this under the cell, and it looks for another side. */
const ENOUGH = 200;
const GAP = 4;
/** Around it: it never touches the edge. */
const EDGE = 8;

/**
 * Beside the cell and never over it: under it, else above, else at the side with the most room.
 * `null` when the cell is not in view, or nothing would be readable.
 */
export function placeBeside(cell: Box, area: { width: number; height: number }): Place | null {
  const right = cell.x + cell.width;
  const end = cell.y + cell.height;
  if (right <= 0 || cell.x >= area.width || end <= 0 || cell.y >= area.height) return null;

  const wide = Math.min(WIDTH, area.width - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(cell.x, area.width - wide - EDGE));
  const under = area.height - end - GAP - EDGE;
  const above = cell.y - GAP - EDGE;
  const below: Place = { left, top: end + GAP, width: wide, maxHeight: Math.min(HEIGHT, under) };
  const over: Place = {
    left,
    bottom: area.height - cell.y + GAP,
    width: wide,
    maxHeight: Math.min(HEIGHT, above),
  };
  if (wide >= 120) {
    if (under >= ENOUGH) return below;
    if (above >= ENOUGH) return over;
  }

  // A low grid: beside the cell there may be more to see than in two lines under it.
  const atRight = area.width - right - GAP - EDGE;
  const atLeft = cell.x - GAP - EDGE;
  const side = Math.min(WIDTH, Math.max(atRight, atLeft));
  const tall = area.height - 2 * EDGE;
  if (side >= 200 && tall > Math.max(under, above)) {
    return {
      left: atRight >= atLeft ? right + GAP : cell.x - GAP - side,
      top: EDGE,
      width: side,
      maxHeight: Math.min(HEIGHT, tall),
    };
  }
  const best = under >= above ? below : over;
  return wide >= 120 && best.maxHeight >= 40 ? best : null;
}

export type LookKind = "null" | "default" | "empty" | "json" | "bytes" | "text";

/** A longer document is read as text: its tree would take a while, and nobody walks through it. */
export const LONGEST_JSON = 1_000_000;

export function lookKind(typeName: string, value: { kind: string; text?: string }): LookKind {
  if (value.kind === "null" || value.kind === "default") return value.kind;
  const text = value.text ?? "";
  if (text === "") return "empty";
  if (/^jsonb?$/.test(typeName) && text.length <= LONGEST_JSON) return "json";
  if (typeName === "bytea" && text.startsWith("\\x")) return "bytes";
  return "text";
}

export interface Piece {
  text: string;
  /** Where the next one starts; `null` at the end. */
  next: number | null;
}

/** A long text is put on the page in pieces of about this many characters. */
const PIECE = 20_000;

/** The piece that starts at `from`: up to a line end or a space, so that it doesn't show. */
export function textPiece(text: string, from: number, size = PIECE): Piece {
  let end = from + size;
  if (end >= text.length) return { text: text.slice(from), next: null };
  const half = from + Math.floor(size / 2);
  const line = text.lastIndexOf("\n", end - 1);
  const space = text.lastIndexOf(" ", end - 1);
  if (line >= half) end = line + 1;
  else if (space >= half) end = space + 1;
  // Not through the middle of an emoji.
  else if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end += 1;
  return { text: text.slice(from, end), next: end < text.length ? end : null };
}

const BYTES_A_LINE = 8;
const LINES = 512;

/** How many bytes `\x48656c` is. */
export const byteCount = (text: string) => Math.max(0, Math.floor((text.length - 2) / 2));

/** `00000000  48 65 6c 6c 6f            Hello`, for the bytes from `from` on. */
export function hexPiece(text: string, from: number, lines = LINES): Piece {
  const total = byteCount(text);
  const end = Math.min(total, from + lines * BYTES_A_LINE);
  const out: string[] = [];
  for (let at = from; at < end; at += BYTES_A_LINE) {
    const bytes: string[] = [];
    let plain = "";
    for (let i = at; i < Math.min(end, at + BYTES_A_LINE); i++) {
      const hex = text.slice(2 + i * 2, 4 + i * 2);
      const code = parseInt(hex, 16);
      bytes.push(hex);
      plain += code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : ".";
    }
    const offset = at.toString(16).padStart(8, "0");
    out.push(`${offset}  ${bytes.join(" ").padEnd(BYTES_A_LINE * 3 - 1)}  ${plain}`);
  }
  return { text: out.join("\n"), next: end < total ? end : null };
}

/** The first `count` pieces. */
export function pieces(
  read: (from: number) => Piece,
  count: number,
): { texts: string[]; more: boolean } {
  const texts: string[] = [];
  let at: number | null = 0;
  while (at !== null && texts.length < count) {
    const piece: Piece = read(at);
    texts.push(piece.text);
    at = piece.next;
  }
  return { texts, more: at !== null };
}
