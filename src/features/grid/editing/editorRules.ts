/** Small rules of the cell editors (ANG-193). Pure (unit-tested in Node). */
import type { CellValue } from "./changes.ts";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Around an editor: it never touches the window's edge. */
const EDGE = 8;

/** Over the cell, and moved as far as it takes to be fully in the window. */
export function placeOver(
  cell: Box,
  size: { width: number; height: number },
  area: { width: number; height: number },
): { left: number; top: number; maxHeight: number } {
  const inside = (at: number, length: number, room: number) =>
    Math.max(EDGE, Math.min(at, room - length - EDGE));
  return {
    left: inside(cell.x, size.width, area.width),
    top: inside(cell.y, size.height, area.height),
    maxHeight: area.height - 2 * EDGE,
  };
}

/** Space on a yes/no: yes, no, NULL where it may be empty, and yes again. */
export function nextBoolean(value: CellValue, nullable: boolean): CellValue {
  if (value.kind === "value" && value.text === "true") return { kind: "value", text: "false" };
  if (value.kind === "value" && value.text === "false" && nullable) return { kind: "null" };
  return { kind: "value", text: "true" };
}

/** What a key stands for in a yes/no: `t`, `y`, `1`, `f`, `n`, `0`. */
export function booleanOfKey(key: string): "true" | "false" | null {
  if (/^[ty1]$/i.test(key)) return "true";
  return /^[fn0]$/i.test(key) ? "false" : null;
}

/** The labels that have the typed text in them, those that start with it first. */
export function matchingLabels(labels: readonly string[], typed: string): string[] {
  const query = typed.trim().toLowerCase();
  if (query === "") return [...labels];
  const found = labels.filter((label) => label.toLowerCase().includes(query));
  const starts = (label: string) => label.toLowerCase().startsWith(query);
  return [...found.filter(starts), ...found.filter((label) => !starts(label))];
}

/** Text that wants more room than the small box has. */
export const isLong = (text: string): boolean =>
  text.length > 300 || (text.match(/\n/g)?.length ?? 0) >= 8;

/** `text` for a LIKE pattern: its `%` and `_` are only themselves. */
export const likeText = (text: string): string => text.replace(/[\\%_]/g, "\\$&");
