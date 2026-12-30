/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { QueryRun, StatementOutcome } from "../../bindings.ts";
import { MAX_RESULT_ROWS } from "./notebookFile.ts";
import { failedResult, toNotebookResult } from "./notebookRun.ts";

const at = new Date("2026-12-23T08:00:00.000Z");
const run = (...outcomes: StatementOutcome[]): QueryRun => ({
  statements: outcomes.map((outcome) => ({
    range: { start: 0, end: 0 },
    durationMs: 1,
    outcome,
    notices: [],
  })),
  durationMs: 7,
  transaction: { state: "idle", lost: false },
});
const rows = (n: number, truncated = false): StatementOutcome => ({
  kind: "rows",
  columns: [{ name: "id", typeOid: 23, typeName: "integer" }],
  rows: Array.from({ length: n }, (_, i) => [String(i)]),
  truncated,
});
const failure: StatementOutcome = {
  kind: "error",
  error: {
    code: "DB",
    message: 'relation "x" does not exist',
    pgCode: "42P01",
    detail: null,
    hint: null,
    position: 15,
    place: null,
  },
  offset: 14,
};

test("rows become a result with the columns' names", () => {
  const r = toNotebookResult(run(rows(2)), at, "SELECT 1");
  assert.deepEqual(r.columns, ["id"]);
  assert.deepEqual(r.rows, [["0"], ["1"]]);
  assert.equal(r.rowCount, 2);
  assert.equal(r.error, null);
  assert.equal(r.ranAt, "2026-12-23T08:00:00.000Z");
  assert.equal(r.durationMs, 7);
  assert.equal(r.ranSql, "SELECT 1", "the SQL that was run is kept, to tell when the cell changes");
});

test("a run that could not finish keeps the message and the SQL", () => {
  const r = failedResult("connection closed", at, "SELECT 2");
  assert.equal(r.error, "connection closed");
  assert.equal(r.ranSql, "SELECT 2");
  assert.deepEqual(r.rows, []);
});

test("the last statement with rows is the one kept", () => {
  const r = toNotebookResult(
    run(rows(1), { kind: "command", command: "SET", affected: 0 }),
    at,
    "SELECT 1",
  );
  assert.equal(r.rowCount, 1);
  assert.equal(r.message, null);
});

test("a failed statement gives its message and no rows", () => {
  const r = toNotebookResult(run(rows(3), failure), at, "SELECT 1");
  assert.equal(r.error, 'relation "x" does not exist');
  assert.deepEqual(r.rows, []);
  assert.equal(r.rowCount, 0);
});

test("a command says what it did, and nothing to run says so", () => {
  assert.equal(
    toNotebookResult(run({ kind: "command", command: "UPDATE", affected: 3 }), at, "SELECT 1")
      .message,
    "UPDATE 3",
  );
  assert.match(toNotebookResult(run(), at, "SELECT 1").message ?? "", /no SQL/);
});

test("a long result is cut, keeps the count and says it was cut", () => {
  const r = toNotebookResult(run(rows(MAX_RESULT_ROWS + 50)), at, "SELECT 1");
  assert.equal(r.rows.length, MAX_RESULT_ROWS);
  assert.equal(r.rowCount, MAX_RESULT_ROWS + 50);
  assert.ok(r.truncated);
  assert.ok(
    toNotebookResult(run(rows(2, true)), at, "SELECT 1").truncated,
    "the server's own cut is kept",
  );
});
