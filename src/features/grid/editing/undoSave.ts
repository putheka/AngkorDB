import type { ColumnInfo, UndoData } from "../../../bindings.ts";
import { addNewRow, keyOf, setCell, type CellValue, type ChangeSet } from "./changes.ts";

type TextRow = (string | null)[];

/** What taking a save back came to: edits to stage, and what stays as it is. */
export interface UndoPlan {
  changes: ChangeSet;
  /** Rows put back, as edits that are not saved yet. */
  rows: number;
  /** Rows someone changed or removed since, or that have a newer edit here: left alone. */
  leftOut: number;
  /** Deleted rows that come back with a new id, because the server doesn't take the old one. */
  newIds: number;
}

/** The rows to look up before a save is taken back, in the order `planUndo` reads them. */
export const undoRefs = (undo: UndoData) => [
  ...undo.updated.map((u) => u.row),
  ...undo.inserted.map((i) => i.row),
  ...undo.deleted.map((d) => d.row),
];

const same = (a: TextRow | null | undefined, b: TextRow) =>
  a !== null && a !== undefined && a.length === b.length && a.every((cell, i) => cell === b[i]);

const asValue = (text: string | null): CellValue =>
  text === null ? { kind: "null" } : { kind: "value", text };

/**
 * The edits that take a save back, on top of what is staged now (ANG-188). `current` is what
 * `undoRefs` found: a row is only touched while it is exactly what the save made of it, so
 * nobody's later work is written over. Nothing is saved here.
 */
export function planUndo(
  undo: UndoData,
  current: readonly (TextRow | null)[],
  columns: readonly Pick<ColumnInfo, "name" | "generated" | "identity">[],
  staged: ChangeSet,
  newId: () => string,
): UndoPlan {
  let changes = staged;
  let rows = 0;
  let leftOut = 0;
  let newIds = 0;
  const info = new Map(columns.map((c) => [c.name, c]));
  const busy = (key: string) => key in staged.updates || key in staged.deletes;
  let at = 0;

  for (const { row, before, after } of undo.updated) {
    const now = current[at++];
    if (!same(now, after) || busy(keyOf(row))) {
      leftOut++;
      continue;
    }
    let touched = false;
    undo.columns.forEach((name, i) => {
      const column = info.get(name);
      const was = before[i] ?? null;
      const is = after[i] ?? null;
      // A generated column follows the others by itself.
      if (was === is || !column || column.generated || column.identity === "always") return;
      changes = setCell(changes, row, name, is, asValue(was));
      touched = true;
    });
    if (touched) rows++;
  }

  for (const { row, after } of undo.inserted) {
    const now = current[at++];
    const key = keyOf(row);
    if (!same(now, after) || busy(key)) {
      leftOut++;
      continue;
    }
    changes = { ...changes, deletes: { ...changes.deletes, [key]: row } };
    rows++;
  }

  for (const { before } of undo.deleted) {
    // Something has that key again.
    if (current[at++]) {
      leftOut++;
      continue;
    }
    const values: Record<string, CellValue> = {};
    let renumbered = false;
    undo.columns.forEach((name, i) => {
      const column = info.get(name);
      if (!column || column.generated) return;
      if (column.identity === "always") {
        renumbered = true;
        return;
      }
      values[name] = asValue(before[i] ?? null);
    });
    if (renumbered) newIds++;
    changes = addNewRow(changes, { id: newId(), values });
    rows++;
  }
  return { changes, rows, leftOut, newIds };
}

const rowsText = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "row" : "rows"}`;

/** What to say about it, and about what no undo can reach. */
export function describeUndo(
  plan: Omit<UndoPlan, "changes">,
  undo: Pick<UndoData, "triggers" | "cascades">,
  saveKey: string,
): { title: string; description: string } {
  const leftOut = `${rowsText(plan.leftOut)} left alone: changed since the save.`;
  if (plan.rows === 0) {
    return { title: "Nothing to undo", description: plan.leftOut > 0 ? leftOut : "" };
  }
  // First what is still to do, then what an undo doesn't reach.
  const notes = [`Not saved yet: check, then press ${saveKey}.`];
  if (plan.leftOut > 0) notes.push(leftOut);
  if (plan.newIds > 0) notes.push(`${rowsText(plan.newIds)} will get a new id.`);
  if (undo.cascades) notes.push("Linked rows in other tables don't come back.");
  if (undo.triggers) notes.push("What triggers did elsewhere stays.");
  return { title: `Put back ${rowsText(plan.rows)}`, description: notes.join(" ") };
}
