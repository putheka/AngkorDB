/**
 * What can be done with one cell (ANG-217): the same list for its menu, the right click, the keys
 * and ⌘K, so that none of them lacks something. Pure (unit-tested in Node).
 */
import type { NotebookCell } from "./notebookFile.ts";

/** Also the ids of the commands, for the keys and ⌘K. */
export type CellCommand =
  | "notebook.runCell"
  | "notebook.runFrom"
  | "notebook.turnInto"
  | "notebook.addSql"
  | "notebook.addText"
  | "notebook.cellUp"
  | "notebook.cellDown"
  | "notebook.deleteCell";

export const CELL_COMMANDS: readonly CellCommand[] = [
  "notebook.runCell",
  "notebook.runFrom",
  "notebook.turnInto",
  "notebook.addSql",
  "notebook.addText",
  "notebook.cellUp",
  "notebook.cellDown",
  "notebook.deleteCell",
];

export interface CellEntry {
  id: CellCommand;
  label: string;
  disabled: boolean;
}

/** In groups, with a line between them. What makes no sense for the cell is left out. */
export function cellEntries(
  cell: NotebookCell,
  index: number,
  count: number,
  busy: boolean,
): CellEntry[][] {
  const sql = cell.kind === "sql";
  const entry = (id: CellCommand, label: string, disabled = false): CellEntry => ({
    id,
    label,
    disabled,
  });
  return [
    sql
      ? [
          entry("notebook.runCell", "Run", busy || cell.text.trim() === ""),
          entry("notebook.runFrom", "Run from here down", busy),
        ]
      : [],
    [
      entry("notebook.addSql", "Add SQL below"),
      entry("notebook.addText", "Add text below"),
      entry("notebook.turnInto", sql ? "Turn into text" : "Turn into SQL"),
    ],
    [
      entry("notebook.cellUp", "Move up", index === 0),
      entry("notebook.cellDown", "Move down", index === count - 1),
    ],
    [entry("notebook.deleteCell", sql ? "Delete SQL cell" : "Delete text")],
  ].filter((group) => group.length > 0);
}

/** Can this be done with the cell now? */
export const canDo = (groups: readonly CellEntry[][], id: CellCommand): boolean =>
  groups.some((group) => group.some((e) => e.id === id && !e.disabled));
