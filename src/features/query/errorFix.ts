/**
 * "Did you mean …?" for a name Postgres says does not exist (ANG-198). Pure; no alias imports
 * (unit-tested in Node).
 */

export interface SqlError {
  message: string;
  hint: string | null;
  pgCode: string | null;
}

/** Names the database really has: of its tables, and the columns of each. */
export interface KnownNames {
  tables: readonly { name: string; columns: readonly string[] }[];
}

export interface Misspelled {
  wrong: string;
  /** The name that was probably meant. */
  right: string;
}

const UNDEFINED_COLUMN = "42703";
const UNDEFINED_TABLE = "42P01";

/** `users."Emial"` → `Emial`. */
const lastPart = (name: string) => (name.split(".").pop() ?? name).replaceAll('"', "");

/** How many single-letter slips separate two names; a swap of two neighbours counts as one. */
export function distance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        (rows[i - 1]?.[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (rows[i - 1]?.[j - 1] ?? 0) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (rows[i - 2]?.[j - 2] ?? 0) + 1);
      }
      row.push(best);
    }
    rows.push(row);
  }
  return rows[a.length]?.[b.length] ?? 0;
}

/** The one candidate clearly closest to `wrong`; `null` when none is close or two tie. */
export function closest(wrong: string, candidates: Iterable<string>): string | null {
  const limit = wrong.length <= 3 ? 1 : 2;
  const target = wrong.toLowerCase();
  let best: string | null = null;
  let bestDistance = limit + 1;
  let tied = false;
  for (const name of new Set(candidates)) {
    if (name === wrong) continue;
    const d = distance(target, name.toLowerCase());
    if (d < bestDistance) {
      best = name;
      bestDistance = d;
      tied = false;
    } else if (d === bestDistance) tied = true;
  }
  return tied ? null : best;
}

const mentions = (sql: string, name: string) =>
  new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`, "i").test(sql);

/** What was misspelled and what to write instead, when that can be told. */
export function suggestFix(error: SqlError, sql: string, known: KnownNames): Misspelled | null {
  const column = error.pgCode === UNDEFINED_COLUMN;
  if (!column && error.pgCode !== UNDEFINED_TABLE) return null;
  const match = column
    ? /column (.+?) does not exist/.exec(error.message)
    : /relation (.+?) does not exist/.exec(error.message);
  const wrong = lastPart(match?.[1] ?? "");
  if (wrong === "") return null;

  // Postgres often knows: `Perhaps you meant to reference the column "users.email".`
  const hinted = /Perhaps you meant to reference the column "([^"]+)"\./.exec(
    error.hint ?? "",
  )?.[1];
  if (column && hinted) return { wrong, right: lastPart(hinted) };

  let candidates: string[];
  if (column) {
    // The columns of the tables the statement names; of every table when it names none we know.
    const named = known.tables.filter((t) => mentions(sql, t.name));
    candidates = (named.length > 0 ? named : known.tables).flatMap((t) => [...t.columns]);
  } else {
    candidates = known.tables.map((t) => t.name);
  }
  const right = closest(wrong, candidates);
  return right === null ? null : { wrong, right };
}

/** `name` as it has to be written: quoted unless it is plain lower case. */
export const asIdentifier = (name: string) =>
  /^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`;
