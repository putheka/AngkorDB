import assert from "node:assert/strict";
import { test } from "node:test";

import {
  countWords,
  rowBehind,
  rowOfList,
  rowsPointingHere,
  startWalk,
  stopName,
  walkBack,
  walkOn,
  type Stop,
} from "./walk.ts";

const order = (values: Record<string, string | null>) => (column: string) => values[column] ?? null;
const toUser = {
  constraint: "orders_user_id_fkey",
  schema: "public",
  table: "users",
  pairs: [{ column: "user_id", target: "id" }],
};

test("a key leads to the row it points at; a NULL leads nowhere", () => {
  const stop = rowBehind(toUser, order({ user_id: "42" }));
  assert.deepEqual(stop, {
    kind: "row",
    schema: "public",
    table: "users",
    conditions: [{ column: "id", value: "42" }],
  });
  assert.equal(stop && stopName(stop, "public"), "users 42");
  assert.equal(stop && stopName(stop, "sales"), "public.users 42");
  assert.equal(rowBehind(toUser, order({ user_id: null })), null);
});

test("the rows that point here, with a key of two columns", () => {
  const fk = {
    constraint: "lines_fkey",
    schema: "public",
    table: "lines",
    columns: ["order_id", "region"],
    referencedColumns: ["id", "code"],
  };
  const stop = rowsPointingHere(fk, order({ id: "7", code: "KH" }));
  assert.deepEqual(stop?.conditions, [
    { column: "order_id", value: "7" },
    { column: "region", value: "KH" },
  ]);
  assert.equal(stop && stopName(stop, "public"), "lines");
  assert.equal(rowsPointingHere(fk, order({ id: "7", code: null })), null);
});

test("a row of a list is found by its key, if the table has one", () => {
  const list: Stop = { kind: "list", schema: "public", table: "orders", conditions: [] };
  const valueOf = order({ id: "88" });
  assert.deepEqual(rowOfList(list, { kind: "primaryKey", columns: ["id"] }, valueOf), {
    kind: "row",
    schema: "public",
    table: "orders",
    conditions: [{ column: "id", value: "88" }],
  });
  assert.equal(rowOfList(list, { kind: "ctid" }, valueOf), null);
});

test("walking on, back, and on again another way", () => {
  const stop = (table: string): Stop => ({ kind: "row", schema: "public", table, conditions: [] });
  const two = walkOn(walkOn(startWalk("k1"), stop("users")), stop("orders"));
  assert.equal(two.depth, 2);
  const back = walkBack(two, 1);
  assert.equal(back.steps.length, 2); // still there, to slide out
  const other = walkOn(back, stop("invoices"));
  assert.deepEqual(
    other.steps.map((s) => s.stop.table),
    ["users", "invoices"],
  );
  assert.equal(new Set([...two.steps, ...other.steps].map((s) => s.id)).size, 3);
  assert.equal(walkBack(other, -1).depth, 0);
  assert.equal(walkBack(walkBack(other, 0), 2).depth, 0);
});

test("counts in words", () => {
  const found = { count: 0, capped: false, timedOut: false };
  assert.equal(countWords(found), "0 rows");
  assert.equal(countWords({ ...found, count: 1 }), "1 row");
  assert.equal(countWords({ ...found, count: 1000, capped: true }), "1,000+ rows");
  assert.equal(countWords({ ...found, timedOut: true }), "many rows");
});
