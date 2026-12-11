/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowMatch, TableMatch, ValueSearchStatus } from "@/bindings";

import {
  DEFAULT_FORM,
  RETRY_TIMEOUT_MS,
  formProblem,
  fraction,
  keyText,
  mergeResults,
  openCondition,
  pieces,
  rowsText,
  summary,
  toRequest,
} from "./searchModel.ts";

const table = (name: string, over: Partial<TableMatch> = {}): TableMatch => ({
  schema: "public",
  table: name,
  keyColumns: ["id"],
  columns: [{ column: "email", rows: 1 }],
  rows: 1,
  more: false,
  sample: [],
  ...over,
});

const status = (over: Partial<ValueSearchStatus> = {}): ValueSearchStatus => ({
  state: "done",
  tablesDone: 3,
  tablesTotal: 3,
  current: null,
  tablesSkipped: 0,
  matches: [],
  problems: [],
  error: null,
  ...over,
});

const slow = (name: string) => ({
  schema: "public",
  table: name,
  timedOut: true,
  message: "canceling statement due to statement timeout",
});

test("an empty, blank or unusable value can't start a search", () => {
  assert.ok(formProblem(DEFAULT_FORM));
  assert.ok(formProblem({ ...DEFAULT_FORM, value: "   " }));
  assert.ok(formProblem({ ...DEFAULT_FORM, value: "a\0b" }));
  assert.ok(formProblem({ ...DEFAULT_FORM, value: "x".repeat(1001) }));
  assert.equal(formProblem({ ...DEFAULT_FORM, value: " a " }), null);
  assert.equal(formProblem({ ...DEFAULT_FORM, value: "x".repeat(1000) }), null);
});

test("the request carries the form, and a retry only its table with more time", () => {
  const form = { ...DEFAULT_FORM, value: "dara", tables: ["users"], includeJson: true };
  assert.deepEqual(toRequest("public", form), {
    schema: "public",
    value: "dara",
    mode: "contains",
    caseSensitive: false,
    includeJson: true,
    tables: ["users"],
    tableTimeoutMs: null,
  });
  const again = toRequest("public", form, { tables: ["orders"], tableTimeoutMs: RETRY_TIMEOUT_MS });
  assert.deepEqual([again.tables, again.tableTimeoutMs, again.value], [["orders"], 60_000, "dara"]);
});

test("progress is a fraction of the tables, never above 1, and 0 with none", () => {
  assert.equal(fraction({ tablesDone: 1, tablesTotal: 4 }), 0.25);
  assert.equal(fraction({ tablesDone: 5, tablesTotal: 4 }), 1);
  assert.equal(fraction({ tablesDone: 0, tablesTotal: 0 }), 0);
});

test("a retried table leaves the problems once its retry has run, and its matches join in order", () => {
  const base = status({
    matches: [table("users"), table("orders")],
    problems: [slow("events"), slow("logs")],
  });
  // Still running: the problem stays, nothing is added yet.
  const waiting = mergeResults(base, [
    { table: "events", status: status({ state: "running", tablesDone: 0 }) },
  ]);
  assert.deepEqual(
    waiting.problems.map((p) => p.table),
    ["events", "logs"],
  );
  assert.equal(waiting.running, true);

  // Done with a hit: the problem is gone, and the table is among the others, sorted.
  const found = mergeResults(base, [
    { table: "events", status: status({ matches: [table("events")] }) },
  ]);
  assert.deepEqual(
    found.matches.map((m) => m.table),
    ["events", "orders", "users"],
  );
  assert.deepEqual(
    found.problems.map((p) => p.table),
    ["logs"],
  );
  assert.equal(found.running, false);

  // Done and slow again: reported once, not twice.
  const again = mergeResults(base, [
    { table: "events", status: status({ problems: [slow("events")] }) },
  ]);
  assert.deepEqual(
    again.problems.map((p) => p.table),
    ["logs", "events"],
  );

  // Nothing yet at all.
  assert.deepEqual(mergeResults(undefined, []), { matches: [], problems: [], running: false });
});

test("a row is opened by its key, or by the cell that matched when there is no key", () => {
  const row = (key: (string | null)[], value = "dara@example.com"): RowMatch => ({
    key,
    cells: [{ column: "email", value }],
  });
  assert.deepEqual(openCondition(table("users"), row(["1"])), [{ column: "id", value: "1" }]);
  const items = table("order_items", { keyColumns: ["order_id", "line_no"] });
  assert.deepEqual(openCondition(items, row(["3", "2"])), [
    { column: "order_id", value: "3" },
    { column: "line_no", value: "2" },
  ]);
  const loose = table("nokey", { keyColumns: [] });
  assert.deepEqual(openCondition(loose, row([])), [{ column: "email", value: "dara@example.com" }]);
  // A cell that was cut short can't say which row it was; neither can a missing key part.
  assert.equal(openCondition(loose, row([], "x".repeat(200))), null);
  assert.equal(openCondition(items, row(["3", null])), null);
  assert.equal(openCondition(items, row(["3"])), null);
  assert.equal(openCondition(loose, { key: [], cells: [] }), null);
});

test("the key and the number of rows read as words", () => {
  const items = table("order_items", { keyColumns: ["order_id", "line_no"] });
  assert.equal(keyText(items, { key: ["3", null], cells: [] }), "order_id = 3, line_no = NULL");
  assert.equal(keyText(table("nokey", { keyColumns: [] }), { key: [], cells: [] }), "");
  assert.equal(rowsText({ rows: 1, more: false }), "1 row");
  assert.equal(rowsText({ rows: 12, more: false }), "12 rows");
  assert.equal(rowsText({ rows: 1000, more: true }), "1,000+ rows");
});

test("the searched value is marked inside a cell, whatever its case", () => {
  assert.deepEqual(pieces("Dara Sok, dara", "dara", "contains", false), [
    { text: "Dara", hit: true },
    { text: " Sok, ", hit: false },
    { text: "dara", hit: true },
  ]);
  assert.deepEqual(pieces("Dara", "dara", "contains", true), [{ text: "Dara", hit: true }]);
  assert.deepEqual(pieces("call dara now", "dara", "contains", true), [
    { text: "call ", hit: false },
    { text: "dara", hit: true },
    { text: " now", hit: false },
  ]);
  // An exact match is the whole cell; so is a number that matched as a number (12.50 for 12.5).
  assert.deepEqual(pieces("12.50", "12.5", "exact", false), [{ text: "12.50", hit: true }]);
  assert.deepEqual(pieces("12.50", "12.5", "contains", false), [
    { text: "12.5", hit: true },
    { text: "0", hit: false },
  ]);
  assert.deepEqual(pieces("abc", "xyz", "contains", false), [{ text: "abc", hit: true }]);
  assert.deepEqual(pieces("abc", "", "contains", false), [{ text: "abc", hit: true }]);
});

test("the summary says what was searched and what was left out", () => {
  assert.equal(
    summary(status({ tablesTotal: 12, tablesSkipped: 2 }), 3),
    "12 tables searched · 2 skipped (no column that fits) · found in 3",
  );
  assert.equal(summary(status({ tablesTotal: 1 }), 0), "1 table searched · nothing found");
  // A table that ran out of time wasn't searched: "nothing found" is only about the others.
  assert.equal(summary(status({ tablesTotal: 8 }), 0, 1), "7 of 8 tables searched · nothing found");
});
