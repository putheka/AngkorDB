/** What a SQL cell keeps of a run (ANG-118). Pure: type-only imports (unit-tested in Node). */
import type { QueryRun } from "../../bindings.ts";
import { capResult, type NotebookResult } from "./notebookFile.ts";

/**
 * The result of running a cell: the first error if a statement failed (the ones before it ran),
 * else the rows of the last statement that gave rows, else what the last statement did. The
 * rows are cut to what a notebook file holds.
 */
export function toNotebookResult(run: QueryRun, ranAt: Date, sql: string): NotebookResult {
  const base = {
    ranAt: ranAt.toISOString(),
    durationMs: run.durationMs,
    truncated: false,
    ranSql: sql,
    stale: false,
  };
  const failed = run.statements.find((s) => s.outcome.kind === "error");
  if (failed && failed.outcome.kind === "error") {
    return {
      ...base,
      columns: [],
      rows: [],
      rowCount: 0,
      error: failed.outcome.error.message,
      message: null,
    };
  }
  for (let i = run.statements.length - 1; i >= 0; i--) {
    const outcome = run.statements[i]?.outcome;
    if (outcome?.kind === "rows") {
      return capResult({
        ...base,
        columns: outcome.columns.map((c) => c.name),
        rows: outcome.rows,
        rowCount: outcome.rows.length,
        truncated: outcome.truncated,
        error: null,
        message: null,
      });
    }
  }
  const last = run.statements[run.statements.length - 1]?.outcome;
  const message =
    last?.kind === "command"
      ? `${last.command} ${last.affected}`
      : run.statements.length === 0
        ? "There was no SQL to run."
        : null;
  return { ...base, columns: [], rows: [], rowCount: 0, error: null, message };
}

/** The result of a run that could not even start or finish: the message, and nothing else. */
export function failedResult(message: string, ranAt: Date, sql: string): NotebookResult {
  return {
    columns: [],
    rows: [],
    rowCount: 0,
    truncated: false,
    ranAt: ranAt.toISOString(),
    durationMs: null,
    error: message,
    message: null,
    ranSql: sql,
    stale: false,
  };
}
