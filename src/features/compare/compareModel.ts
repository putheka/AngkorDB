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

/** What the two sides are called: by what tells them apart. */
export interface Ends {
  source: string;
  target: string;
}

export function endsOf(spec: CompareSpec, sourceName: string, targetName: string): Ends {
  if (sourceName !== targetName) return { source: sourceName, target: targetName };
  if (spec.source.table !== spec.target.table)
    return { source: spec.source.table, target: spec.target.table };
  return {
    source: `${spec.source.schema}.${spec.source.table}`,
    target: `${spec.target.schema}.${spec.target.table}`,
  };
}

export const kindLabel = (kind: DifferenceKind, ends: Ends): string =>
  kind === "changed" ? "Changed" : `Only in ${kind === "onlySource" ? ends.source : ends.target}`;

/** "12 rows changed, 3 only in Staging, 1 only in Production" */
export function sentence(status: DataCompareStatus, ends: Ends): string {
  const parts: string[] = [];
  const add = (count: number, what: string) => {
    if (count === 0) return;
    const rows = parts.length > 0 ? "" : count === 1 ? " row" : " rows";
    parts.push(`${n(count)}${rows} ${what}`);
  };
  add(status.changed, "changed");
  add(status.onlySource, `only in ${ends.source}`);
  add(status.onlyTarget, `only in ${ends.target}`);
  return parts.length === 0 ? "No differences" : parts.join(", ");
}

/** What a stretch of the map beside the rows says: which sides have something to show there. */
export interface MapMark {
  /** From 0 (the top) to 1. */
  from: number;
  to: number;
  source: boolean;
  target: boolean;
}

/**
 * The rows drawn small, one beside the other: a row that is only on one side marks that side, a
 * changed one marks both. Neighbors that say the same are one mark, and there are never more
 * marks than `steps`.
 */
export function changeMap(kinds: readonly DifferenceKind[], steps = 200): MapMark[] {
  const size = Math.max(1, kinds.length / steps);
  const marks: MapMark[] = [];
  for (let at = 0; at < kinds.length; at += size) {
    const part = kinds.slice(Math.floor(at), Math.max(Math.floor(at) + 1, Math.floor(at + size)));
    const source = part.some((kind) => kind !== "onlyTarget");
    const target = part.some((kind) => kind !== "onlySource");
    const to = Math.min(1, (at + size) / kinds.length);
    const last = marks.at(-1);
    if (last && last.source === source && last.target === target) last.to = to;
    else marks.push({ from: at / kinds.length, to, source, target });
  }
  return marks;
}

const NARROWEST = 6;
const WIDEST = 36;

/** How wide each column is, in letters: the same on both sides, so that they line up. */
export function columnWidths(
  keyColumns: readonly string[],
  columns: readonly string[],
  differences: readonly Difference[],
): number[] {
  const widths = [...keyColumns, ...columns].map((name) => name.length);
  const see = (at: number, value: string | null | undefined) => {
    widths[at] = Math.max(widths[at] ?? 0, cellText(value).text.length);
  };
  for (const d of differences) {
    keyColumns.forEach((_, i) => see(i, d.key[i]));
    columns.forEach((_, i) => {
      if (d.source) see(keyColumns.length + i, d.source[i]);
      if (d.target) see(keyColumns.length + i, d.target[i]);
    });
  }
  return widths.map((width) => Math.min(WIDEST, Math.max(NARROWEST, width)));
}

/** "1,200" */
export function n(count: number): string {
  return count.toLocaleString("en-US");
}

/** The line under the buttons while it runs and after. */
export function progressText(status: DataCompareStatus, ends: Ends): string {
  const read = `${n(status.sourceRead)} rows read in ${ends.source}, ${n(status.targetRead)} in ${ends.target}`;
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
