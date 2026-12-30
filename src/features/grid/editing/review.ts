/**
 * What the review shows of the staged changes: a block per row, with each field as it was and as
 * it will be. Pure (unit-tested in Node).
 */
import type { CellValue } from "../../../bindings.ts";
import { keyOf, revertCell, setNewCell, type ChangeSet } from "./changes.ts";
import { nameOfRow, type Problem } from "./problems.ts";

export interface ReviewField {
  column: string;
  /** Left out for a new row: there was nothing before. */
  before?: CellValue;
  after: CellValue;
  problem: Problem | null;
}

export interface ReviewRow {
  kind: "update" | "insert" | "delete";
  /** Unique in the list. */
  id: string;
  name: string;
  /** Where it is, to go there. */
  row: Problem["row"];
  fields: ReviewField[];
}

const asCell = (text: string | null): CellValue =>
  text === null ? { kind: "null" } : { kind: "value", text };

/** The rows that change: edited, new, to be deleted; those with a problem before the others. */
export function reviewRows(changes: ChangeSet, problems: readonly Problem[]): ReviewRow[] {
  const byCell = new Map(
    problems.map((p) => [`${p.row.kind === "new" ? p.row.id : p.row.key}\n${p.column}`, p]),
  );
  const problemOf = (row: string, column: string) => byCell.get(`${row}\n${column}`) ?? null;
  const rows: ReviewRow[] = [];

  for (const change of Object.values(changes.updates)) {
    if (change.key in changes.deletes) continue;
    rows.push({
      kind: "update",
      id: `update:${change.key}`,
      name: nameOfRow(change.ref),
      row: { kind: "page", key: change.key },
      fields: Object.entries(change.values).map(([column, after]) => ({
        column,
        before: asCell(change.original[column] ?? null),
        after,
        problem: problemOf(change.key, column),
      })),
    });
  }
  changes.inserts.forEach(({ id, values }, i) => {
    const missing = problems.filter(
      (p) => p.row.kind === "new" && p.row.id === id && !(p.column in values),
    );
    rows.push({
      kind: "insert",
      id: `insert:${id}`,
      name: `New row ${i + 1}`,
      row: { kind: "new", id },
      fields: [
        ...Object.entries(values).map(([column, after]) => ({
          column,
          after,
          problem: problemOf(id, column),
        })),
        ...missing.map((problem) => ({
          column: problem.column,
          after: { kind: "default" } as const,
          problem,
        })),
      ],
    });
  });
  for (const ref of Object.values(changes.deletes)) {
    const key = keyOf(ref);
    rows.push({
      kind: "delete",
      id: `delete:${key}`,
      name: nameOfRow(ref),
      row: { kind: "page", key },
      fields: [],
    });
  }
  const hasProblem = (row: ReviewRow) => row.fields.some((f) => f.problem !== null);
  return [...rows.filter(hasProblem), ...rows.filter((row) => !hasProblem(row))];
}

/** Leave one field as it was; a new row gets its `DEFAULT` there. */
export function takeBackField(changes: ChangeSet, row: Problem["row"], column: string): ChangeSet {
  return row.kind === "new"
    ? setNewCell(changes, row.id, column, { kind: "default" })
    : revertCell(changes, row.key, column);
}

/** Leave the whole row as it was: not edited, not added, not deleted. */
export function takeBackRow(changes: ChangeSet, { kind, row }: ReviewRow): ChangeSet {
  const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
  if (row.kind === "new") {
    return { ...changes, inserts: changes.inserts.filter((r) => r.id !== row.id) };
  }
  // Taking back a delete brings the edits of that row back with it, as it does in the grid.
  return kind === "delete"
    ? { ...changes, deletes: without(changes.deletes, row.key) }
    : { ...changes, updates: without(changes.updates, row.key) };
}

/** Two texts with what they share taken apart: `lead` and `tail` are the same in both. */
export interface Difference {
  lead: string;
  removed: string;
  added: string;
  tail: string;
}

/** Letters of the same text shown on each side of what changed. */
const AROUND = 32;
/** More of one side than this is not read letter by letter. */
const MOST = 400;

/** Between these two there is no gap: marks, joiners, stacked Khmer consonants, half an emoji. */
const JOINED_BEFORE = /\p{M}|\u200d|\ufe0f|\p{Emoji_Modifier}/u;
const JOINS_NEXT = new Set(["\u200d", "\u17d2"]);
const isHalf = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** Whether `text` can be cut at `at` without splitting something that is one letter to a reader. */
function canCut(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return true;
  if (isHalf(text.charCodeAt(at))) return false;
  const next = String.fromCodePoint(text.codePointAt(at) ?? 0);
  return !JOINED_BEFORE.test(next) && !JOINS_NEXT.has(text.charAt(at - 1));
}

const start = (text: string) => {
  if (text.length <= AROUND) return text;
  let at = text.length - AROUND;
  while (!canCut(text, at)) at--;
  return `…${text.slice(at)}`;
};
const end = (text: string, most: number) => {
  if (text.length <= most) return text;
  let at = most;
  while (!canCut(text, at)) at--;
  return `${text.slice(0, at)}…`;
};

/** The part that changed, with a little of what is around it. */
export function differenceOf(before: string, after: string): Difference {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  while (!canCut(before, from) || !canCut(after, from)) from--;

  let same = 0;
  while (
    same < shorter - from &&
    before.charCodeAt(before.length - 1 - same) === after.charCodeAt(after.length - 1 - same)
  ) {
    same++;
  }
  while (!canCut(before, before.length - same) || !canCut(after, after.length - same)) same--;
  // "paid" and "shipped" share a letter by chance: another word, not an edited one.
  if ((from + same) * 2 < shorter) from = same = 0;

  return {
    lead: start(before.slice(0, from)),
    removed: end(before.slice(from, before.length - same), MOST),
    added: end(after.slice(from, after.length - same), MOST),
    tail: end(before.slice(before.length - same), AROUND),
  };
}

/** A text that is shown on its own, cut when it is very long. */
export const shortened = (text: string): string => end(text, MOST);
