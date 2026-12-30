/** What a card shows from how far away, and how big its name can be. Pure (tested in Node). */

/**
 * `near`: every column. `middle`: the name and the key columns. `far`: only the name, over the
 * whole card. The card's box and the places its lines end never change with it.
 */
export type Distance = "near" | "middle" | "far";

export function distanceAt(zoom: number): Distance {
  if (zoom >= 0.8) return "near";
  return zoom >= 0.5 ? "middle" : "far";
}

/** Width of a letter against its size, for the interface font in semibold. A bit too wide, so a
 *  name never sticks out. */
const LETTER = 0.57;
const LINE = 1.15;
const SMALLEST = 8;
const LARGEST = 72;

/** Where a name may go on to the next line: after `_`, `.` or `-`, and before a capital. */
const pieces = (name: string) =>
  name.split(/(?<=[_.-])(?=[^_.-])|(?<=[\p{Ll}\d])(?=\p{Lu})/u).filter(Boolean);

function wrap(parts: readonly string[], letters: number): string[] | null {
  const lines: string[] = [];
  let line = "";
  for (const part of parts) {
    if (part.length > letters) return null;
    if (line.length + part.length <= letters) line += part;
    else {
      lines.push(line);
      line = part;
    }
  }
  return [...lines, line];
}

/** The largest size at which `name` fits in a box, and its lines at that size. */
export function fitName(
  name: string,
  width: number,
  height: number,
  largest = LARGEST,
): { size: number; lines: string[] } {
  const parts = pieces(name);
  for (let size = largest; size > SMALLEST; size--) {
    const lines = wrap(parts, Math.floor(width / (size * LETTER)));
    if (lines && lines.length * size * LINE <= height) return { size, lines };
  }
  return { size: SMALLEST, lines: [name] };
}
