import type { AppError, CellValue, ChangePlace, ColumnInfo } from "../../../bindings.ts";
import { toTableChanges, type ChangeSet } from "./changes.ts";
import { checkValue } from "./checkValue.ts";
import { editorKindOf } from "./editorKind.ts";

/** A staged value that will not be saved the way it is. */
export interface Problem {
  /** The row: `key` as in `ChangeSet.updates`, `id` as in `ChangeSet.inserts`. */
  row: { kind: "page"; key: string } | { kind: "new"; id: string };
  /** `id 7`, `New row 2`. */
  rowName: string;
  column: string;
  message: string;
  /** Postgres refuses it for sure. Not so for a missing value: a trigger may fill it in. */
  sure: boolean;
}

/** A cell of the grid, as a key: `row` is an index into the page. */
export const problemKey = (
  target: { kind: "page"; row: number } | { kind: "new"; id: string },
  column: string,
) => (target.kind === "new" ? `n:${target.id}:${column}` : `p:${target.row}:${column}`);

type CheckableColumn = Pick<
  ColumnInfo,
  "name" | "typeOid" | "typeName" | "nullable" | "defaultValue" | "identity" | "generated"
>;

export const nameOfRow = (ref: ChangeSet["updates"][string]["ref"]) =>
  ref.kind === "ctid"
    ? `Row at ${ref.ctid}`
    : ref.columns.map((name, i) => `${name} ${ref.values[i] ?? ""}`).join(", ");

function problemOf(column: CheckableColumn, value: CellValue): string | null {
  if (value.kind === "value") return checkValue(editorKindOf(column), column, value.text);
  if (value.kind === "null" && !column.nullable) return "It can't be NULL. Type a value.";
  return null;
}

/** Everything staged that can be seen to fail before it is sent. */
export function findProblems(changes: ChangeSet, columns: readonly CheckableColumn[]): Problem[] {
  const problems: Problem[] = [];
  const byName = new Map(columns.map((c) => [c.name, c]));
  const check = (row: Problem["row"], rowName: string, values: Record<string, CellValue>) => {
    for (const [name, value] of Object.entries(values)) {
      const column = byName.get(name);
      const message = column && problemOf(column, value);
      if (message) problems.push({ row, rowName, column: name, message, sure: true });
    }
  };
  changes.inserts.forEach(({ id, values }, i) => {
    const row = { kind: "new", id } as const;
    check(row, `New row ${i + 1}`, values);
    for (const column of columns) {
      const filled = column.nullable || column.defaultValue !== null || column.identity !== null;
      if (filled || column.generated || column.name in values) continue;
      problems.push({
        row,
        rowName: `New row ${i + 1}`,
        column: column.name,
        message: "It has no value yet, and the table needs one.",
        sure: false,
      });
    }
  });
  for (const change of Object.values(changes.updates)) {
    if (change.key in changes.deletes) continue;
    check({ kind: "page", key: change.key }, nameOfRow(change.ref), change.values);
  }
  return problems;
}

/** The refusal in the words that are about the cell; which change it was is seen in the grid. */
export function refusalText({ message, place }: Pick<AppError, "message" | "place">): string {
  if (place?.rule) return `It breaks the rule ${place.rule.name}: ${place.rule.definition}`;
  return /failed: (.+) — nothing was saved\.$/s.exec(message)?.[1] ?? message;
}

/** The cells the server's refusal is about. None when it is about a deleted row. */
export function refusedCells(changes: ChangeSet, place: ChangePlace, message: string): Problem[] {
  const about = (row: Problem["row"], rowName: string, values: Record<string, CellValue>) => {
    // A rule over several columns is broken by those that were changed.
    const changed = place.columns.filter((name) => name in values);
    return (changed.length > 0 ? changed : place.columns.slice(0, 1)).map((column) => ({
      row,
      rowName,
      column,
      message,
      sure: true,
    }));
  };
  if (place.kind === "insert") {
    const row = changes.inserts[place.index];
    return row ? about({ kind: "new", id: row.id }, `New row ${place.index + 1}`, row.values) : [];
  }
  if (place.kind === "delete") return [];
  // Counted among the updates that were sent: those of rows to be deleted were not.
  const sent = toTableChanges(changes).updates[place.index]?.row;
  const change = Object.values(changes.updates).find((c) => c.ref === sent);
  return change
    ? about({ kind: "page", key: change.key }, nameOfRow(change.ref), change.values)
    : [];
}
