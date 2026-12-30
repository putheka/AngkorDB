/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { StatementResult, StatementSpan } from "../../bindings.ts";
import {
  actionOf,
  describeMark,
  dropRun,
  finishMarks,
  markOf,
  moveMarks,
  NO_MARKS,
  settleMarks,
  spanAt,
  startMarks,
  type Marks,
} from "./statementMarks.ts";

/** `;` ends a statement; enough for these texts. */
function split(sql: string): StatementSpan[] {
  const spans: StatementSpan[] = [];
  for (const found of sql.matchAll(/[^;]+(;|$)/g)) {
    const body = found[0].replace(/;$/, "");
    if (!body.trim()) continue;
    const start = found.index + body.length - body.trimStart().length;
    const code = start + (/^(--[^\n]*\n\s*)*/.exec(body.trimStart())?.[0].length ?? 0);
    const end = found.index + body.trimEnd().length;
    spans.push({ start, code, end, terminatedEnd: found.index + found[0].length });
  }
  return spans;
}
const result = (rows: number, durationMs = 57): StatementResult => ({
  range: { start: 0, end: 0 },
  durationMs,
  notices: [],
  outcome: {
    kind: "rows",
    columns: [],
    rows: Array.from({ length: rows }, () => []),
    truncated: false,
  },
});
const failure: StatementResult = {
  range: { start: 0, end: 0 },
  durationMs: 3,
  notices: [],
  outcome: {
    kind: "error",
    error: {
      code: "QUERY",
      message: "no",
      detail: null,
      hint: null,
      pgCode: null,
      position: null,
      place: null,
    },
    offset: null,
  },
};
const ran = (sql: string, results: StatementResult[]): Marks =>
  finishMarks(startMarks(NO_MARKS, 1, 0, sql, split(sql)), 1, results);
/** Put `text` where `from`..`to` is, as the editor would report it. */
function edit(sql: string, marks: Marks, from: number, to: number, text: string) {
  const next = sql.slice(0, from) + text + sql.slice(to);
  const map = (p: number, side: -1 | 1) =>
    p < from || (p === from && side < 0 && from === to) || (p === from && from !== to)
      ? p
      : p >= to
        ? p + text.length - (to - from)
        : side < 0
          ? from
          : from + text.length;
  return { sql: next, marks: moveMarks(marks, [{ from, to }], map) };
}
const settled = (at: { sql: string; marks: Marks }) =>
  settleMarks(at.marks, split(at.sql), (a, b) => at.sql.slice(a, b));

test("the statement at the cursor is the one a run would take", () => {
  const sql = "SELECT 1;\nSELECT 2;\n\nSELECT 3";
  const at = (cursor: number) => {
    const span = spanAt(split(sql), cursor);
    return span && sql.slice(span.start, span.end);
  };
  assert.equal(at(9), "SELECT 1");
  assert.equal(at(10), "SELECT 2");
  assert.equal(at(20), "SELECT 2");
  assert.equal(at(21), "SELECT 3");
  assert.equal(at(999), "SELECT 3");
  assert.equal(spanAt([], 0), null);
});

test("a run marks its statements, up to the one that failed", () => {
  const sql = "SELECT 1; SELECT x; SELECT 3";
  assert.deepEqual(
    startMarks(NO_MARKS, 1, 0, sql, split(sql)).map((m) => m.state),
    ["running", "running", "running"],
  );
  const marks = ran(sql, [result(20), failure]);
  assert.deepEqual(
    marks.map((m) => [m.state, m.text, m.latest]),
    [
      ["done", "20 rows, 57 ms", true],
      ["failed", "Failed, 3 ms", true],
    ],
  );
});

test("running one statement keeps what is known of the others", () => {
  const sql = "SELECT 1; SELECT 2";
  const first = ran(sql, [result(1), result(2)]);
  const again = startMarks(first, 2, 10, "SELECT 2", split("SELECT 2"));
  assert.deepEqual(
    again.map((m) => [m.run, m.state]),
    [
      [1, "done"],
      [2, "running"],
    ],
  );
  const done = finishMarks(again, 2, [result(9)]);
  assert.deepEqual(
    done.map((m) => [m.text, m.latest]),
    [
      ["1 row, 57 ms", false],
      ["9 rows, 57 ms", true],
    ],
  );
  // It could not run at all: the other one still has its result.
  assert.deepEqual(
    dropRun(again, 2).map((m) => m.latest),
    [true],
  );
});

test("a mark stays on its statement when text is added above or beside it", () => {
  const sql = "SELECT 1;\nSELECT 2;";
  const marks = ran(sql, [result(1), result(2)]);
  const above = edit(sql, marks, 0, 0, "-- a note\n\n");
  assert.deepEqual(
    above.marks.map((m) => m.edited),
    [false, false],
  );
  const after = settled(above);
  assert.deepEqual(
    after.map((m) => above.sql.slice(m.from, m.to)),
    ["SELECT 1", "SELECT 2"],
  );
  assert.deepEqual(
    after.map((m) => m.edited),
    [false, false],
  );
  // A new statement in between moves the second one only.
  const between = edit(sql, marks, 10, 10, "SELECT 9;\n");
  assert.deepEqual(
    settled(between).map((m) => between.sql.slice(m.from, m.to)),
    ["SELECT 1", "SELECT 2"],
  );
});

test("it goes gray when its text changes, and an undo brings it back", () => {
  const sql = "SELECT 12; SELECT 2";
  const marks = ran(sql, [result(1), result(2)]);
  const changed = edit(sql, marks, 8, 9, "");
  assert.deepEqual(
    changed.marks.map((m) => m.edited),
    [true, false],
  );
  assert.deepEqual(
    settled(changed).map((m) => m.edited),
    [true, false],
  );
  const undone = edit(changed.sql, settled(changed), 8, 8, "2");
  assert.deepEqual(
    settled(undone).map((m) => m.edited),
    [false, false],
  );
  // Typed right behind it: another statement now, though nothing inside it changed.
  const longer = edit(sql, marks, 9, 9, "3");
  assert.deepEqual(
    settled(longer).map((m) => m.edited),
    [true, false],
  );
});

test("statements that become one keep one mark, and nothing new means the same array", () => {
  const sql = "SELECT 1; SELECT 2";
  const marks = ran(sql, [result(1), result(2)]);
  assert.equal(
    settleMarks(marks, split(sql), (a, b) => sql.slice(a, b)),
    marks,
  );
  const joined = settled(edit(sql, marks, 8, 9, ""));
  assert.deepEqual(
    joined.map((m) => [m.index, m.edited]),
    [[0, true]],
  );
  assert.deepEqual(
    settled(edit(sql, marks, 0, 10, "")).map((m) => m.index),
    [1],
  );
});

test("a click goes to a result that is there, and runs the statement otherwise", () => {
  const sql = "SELECT 1; SELECT 2";
  const [span] = split(sql);
  const marks = ran(sql, [result(20)]);
  const mark = span ? markOf(marks, span) : null;
  assert.ok(mark);
  assert.equal(actionOf(mark, false), "open");
  assert.equal(describeMark(mark, "open"), "20 rows, 57 ms. Click to go to its result");
  assert.equal(actionOf({ ...mark, edited: true }, false), "run");
  assert.equal(actionOf({ ...mark, latest: false }, false), "run");
  assert.equal(actionOf(null, false), "run");
  assert.equal(actionOf(null, true), null);
  assert.equal(
    describeMark({ ...mark, edited: true }, "run"),
    "20 rows, 57 ms (changed since). Click to run it again",
  );
});
