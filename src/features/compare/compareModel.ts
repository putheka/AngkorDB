import type { DataCompareRequest, DataCompareStatus, Difference, DifferenceKind } from "@/bindings";

import type { Condition } from "../grid/fkNavigation.ts";
import type { CompareSpec } from "./compareSetup.ts";

/** The groups of rows the summary counts. `same` has a count but no rows to show. */
export type Chip = DifferenceKind | "same";

export const LISTED_CHIPS: DifferenceKind[] = ["onlySource", "onlyTarget", "changed"];

/** Rows per page of the compare, and the differences kept: what the screen asks the backend for. */
const MAX_DIFFERENCES = 1_000;

export function toRequest(spec: CompareSpec): DataCompareRequest {
  return {
    source: { schema: spec.source.schema, table: spec.source.table },
    target: {
      connectionId: spec.target.connectionId,
      schema: spec.target.schema,
      table: spec.target.table,
    },
    key: spec.key,
    columns: spec.columns,
    filter: spec.where,
    maxRows: null,
    pageSize: null,
    maxDifferences: MAX_DIFFERENCES,
  };
}

/** How many rows are in each group. */
export function counts(status: DataCompareStatus): Record<Chip, number> {
  return {
    onlySource: status.onlySource,
    onlyTarget: status.onlyTarget,
    changed: status.changed,
    same: status.same,
  };
}

/** The differences of one group, or all of them when none is chosen. */
export function visible(differences: Difference[], chip: DifferenceKind | null): Difference[] {
  return chip === null ? differences : differences.filter((d) => d.kind === chip);
}

/** Per compared column: do the two sides differ? Only a changed row has any that do. */
export function changedCells(difference: Difference, columns: number): boolean[] {
  const flags = Array.from({ length: columns }, () => false);
  if (difference.kind !== "changed" || !difference.source || !difference.target) return flags;
  for (let i = 0; i < columns; i++) {
    flags[i] = (difference.source[i] ?? null) !== (difference.target[i] ?? null);
  }
  return flags;
}

/** What to filter a table on to show exactly this row, or `null` when a key value is missing. */
export function keyCondition(keyColumns: string[], difference: Difference): Condition[] | null {
  if (keyColumns.length === 0 || difference.key.length !== keyColumns.length) return null;
  return keyColumns.map((column, i) => ({ column, value: difference.key[i] ?? "" }));
}

/** Which side a row can be opened on: where it is, and so where it can be shown. */
export function sidesOf(kind: DifferenceKind): { source: boolean; target: boolean } {
  return { source: kind !== "onlyTarget", target: kind !== "onlySource" };
}

export const KIND_LABEL: Record<DifferenceKind, string> = {
  onlySource: "Only in source",
  onlyTarget: "Only in target",
  changed: "Changed",
};

/** "1,200" */
export function n(count: number): string {
  return count.toLocaleString("en-US");
}

/** The line under the buttons while it runs and after. */
export function progressText(status: DataCompareStatus): string {
  const read = `${n(status.sourceRead)} source rows and ${n(status.targetRead)} target rows read`;
  switch (status.state) {
    case "running":
      return `Comparing… ${read}`;
    case "done":
      return `Compared: ${read}`;
    case "cancelled":
      return `Stopped: ${read}`;
    case "failed":
      return `Failed after ${read}`;
  }
}

/** Notes that explain why the list is not the whole story, in the order they matter. */
export function notes(status: DataCompareStatus, listed: number): string[] {
  const out: string[] = [];
  if (status.stoppedAt !== null)
    out.push(
      `Stopped at ${n(status.stoppedAt)} rows per table: rows after that aren't compared, so the counts cover only the start of each table.`,
    );
  if (status.moreDifferences > 0)
    out.push(
      `Showing the first ${n(listed)} differences; ${n(status.moreDifferences)} more are counted but not listed. Narrow the comparison with a filter to see them.`,
    );
  return out;
}

/** A cell as shown: NULL is told apart from an empty string. */
export function cellText(value: string | null | undefined): { text: string; empty: boolean } {
  if (value === null || value === undefined) return { text: "NULL", empty: true };
  if (value === "") return { text: "(empty)", empty: true };
  return { text: value, empty: false };
}
