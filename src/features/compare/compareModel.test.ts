/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DataCompareStatus, Difference } from "@/bindings";

import {
  cellText,
  changedCells,
  counts,
  keyCondition,
  notes,
  progressText,
  sidesOf,
  toRequest,
  visible,
} from "./compareModel.ts";

const difference = (
  kind: Difference["kind"],
  key: string[],
  source: (string | null)[] | null,
  target: (string | null)[] | null,
): Difference => ({ kind, key, source, target });

const status = (patch: Partial<DataCompareStatus> = {}): DataCompareStatus => ({
  state: "done",
  keyColumns: ["id"],
  columns: ["name"],
  sourceRead: 1200,
  targetRead: 1188,
  onlySource: 2,
  onlyTarget: 1,
  changed: 3,
  same: 1182,
  differences: [],
  moreDifferences: 0,
  stoppedAt: null,
  error: null,
  ...patch,
});

test("the filter by group shows only those rows", () => {
  const all = [
    difference("changed", ["1"], ["a"], ["b"]),
    difference("onlySource", ["2"], ["a"], null),
    difference("onlyTarget", ["3"], null, ["a"]),
    difference("changed", ["4"], ["a"], ["c"]),
  ];
  assert.deepEqual(
    visible(all, "changed").map((d) => d.key[0]),
    ["1", "4"],
  );
  assert.deepEqual(
    visible(all, "onlyTarget").map((d) => d.key[0]),
    ["3"],
  );
  assert.equal(visible(all, null).length, 4);
  assert.deepEqual(counts(status()), { onlySource: 2, onlyTarget: 1, changed: 3, same: 1182 });
});

test("only the cells that differ are marked, and NULL is not an empty string", () => {
  const changed = difference("changed", ["1"], ["a", null, "", "x"], ["a", "", "", "y"]);
  assert.deepEqual(changedCells(changed, 4), [false, true, false, true]);
  // A row on one side only has nothing to mark, and a missing value counts as NULL.
  assert.deepEqual(changedCells(difference("onlySource", ["2"], ["a"], null), 1), [false]);
  assert.deepEqual(changedCells(difference("changed", ["3"], null, null), 2), [false, false]);
  assert.deepEqual(cellText(null), { text: "NULL", empty: true });
  assert.deepEqual(cellText(""), { text: "(empty)", empty: true });
  assert.deepEqual(cellText("a"), { text: "a", empty: false });
});

test("a row is opened by its key, on the sides it exists on", () => {
  const d = difference("changed", ["7", "b"], ["x"], ["y"]);
  assert.deepEqual(keyCondition(["a", "b"], d), [
    { column: "a", value: "7" },
    { column: "b", value: "b" },
  ]);
  assert.equal(keyCondition(["a"], d), null);
  assert.equal(keyCondition([], d), null);
  assert.deepEqual(sidesOf("onlySource"), { source: true, target: false });
  assert.deepEqual(sidesOf("onlyTarget"), { source: false, target: true });
  assert.deepEqual(sidesOf("changed"), { source: true, target: true });
});

test("the request carries the spec and keeps at most a thousand differences", () => {
  const request = toRequest({
    source: { schema: "public", table: "users" },
    target: { connectionId: "c2", connectionName: "Prod", schema: "archive", table: "users" },
    key: ["id"],
    columns: ["name", "email"],
    where: "id > 3",
  });
  assert.deepEqual(request.source, { schema: "public", table: "users" });
  assert.deepEqual(request.target, { connectionId: "c2", schema: "archive", table: "users" });
  assert.deepEqual(
    [request.key, request.columns, request.filter],
    [["id"], ["name", "email"], "id > 3"],
  );
  assert.equal(request.maxDifferences, 1000);
});

test("the progress line and the notes say what the list leaves out", () => {
  assert.equal(
    progressText(status({ state: "running" })),
    "Comparing… 1,200 source rows and 1,188 target rows read",
  );
  assert.match(progressText(status({ state: "cancelled" })), /^Stopped: /);
  assert.deepEqual(notes(status(), 6), []);
  const both = notes(status({ stoppedAt: 1_000_000, moreDifferences: 4_000 }), 1000);
  assert.equal(both.length, 2);
  assert.match(both[0] ?? "", /1,000,000 rows per table/);
  assert.match(both[1] ?? "", /first 1,000 differences; 4,000 more/);
});
