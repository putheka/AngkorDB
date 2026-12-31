/** Changes to a notebook's cells (ANG-118). Pure: each returns a new notebook (unit-tested in Node). */
import {
  MAX_CELLS,
  MAX_TEXT,
  newCellId,
  type Notebook,
  type NotebookCell,
  type NotebookResult,
} from "./notebookFile.ts";

const indexOf = (notebook: Notebook, id: string) => notebook.cells.findIndex((c) => c.id === id);

const blank = (kind: NotebookCell["kind"]): NotebookCell =>
  kind === "markdown"
    ? { id: newCellId(), kind: "markdown", text: "" }
    : { id: newCellId(), kind: "sql", text: "", result: null };

/** A new empty cell after the cell `afterId`, or at the end when `afterId` is `null`. */
export function addCell(
  notebook: Notebook,
  kind: NotebookCell["kind"],
  afterId: string | null,
): { notebook: Notebook; id: string | null } {
  if (notebook.cells.length >= MAX_CELLS) return { notebook, id: null };
  const cell = blank(kind);
  const found = afterId === null ? -1 : indexOf(notebook, afterId);
  // A cell that isn't there (or none given) means the end.
  const at = found === -1 ? notebook.cells.length : found + 1;
  const cells = [...notebook.cells];
  cells.splice(at, 0, cell);
  return { notebook: { ...notebook, cells }, id: cell.id };
}

/** A cell that was removed, back at its place. */
export function restoreCell(notebook: Notebook, cell: NotebookCell, at: number): Notebook {
  if (indexOf(notebook, cell.id) !== -1 || notebook.cells.length >= MAX_CELLS) return notebook;
  const cells = [...notebook.cells];
  cells.splice(Math.max(0, at), 0, cell);
  return { ...notebook, cells };
}

export function removeCell(notebook: Notebook, id: string): Notebook {
  if (indexOf(notebook, id) === -1) return notebook;
  return { ...notebook, cells: notebook.cells.filter((c) => c.id !== id) };
}

/** One place up (`-1`) or down (`1`); the same notebook at either end. */
export function moveCell(notebook: Notebook, id: string, direction: 1 | -1): Notebook {
  const from = indexOf(notebook, id);
  return from === -1 ? notebook : placeCell(notebook, id, from + direction);
}

/** The cell at place `to`; the same notebook when it is there already. */
export function placeCell(notebook: Notebook, id: string, to: number): Notebook {
  const from = indexOf(notebook, id);
  const cell = notebook.cells[from];
  if (!cell || to === from || to < 0 || to >= notebook.cells.length) return notebook;
  const cells = notebook.cells.filter((c) => c.id !== id);
  cells.splice(to, 0, cell);
  return { ...notebook, cells };
}

/** New text for a cell. A SQL cell's result stays: it says what the text was when it ran. */
export function setCellText(notebook: Notebook, id: string, text: string): Notebook {
  const cell = notebook.cells.find((c) => c.id === id);
  if (!cell || cell.text === text || text.length > MAX_TEXT) return notebook;
  return {
    ...notebook,
    cells: notebook.cells.map((c) => (c.id === id ? { ...c, text } : c)),
  };
}

/** Markdown becomes SQL and the other way round; a result is dropped with the change. */
export function setCellKind(notebook: Notebook, id: string, kind: NotebookCell["kind"]): Notebook {
  const cell = notebook.cells.find((c) => c.id === id);
  if (!cell || cell.kind === kind) return notebook;
  const next: NotebookCell =
    kind === "markdown"
      ? { id, kind, text: cell.text }
      : { id, kind, text: cell.text, result: null };
  return { ...notebook, cells: notebook.cells.map((c) => (c.id === id ? next : c)) };
}

/** The result of a SQL cell's last run (`null` clears it). */
export function setCellResult(
  notebook: Notebook,
  id: string,
  result: NotebookResult | null,
): Notebook {
  const cell = notebook.cells.find((c) => c.id === id);
  if (!cell || cell.kind !== "sql") return notebook;
  return {
    ...notebook,
    cells: notebook.cells.map((c) => (c.id === id ? { ...c, result } : c)),
  };
}

export function setTitle(notebook: Notebook, title: string): Notebook {
  const clean = title.trim();
  return clean === "" || clean === notebook.title ? notebook : { ...notebook, title: clean };
}
