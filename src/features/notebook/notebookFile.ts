/**
 * The file of a SQL notebook (ANG-117): what it holds, how it is written, and a reader that
 * trusts nothing in it. Pure; no imports from aliases (unit-tested in Node).
 *
 * A notebook is JSON: `format`, `version`, a title, a hint of the connection it was written
 * for, and its cells. A cell is Markdown or SQL; a SQL cell can keep the last result it had.
 * The file is the person's, so it can be edited by hand or damaged: the reader refuses what it
 * can't make sense of, with a reason, and drops only the cells and results that are bad.
 */

export const NOTEBOOK_FORMAT = "angkordb-notebook";
/** The version this build writes, and the newest it reads. */
export const NOTEBOOK_VERSION = 1;
export const NOTEBOOK_EXTENSION = "angkordb-notebook";

export const MAX_CELLS = 500;
export const MAX_TEXT = 200_000;
export const MAX_TITLE = 200;
/** A saved result is only a look at the last run: this much of it is kept. */
export const MAX_RESULT_ROWS = 200;
export const MAX_RESULT_COLUMNS = 100;
export const MAX_RESULT_CELL = 1_000;

/** The last result of a SQL cell, cut to what is worth keeping in a file. */
export interface NotebookResult {
  columns: string[];
  rows: (string | null)[][];
  /** The rows the statement gave, which can be more than are kept in `rows`. */
  rowCount: number;
  /** Some rows, columns or text of a cell were left out of what is kept. */
  truncated: boolean;
  /** ISO 8601. */
  ranAt: string;
  durationMs: number | null;
  /** The statement failed: the message, and no rows. */
  error: string | null;
  /** What a statement without rows did, as the server says it: "UPDATE 3". */
  message: string | null;
  /**
   * The SQL that was run, to tell when the cell's text has changed since. Kept in memory only:
   * it is never written to a file, where an edit could not take a secret back out of it.
   */
  ranSql: string | null;
  /** The file said the cell's text had changed after this result was made. */
  stale: boolean;
}

/** The cell's text is no longer what gave its result: the result may not match any more. */
export function isStale(cell: NotebookCell): boolean {
  if (cell.kind !== "sql" || cell.result === null) return false;
  return cell.result.stale || (cell.result.ranSql !== null && cell.result.ranSql !== cell.text);
}

export type NotebookCell =
  | { id: string; kind: "markdown"; text: string }
  | { id: string; kind: "sql"; text: string; result: NotebookResult | null };

export interface Notebook {
  title: string;
  /** Where it was written, as a hint for picking a connection; never a way to connect. */
  connection: { name: string; database: string | null } | null;
  cells: NotebookCell[];
}

export type ParsedNotebook =
  | {
      ok: true;
      notebook: Notebook;
      /** Cells that were left out because they were damaged. */
      skippedCells: number;
      /** Saved results that were left out because they were damaged. */
      droppedResults: number;
    }
  | { ok: false; error: string };

let counter = 0;
/** An id for a cell: only unique within the page, never written to the file. */
export function newCellId(): string {
  counter += 1;
  return `cell-${Date.now().toString(36)}-${counter}`;
}

export function emptyNotebook(title = "Untitled"): Notebook {
  return {
    title,
    connection: null,
    cells: [{ id: newCellId(), kind: "sql", text: "", result: null }],
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const cut = (text: string, max: number): string => {
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join("") : text;
};

/** A result as it is kept: at most so many rows, columns and characters. */
export function capResult(result: NotebookResult): NotebookResult {
  const columns = result.columns.slice(0, MAX_RESULT_COLUMNS).map((c) => cut(c, MAX_RESULT_CELL));
  let truncated = result.truncated || result.columns.length > columns.length;
  const rows = result.rows.slice(0, MAX_RESULT_ROWS).map((row) =>
    row.slice(0, MAX_RESULT_COLUMNS).map((cell) => {
      if (cell === null) return null;
      const short = cut(cell, MAX_RESULT_CELL);
      if (short.length !== cell.length) truncated = true;
      return short;
    }),
  );
  if (result.rows.length > rows.length) truncated = true;
  return {
    ...result,
    columns,
    rows,
    truncated,
    rowCount: Math.max(result.rowCount, result.rows.length),
    error: result.error === null ? null : cut(result.error, MAX_TEXT),
  };
}

function readResult(value: unknown): NotebookResult | null {
  if (!isRecord(value)) return null;
  const { columns, rows, rowCount, truncated, ranAt, durationMs, error, message, stale } = value;
  if (!Array.isArray(columns) || !columns.every((c) => typeof c === "string")) return null;
  if (!Array.isArray(rows)) return null;
  const readRows: (string | null)[][] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) return null;
    if (!row.every((c) => c === null || typeof c === "string")) return null;
    readRows.push(row as (string | null)[]);
  }
  if (typeof ranAt !== "string" || Number.isNaN(Date.parse(ranAt))) return null;
  return capResult({
    columns,
    rows: readRows,
    rowCount:
      typeof rowCount === "number" && Number.isFinite(rowCount) && rowCount >= 0
        ? Math.floor(rowCount)
        : readRows.length,
    truncated: truncated === true,
    ranAt,
    durationMs:
      typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
        ? durationMs
        : null,
    error: typeof error === "string" ? error : null,
    message: typeof message === "string" ? cut(message, MAX_TITLE) : null,
    // Whatever SQL a file carries is ignored: only the file's own word that it is stale counts.
    ranSql: null,
    stale: stale === true,
  });
}

