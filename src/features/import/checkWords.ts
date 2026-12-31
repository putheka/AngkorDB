/** What the check of a file found, in words. */
import type { ImportCheck, ImportProblem } from "../../bindings.ts";

const number = new Intl.NumberFormat("en-US");
const count = (n: number | null) => Math.round(n ?? 0);
export const rowsText = (n: number) => `${number.format(n)} ${n === 1 ? "row" : "rows"}`;

/** What is wrong with a value that a type can't hold: `a bad date`. */
export function badValue(typeName: string): string {
  const type = typeName.toLowerCase();
  const limit = /^(?:character varying|varchar|character|char)\((\d+)\)$/.exec(type)?.[1];
  if (limit) return `text longer than ${limit}`;
  if (type.endsWith("[]")) return "a bad list";
  if (type === "date") return "a bad date";
  if (/^(timestamp|timestamptz)\b/.test(type)) return "a bad date or time";
  if (/^(time|timetz)\b/.test(type)) return "a bad time";
  if (type === "boolean" || type === "bool") return "something other than true or false";
  if (/^(smallint|integer|int|int2|int4|int8|bigint|(small|big)?serial)$/.test(type)) {
    return "a bad whole number";
  }
  if (/^(numeric|decimal|real|double precision|float\d?|money)\b/.test(type)) {
    return "a bad number";
  }
  if (type === "uuid") return "a bad UUID";
  if (type === "json" || type === "jsonb") return "bad JSON";
  return `a value ${typeName} doesn't know`;
}

/** `3 of 1,200 rows have a bad date in born`. */
export function problemText(problem: ImportProblem, check: ImportCheck): string {
  const rows = count(problem.rows);
  const of = `${check.moreRows ? "the first " : ""}${rowsText(count(check.rows))}`;
  const start = `${problem.atLeast ? "At least " : ""}${number.format(rows)} of ${of}`;
  const have = rows === 1 ? "has" : "have";
  return problem.kind === "missing"
    ? `${start} ${have} no ${problem.column}, which can't be empty`
    : `${start} ${have} ${badValue(problem.typeName)} in ${problem.column}`;
}

/** The button: how many rows go in, when that is known. */
export function importLabel(check: ImportCheck | undefined, skipBadRows: boolean): string {
  if (!check) return "Import";
  const bad = count(check.badRows);
  // It would stop at the first of them: there is no number to promise.
  if (bad > 0 && !skipBadRows) return "Import";
  const good = count(check.rows) - bad;
  const unsure = check.moreRows || check.problems.some((p) => p.atLeast);
  if (unsure) return skipBadRows && bad > 0 ? "Import the good rows" : "Import";
  return `Import ${rowsText(good)}`;
}
