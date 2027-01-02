import assert from "node:assert/strict";
import { test } from "node:test";

import {
  placesIn,
  spokenCell,
  spokenConnection,
  spokenEnvironment,
  spokenObject,
  spokenRows,
  spokenTab,
} from "./spoken.ts";

test("a cell says its column, its value and what will happen to it", () => {
  assert.equal(
    spokenCell("status", "active", undefined, { edited: true }),
    "status, active, edited",
  );
  assert.equal(spokenCell("user_id", "7", "Dara", {}), "user_id, 7, Dara");
  assert.equal(spokenCell("id", "default", undefined, { created: true }), "id, default, new row");
  assert.equal(
    spokenCell("age", "x", undefined, { edited: true, wrong: true }),
    "age, x, edited, not valid",
  );
  assert.equal(spokenCell("id", "3", undefined, { deleted: true }), "id, 3, will be deleted");
});

test("counts are said in words", () => {
  assert.equal(spokenRows(1, true), "1 row");
  assert.equal(spokenRows(1_200_000, false), "about 1.2M rows");
  assert.equal(spokenEnvironment("Work", 1), "Work, 1 connection");
  assert.equal(spokenObject("users", "table", 205), "users, table, about 205 rows");
  assert.equal(spokenObject("totals", "view", null), "totals, view");
});

test("a connection says whether it is open", () => {
  const state = { open: false, waiting: null, failed: false, safeMode: null };
  assert.equal(spokenConnection("Shop", state), "Shop, not connected");
  assert.equal(
    spokenConnection("Shop", { ...state, open: true, safeMode: "Read-only" }),
    "Shop, connected, read-only",
  );
  assert.equal(spokenConnection("Shop", { ...state, failed: true }), "Shop, could not connect");
  assert.equal(
    spokenConnection("Shop", { ...state, failed: true, waiting: "Connecting…" }),
    "Shop, Connecting…",
  );
});

test("a tab says what its marks mean", () => {
  const quiet = {
    dirty: false,
    running: false,
    unseen: null,
    transaction: null,
    beside: false,
  } as const;
  assert.equal(spokenTab("orders", "table", quiet), "orders, table");
  assert.equal(
    spokenTab("Query 1", null, { ...quiet, unseen: "failed", transaction: "open" }),
    "Query 1, failed, not seen yet, transaction open",
  );
  assert.equal(
    spokenTab("orders", "table", { ...quiet, dirty: true, beside: true }),
    "orders, table, unsaved changes, in the other half",
  );
});

test("lines are counted among those beside them", () => {
  const at = (levels: number[]) => placesIn(levels).map(({ at: n, of }) => `${n}/${of}`);
  assert.deepEqual(at([]), []);
  assert.deepEqual(at([1, 2, 2, 1]), ["1/2", "1/2", "2/2", "2/2"]);
  // Two lists on the same level, under two lines, are not one.
  assert.deepEqual(at([1, 2, 3, 3, 2, 3]), ["1/1", "1/2", "1/2", "2/2", "2/2", "1/1"]);
  // A level can be left out: a filter puts bookmarks where tables would be.
  assert.deepEqual(at([1, 3, 2]), ["1/1", "1/1", "1/1"]);
});
