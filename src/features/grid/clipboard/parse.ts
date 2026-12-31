/**
 * Rows from clipboard text (ANG-28): TSV as Excel and Sheets copy it, or CSV, mapped onto the
 * columns of a table. Pure functions, no imports from the app, so they run under Node tests.
 */
import type { CellValue } from "../editing/changes.ts";
import { checkValue } from "../editing/checkValue.ts";
import { normalize, type EditorKind } from "../editing/editorKind.ts";

export interface ParsedField {
  text: string;
  /** It was written in quotes, so an empty one is an empty string, not "nothing". */
  quoted: boolean;
}

/**
 * Tab (Excel, Sheets) or comma (CSV), from the first row alone and outside quotes, so a tab or
 * comma inside a value doesn't decide it. A single column has neither: tab.
 */
export function detectDelimiter(text: string): "\t" | "," {
  let tabs = 0;
  let commas = 0;
  let inQuotes = false;
  for (const c of text) {
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (c === "\n" || c === "\r")) break;
    else if (!inQuotes && c === "\t") tabs++;
    else if (!inQuotes && c === ",") commas++;
  }
  return tabs > 0 || commas === 0 ? "\t" : ",";
}

/**
 * Split text into rows of fields, RFC 4180 style: a field may be in quotes, a doubled quote
 * inside is one quote, and tabs, commas and line breaks in quotes are part of the value. Blank
 * lines are dropped.
 */
export function parseDelimited(source: string, delimiter: "\t" | ","): ParsedField[][] {
  const rows: ParsedField[][] = [];
  let row: ParsedField[] = [];
  let value = "";
  let quoted = false;
  let inQuotes = false;
  let touched = false; // something was read into the current field or row

  const endField = () => {
    row.push({ text: value, quoted });
    value = "";
    quoted = false;
    touched = true;
  };
  const endRow = () => {
    // A line with nothing on it is not a row of one empty field.
    if (touched || row.length > 0) {
      endField();
      const blank = row.length === 1 && !row[0]?.quoted && row[0]?.text.trim() === "";
      if (!blank) rows.push(row);
    }
    row = [];
    touched = false;
  };

  for (let i = 0; i < source.length; i++) {
    const c = source.charAt(i);
    if (inQuotes) {
      if (c === '"') {
        if (source.charAt(i + 1) === '"') {
          value += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        value += c;
      }
    } else if (c === '"' && value === "" && !quoted) {
      inQuotes = true;
      quoted = true;
      touched = true;
    } else if (c === delimiter) {
      endField();
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source.charAt(i + 1) === "\n") i++;
      endRow();
    } else {
      value += c;
      touched = true;
    }
  }
  endRow();
  return rows;
}

export interface PasteColumn {
  name: string;
  kind: EditorKind;
  typeOid: number;
  typeName: string;
  /** Generated, or `GENERATED ALWAYS AS IDENTITY`: the server refuses a value. */
  writable: boolean;
  /** It has a default, or an identity: an empty cell of a new row means "use it". */
  hasDefault: boolean;
  nullable: boolean;
}

/** `new`: every line is a new row. `over`: the lines take the place of what is in the table. */
export type PasteMode = "new" | "over";

export const MAX_PASTE_ROWS = 10_000;

/** The lines of clipboard text, or why there is nothing to do with them. */
export function readLines(source: string): ParsedField[][] | string {
  const lines = parseDelimited(source, detectDelimiter(source));
  if (lines.length === 0) return "The clipboard has no rows to paste.";
  if (lines.length > MAX_PASTE_ROWS) {
    return `That is ${lines.length.toLocaleString("en-US")} rows; paste at most ${MAX_PASTE_ROWS.toLocaleString("en-US")} at a time.`;
  }
  return lines;
}

/** What two names have in common that mean the same column: `Created At` and `created_at`. */
export const plain = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, "_");

/** Which column each field goes to; `null`: it is left out. A column is never there twice. */
export type Mapping = readonly (string | null)[];

/** Each field to the column it is named after. */
export function mapByName(
  names: readonly ParsedField[],
  columns: readonly PasteColumn[],
): (string | null)[] {
  const taken = new Set<string>();
  return names.map(({ text }) => {
    const free = columns.filter((c) => c.writable && !taken.has(c.name));
    const found =
      free.find((c) => c.name === text.trim()) ?? free.find((c) => plain(c.name) === plain(text));
    if (!found) return null;
    taken.add(found.name);
    return found.name;
  });
}

/** Field 1 to the column `start`, field 2 to the next one, as they are on screen. */
export const mapByPosition = (
  width: number,
  shown: readonly PasteColumn[],
  start = 0,
): (string | null)[] =>
  Array.from({ length: width }, (_, i) => {
    const column = shown[start + i];
    return column?.writable ? column.name : null;
  });

/**
 * Is this line the names of columns? When all of its fields are, or at least two and half of
 * them: a spreadsheet may have columns the table doesn't.
 */
export function isHeader(line: readonly ParsedField[], columns: readonly PasteColumn[]): boolean {
  const names = new Set(columns.map((c) => plain(c.name)));
  const known = new Set(line.map((f) => plain(f.text)).filter((name) => names.has(name))).size;
  return known > 0 && (known === line.length || (known >= 2 && known * 2 >= line.length));
}

/** Send `field` to `column`; the field that went there is left out. */
export const remap = (mapping: Mapping, field: number, column: string | null): Mapping =>
  mapping.map((now, i) => (i === field ? column : now === column ? null : now));

export interface PasteProblem {
  /** Which line, counted without the header. */
  row: number;
  field: number;
  column: string;
  message: string;
}

export interface PastePlan {
  /** What each line sets, by column. Columns that aren't in it stay as they are. */
  rows: Record<string, CellValue>[];
  /** Values the column doesn't take. They are in `rows` all the same, to be put right there. */
  problems: PasteProblem[];
}

function valueOf(field: ParsedField, column: PasteColumn, mode: PasteMode): CellValue {
  if (field.text !== "") return { kind: "value", text: normalize(column.kind, field.text) };
  // `""` is an empty text, but in a number or date column it is not a value.
  if (field.quoted && (column.kind === "text" || column.kind === "userType")) {
    return { kind: "value", text: "" };
  }
  return mode === "new" && column.hasDefault ? { kind: "default" } : { kind: "null" };
}

function problemOf(value: CellValue, column: PasteColumn): string | null {
  if (value.kind === "null") return column.nullable ? null : "It can't be NULL.";
  // An empty text fits wherever `valueOf` lets one through.
  if (value.kind === "default" || value.text === "") return null;
  return checkValue(column.kind, column, value.text);
}

/** What pasting `body` this way would set, and what of it doesn't fit. */
export function planPaste(
  body: readonly (readonly ParsedField[])[],
  mapping: Mapping,
  columns: readonly PasteColumn[],
  mode: PasteMode,
): PastePlan {
  const byName = new Map(columns.map((c) => [c.name, c]));
  const targets = mapping.map((name) => (name === null ? undefined : byName.get(name)));
  const problems: PasteProblem[] = [];
  const rows = body.map((fields, row) => {
    const values: Record<string, CellValue> = {};
    targets.forEach((column, i) => {
      const field = fields[i];
      if (!column || !field) return; // a short line says nothing about the other columns
      const value = valueOf(field, column, mode);
      const message = problemOf(value, column);
      if (message) problems.push({ row, field: i, column: column.name, message });
      values[column.name] = value;
    });
    return values;
  });
  return { rows, problems };
}
