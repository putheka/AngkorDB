/**
 * The script that makes one table like the other, built from the differences of a data compare
 * (ANG-116). Pure; only type imports from aliases (unit-tested in Node).
 *
 * Values come from the compare as text and go back as text literals, which the server turns into
 * the column's type. A value the compare cut short is never used: the row is skipped and listed,
 * since a half value written back would be corruption.
 */
import type { Difference, DifferenceKind } from "../../bindings.ts";
import { changedCells } from "./compareModel.ts";

export type Direction = "toTarget" | "toSource";
export type SyncKind = "insert" | "update" | "delete";

/** Which kinds are on: deleting is off until it is asked for. */
export const DEFAULT_KINDS: Record<SyncKind, boolean> = {
  insert: true,
  update: true,
  delete: false,
};

/** The compare cuts a cell at this many characters; a cell this long may be cut. */
export const CELL_LIMIT = 200;

export interface DestColumn {
  name: string;
  /** Computed by the server: can't be written. */
  generated: boolean;
  /** `GENERATED ALWAYS AS IDENTITY`: a value can only be given with `OVERRIDING SYSTEM VALUE`. */
  identityAlways: boolean;
}

export interface SyncInput {
  differences: readonly Difference[];
  keyColumns: readonly string[];
  /** The compared columns, in the order of the differences' values. */
  columns: readonly string[];
  direction: Direction;
  kinds: Record<SyncKind, boolean>;
  /** The table that is written to. */
  dest: { schema: string; table: string; columns: readonly DestColumn[] };
  /** "public.users in Prod": what the script says it does. */
  fromLabel: string;
  toLabel: string;
  /** From the compare: the rows past this many per table weren't compared. */
  stoppedAt: number | null;
  /** From the compare: differences that are counted but not listed. */
  moreDifferences: number;
}

export interface SyncStatement {
  kind: SyncKind;
  key: string[];
  sql: string;
}

export interface SyncSkipped {
  kind: SyncKind;
  key: string[];
  reason: string;
}

export interface SyncPlan {
  /** In the order they run: deletes, then updates, then inserts. */
  statements: SyncStatement[];
  counts: Record<SyncKind, number>;
  skipped: SyncSkipped[];
  /** Things to know before running it. */
  warnings: string[];
  /** The whole script as text, with `BEGIN` and `COMMIT`. */
  script: string;
}

export const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** A text literal; `E'…'` only when there is a backslash to keep, so it reads the same on any server setting. */
export function quoteLiteral(value: string | null): string {
  if (value === null) return "NULL";
  const quoted = value.replaceAll("'", "''");
  return value.includes("\\") ? `E'${quoted.replaceAll("\\", "\\\\")}'` : `'${quoted}'`;
}

/** What a kind of difference needs to be written to the destination. */
export function actionFor(kind: DifferenceKind, direction: Direction): SyncKind {
  if (kind === "changed") return "update";
  const toTarget = direction === "toTarget";
  return (kind === "onlySource") === toTarget ? "insert" : "delete";
}

const mayBeCut = (value: string | null): boolean =>
  value !== null && [...value].length >= CELL_LIMIT;

const tableOf = (dest: SyncInput["dest"]) => `${quoteIdent(dest.schema)}.${quoteIdent(dest.table)}`;

const where = (keyColumns: readonly string[], key: readonly string[]): string =>
  keyColumns.map((c, i) => `${quoteIdent(c)} = ${quoteLiteral(key[i] ?? "")}`).join(" AND ");

