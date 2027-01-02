/** What dropping files on the window does (pure, so it can be tested). */
import { fileName } from "../../lib/paths.ts";

/** The extensions the import dialog reads. */
const IMPORTABLE = ["csv", "tsv", "txt", "json", "ndjson", "jsonl"];

export function isImportable(path: string): boolean {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  // `.csv` alone is a hidden file with no extension.
  return dot > 0 && IMPORTABLE.includes(name.slice(dot + 1).toLowerCase());
}

/** The file to import out of what was dropped: the first one that can be, and how many were left. */
export function chooseDropped(paths: readonly string[]): { path: string | null; left: number } {
  const path = paths.find(isImportable) ?? null;
  return { path, left: path === null ? paths.length : paths.length - 1 };
}

/** What the front tab is, as far as a drop is concerned. */
export interface DropTab {
  kind: string;
  schema?: string;
  name?: string;
  objectKind?: string;
}

/** Where a dropped file goes: into the table in front, or else as a new table. */
export function dropTarget(
  front: DropTab | null,
  currentSchema: string | null,
): { schema: string; table: string | null } {
  if (
    front?.kind === "table" &&
    (front.objectKind === "table" || front.objectKind === "partitionedTable") &&
    front.schema &&
    front.name
  ) {
    return { schema: front.schema, table: front.name };
  }
  return { schema: currentSchema ?? "public", table: null };
}

export interface DropPlace {
  schema: string;
  /** `null`: the file becomes a new table. */
  table: string | null;
}

/**
 * Where a file goes that is let go here: into the table of the sidebar under the pointer, or
 * into the one in front when it is over that. Anywhere else it becomes a new table.
 */
export function dropPlace(
  under: { row: DropPlace | null; overSidebar: boolean },
  front: DropTab | null,
  currentSchema: string | null,
): DropPlace {
  if (under.row) return under.row;
  return dropTarget(under.overSidebar ? null : front, currentSchema);
}

/** What letting go will do: `New table from orders.csv`, `Add to users`. */
export function dropPrompt(place: DropPlace, path: string): string {
  return place.table === null ? `New table from ${fileName(path)}` : `Add to ${place.table}`;
}

/** The line shown when a drop can't be used. */
export function refusal(paths: readonly string[]): string {
  return paths.length === 1
    ? "That file can't be imported. Use a CSV, TSV or JSON file."
    : "None of those files can be imported. Use a CSV, TSV or JSON file.";
}
