/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowPage } from "../../bindings.ts";
import { changedCells, MARKED_MS, strengthAt } from "./changedCells.ts";

const page = (rows: (string | null)[][], more: Partial<RowPage> = {}): RowPage => ({
  columns: ["id", "name", "qty"].map((name) => ({ name, typeOid: 25, typeName: "text" })),
  rows,
  identity: { kind: "primaryKey", columns: ["id"] },
  ctids: [],
  hasMore: false,
  orderKey: null,
  ...more,
});
const cells = (before: RowPage, after: RowPage) => [...changedCells(before, after)];

test("the cells that differ, wherever their row is now", () => {
  const before = page([
    ["1", "a", "5"],
    ["2", null, "6"],
    ["3", "c", "7"],
  ]);
  const after = page([
    ["3", "c", "7"],
    ["2", "", "6"],
    ["1", "a", "50"],
  ]);
  assert.deepEqual(cells(before, after), [4, 8]);
  assert.deepEqual(cells(before, before), []);
});

test("a new row is marked whole, unless it may have come from the next page", () => {
  const before = page([["1", "a", "5"]]);
  const after = page([
    ["1", "a", "5"],
    ["2", "b", "6"],
  ]);
  assert.deepEqual(cells(before, after), [3, 4, 5]);
  assert.deepEqual(cells({ ...before, hasMore: true }, after), []);
});

test("nothing is said without a key, or with other columns", () => {
  const ctid = { identity: { kind: "ctid" } as const, ctids: ["(0,1)"] };
  assert.deepEqual(cells(page([["1", "a", "5"]], ctid), page([["1", "b", "5"]], ctid)), []);
  const other = page([["1", "a", "5"]]);
  other.columns = other.columns.slice(0, 2);
  assert.deepEqual(cells(other, page([["1", "b", "5"]])), []);
});

test("a mark stands still, then fades; without motion it only goes", () => {
  assert.equal(strengthAt(0, false), 1);
  assert.equal(strengthAt(MARKED_MS / 4, false), 1);
  const half = strengthAt(MARKED_MS / 2, false);
  assert.ok(half > 0 && half < 1);
  assert.equal(strengthAt(MARKED_MS, false), 0);
  assert.equal(strengthAt(MARKED_MS - 1, true), 1);
  assert.equal(strengthAt(MARKED_MS, true), 0);
});