export function buildSync(input: SyncInput): SyncPlan {
  const { dest, keyColumns, columns, direction } = input;
  const generated = new Set(dest.columns.filter((c) => c.generated).map((c) => c.name));
  const identityAlways = new Set(dest.columns.filter((c) => c.identityAlways).map((c) => c.name));
  const writable = columns
    .map((c, i) => ({ name: c, index: i }))
    .filter((c) => !generated.has(c.name));

  const deletes: SyncStatement[] = [];
  const updates: SyncStatement[] = [];
  const inserts: SyncStatement[] = [];
  const skipped: SyncSkipped[] = [];
  const skip = (kind: SyncKind, key: string[], reason: string) =>
    skipped.push({ kind, key, reason });

  for (const d of input.differences) {
    const kind = actionFor(d.kind, direction);
    if (!input.kinds[kind]) continue;
    // The side the values are taken from.
    const from = direction === "toTarget" ? d.source : d.target;
    if (kind === "delete") {
      deletes.push({
        kind,
        key: d.key,
        sql: `DELETE FROM ${tableOf(dest)} WHERE ${where(keyColumns, d.key)}`,
      });
      continue;
    }
    if (from === null) {
      skip(kind, d.key, "its values weren't read");
      continue;
    }
    if (kind === "update") {
      const marks = changedCells(d, columns.length);
      const set = writable.filter((c) => marks[c.index]);
      if (set.length === 0) {
        skip(
          kind,
          d.key,
          "it differs only in a computed column or beyond the first 200 characters of a value",
        );
        continue;
      }
      if (set.some((c) => mayBeCut(from[c.index] ?? null))) {
        skip(kind, d.key, "a value is 200 characters or longer, so it may have been cut short");
        continue;
      }
      updates.push({
        kind,
        key: d.key,
        sql: `UPDATE ${tableOf(dest)} SET ${set
          .map((c) => `${quoteIdent(c.name)} = ${quoteLiteral(from[c.index] ?? null)}`)
          .join(", ")} WHERE ${where(keyColumns, d.key)}`,
      });
      continue;
    }
    if (writable.some((c) => mayBeCut(from[c.index] ?? null))) {
      skip(kind, d.key, "a value is 200 characters or longer, so it may have been cut short");
      continue;
    }
    const names = [...keyColumns, ...writable.map((c) => c.name)];
    const values = [
      ...d.key.map((v) => quoteLiteral(v)),
      ...writable.map((c) => quoteLiteral(from[c.index] ?? null)),
    ];
    const override = names.some((n) => identityAlways.has(n)) ? " OVERRIDING SYSTEM VALUE" : "";
    inserts.push({
      kind,
      key: d.key,
      sql: `INSERT INTO ${tableOf(dest)} (${names.map(quoteIdent).join(", ")})${override} VALUES (${values.join(", ")})`,
    });
  }

  const statements = [...deletes, ...updates, ...inserts];
  const counts = { insert: inserts.length, update: updates.length, delete: deletes.length };
  const warnings = warningsOf(input, counts.insert > 0, generated);
  return {
    statements,
    counts,
    skipped,
    warnings,
    script: scriptText(input, statements, counts, skipped.length, warnings),
  };
}

function warningsOf(
  input: SyncInput,
  inserting: boolean,
  generated: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  if (input.stoppedAt !== null)
    out.push(
      `The comparison stopped at ${input.stoppedAt.toLocaleString("en-US")} rows per table: rows after that weren't compared, so they aren't in this script.`,
    );
  if (input.moreDifferences > 0)
    out.push(
      `${input.moreDifferences.toLocaleString("en-US")} more differences were counted but not listed, so they aren't in this script. Run it, then compare again for the next ones.`,
    );
  const skippedGenerated = input.columns.filter((c) => generated.has(c));
  if (skippedGenerated.length > 0)
    out.push(`Computed columns can't be written and are left out: ${skippedGenerated.join(", ")}.`);
  if (inserting) {
    const compared = new Set([...input.keyColumns, ...input.columns]);
    const left = input.dest.columns.filter((c) => !compared.has(c.name) && !c.generated);
    if (left.length > 0)
      out.push(
        `Inserted rows leave these columns to their default or NULL, since they aren't compared: ${left.map((c) => c.name).join(", ")}.`,
      );
  }
  return out;
}

/**
 * One line of comment. Names (a table, a column, a connection) can hold line breaks, and a line
 * break would end the comment and leave the rest of the name as live SQL in the script.
 */
export function comment(text: string): string {
  return `-- ${text.replace(/[\r\n\u0085\u2028\u2029\0]+/g, " ")}`;
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}

function scriptText(
  input: SyncInput,
  statements: readonly SyncStatement[],
  counts: Record<SyncKind, number>,
  skipped: number,
  warnings: readonly string[],
): string {
  const lines = [
    "-- AngkorDB data sync",
    comment(
      `Make ${input.toLabel} like ${input.fromLabel}: ${plural(counts.insert, "insert")}, ${plural(counts.update, "update")}, ${plural(counts.delete, "delete")}.`,
    ),
    comment(`Rows are matched by ${input.keyColumns.join(", ")}.`),
  ];
  if (skipped > 0)
    lines.push(comment(`${plural(skipped, "row")} left out: a value may have been cut short.`));
  for (const w of warnings) lines.push(comment(`Note: ${w}`));
  if (statements.length === 0) {
    lines.push(comment("Nothing to do."));
    return lines.join("\n") + "\n";
  }
  return [...lines, "BEGIN;", ...statements.map((s) => `${s.sql};`), "COMMIT;"].join("\n") + "\n";
}
