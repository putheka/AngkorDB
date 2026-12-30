import type { StatementResult } from "../../bindings.ts";
import { resultName, tellApart } from "./resultNames.ts";

/** Which result is shown under the editor. */
export type ResultTab =
  | { kind: "messages" }
  /** The result of statement `index` of the last run: only statements that returned rows have one. */
  | { kind: "result"; index: number }
  /** A result kept from an earlier run. */
  | { kind: "pinned"; id: number }
  /** The plan of the last Explain / Analyze. */
  | { kind: "plan" };

export const sameTab = (a: ResultTab, b: ResultTab): boolean =>
  a.kind === b.kind &&
  (a.kind === "messages" ||
    a.kind === "plan" ||
    (a.kind === "result" && b.kind === "result" && a.index === b.index) ||
    (a.kind === "pinned" && b.kind === "pinned" && a.id === b.id));

/** The statements of a run that returned rows. */
export function resultsOf(
  statements: readonly StatementResult[],
): { index: number; rows: number }[] {
  const found: { index: number; rows: number }[] = [];
  statements.forEach((s, index) => {
    if (s.outcome.kind === "rows") found.push({ index, rows: s.outcome.rows.length });
  });
  return found;
}

/** What the tabs of a run's results are called, in the order of `resultsOf`. */
export const resultTitles = (sql: string, statements: readonly StatementResult[]): string[] =>
  tellApart(
    resultsOf(statements).map(({ index }) => {
      const range = statements[index]?.range ?? { start: 0, end: 0 };
      return resultName(sql, range, statements[index - 1]?.range.end);
    }),
  );

/**
 * What to show after a run: the failure (in Messages) if the script stopped on one, else the last
 * result that returned rows, else Messages (an `UPDATE` has nothing but a message).
 */
export function pickTab(statements: readonly StatementResult[]): ResultTab {
  if (statements[statements.length - 1]?.outcome.kind === "error") return { kind: "messages" };
  const results = resultsOf(statements);
  const last = results[results.length - 1];
  return last ? { kind: "result", index: last.index } : { kind: "messages" };
}

/** How many things Messages has to say: notices and errors (the badge on its tab). */
export function messageCount(statements: readonly StatementResult[]): number {
  return statements.reduce(
    (n, s) => n + s.notices.length + (s.outcome.kind === "error" ? 1 : 0),
    0,
  );
}