/**
 * Read the text of a notebook file. A file that isn't a notebook, or is of a version this build
 * can't read, is refused with the reason; a damaged cell or result is left out and counted.
 */
export function parseNotebook(text: string, makeId: () => string = newCellId): ParsedNotebook {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "The file is damaged: it is not valid JSON, so it can't be opened as a notebook.",
    };
  }
  if (!isRecord(data) || data["format"] !== NOTEBOOK_FORMAT) {
    return { ok: false, error: "This file is not an AngkorDB notebook." };
  }
  const version = data["version"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: "The file is damaged: its version is missing or not valid." };
  }
  if (version > NOTEBOOK_VERSION) {
    return {
      ok: false,
      error: `This notebook was saved by a newer AngkorDB (notebook format ${version}); this one opens up to format ${NOTEBOOK_VERSION}. Update AngkorDB to open it.`,
    };
  }
  const cellList = data["cells"];
  if (!Array.isArray(cellList)) {
    return { ok: false, error: "The file is damaged: it has no list of cells." };
  }

  const title = typeof data["title"] === "string" ? data["title"].trim() : "";
  const hint = data["connection"];
  const connection =
    isRecord(hint) && typeof hint["name"] === "string" && hint["name"] !== ""
      ? {
          name: cut(hint["name"], MAX_TITLE),
          database: typeof hint["database"] === "string" ? cut(hint["database"], MAX_TITLE) : null,
        }
      : null;

  const cells: NotebookCell[] = [];
  let skippedCells = 0;
  let droppedResults = 0;
  for (const raw of cellList) {
    if (cells.length >= MAX_CELLS) {
      skippedCells += 1;
      continue;
    }
    if (!isRecord(raw) || typeof raw["text"] !== "string" || raw["text"].length > MAX_TEXT) {
      skippedCells += 1;
      continue;
    }
    if (raw["kind"] === "markdown") {
      cells.push({ id: makeId(), kind: "markdown", text: raw["text"] });
    } else if (raw["kind"] === "sql") {
      const result =
        raw["result"] === undefined || raw["result"] === null ? null : readResult(raw["result"]);
      if (result === null && raw["result"] !== undefined && raw["result"] !== null)
        droppedResults += 1;
      cells.push({ id: makeId(), kind: "sql", text: raw["text"], result });
    } else {
      skippedCells += 1;
    }
  }
  return {
    ok: true,
    notebook: {
      title: cut(title === "" ? "Untitled" : title, MAX_TITLE),
      connection,
      cells,
    },
    skippedCells,
    droppedResults,
  };
}

/**
 * What a file holds of a result: a fixed list of fields, with "stale" worked out now. The SQL
 * that was run is left out, so nothing that was edited out of a cell stays behind in the file.
 */
function fileResult(cell: NotebookCell): object {
  if (cell.kind !== "sql" || cell.result === null) return {};
  const r = capResult(cell.result);
  return {
    columns: r.columns,
    rows: r.rows,
    rowCount: r.rowCount,
    truncated: r.truncated,
    ranAt: r.ranAt,
    durationMs: r.durationMs,
    error: r.error,
    message: r.message,
    stale: isStale(cell),
  };
}

/** The text of the file for a notebook: results cut to what is kept, ids left out. */
export function serializeNotebook(notebook: Notebook): string {
  const file = {
    format: NOTEBOOK_FORMAT,
    version: NOTEBOOK_VERSION,
    title: notebook.title,
    connection: notebook.connection,
    cells: notebook.cells.map((cell) =>
      cell.kind === "markdown"
        ? { kind: "markdown", text: cell.text }
        : {
            kind: "sql",
            text: cell.text,
            result: cell.result === null ? null : fileResult(cell),
          },
    ),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** "report" from "/Users/me/notes/report.angkordb-notebook". */
export function titleFromPath(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  const suffix = `.${NOTEBOOK_EXTENSION}`;
  const bare = name.toLowerCase().endsWith(suffix) ? name.slice(0, -suffix.length) : name;
  return bare === "" ? "Untitled" : bare;
}

/** Whether two notebooks hold the same thing, ignoring cell ids: what "unsaved" is judged by. */
export function sameNotebook(a: Notebook, b: Notebook): boolean {
  return serializeNotebook(a) === serializeNotebook(b);
}
