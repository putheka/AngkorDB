/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseRowJump, rowFilters } from "./rowJump.ts";

const COLUMNS = ["id", "email", "Name", "order_id", "line_no"];
const eq = (column: string, value: string) => ({ column, op: "eq", values: [value] });

test("a table name followed by something is a jump", () => {
  assert.deepEqual(parseRowJump("users 42"), { schema: null, table: "users", rest: "42" });
  assert.deepEqual(parseRowJump("  public.users   email=a@b.co  "), {
    schema: "public",
    table: "users",
    rest: "email=a@b.co",
  });
  for (const query of ["users", "users ", "", "   "]) assert.equal(parseRowJump(query), null);
});

test("a bare value is the key", () => {
  assert.deepEqual(rowFilters("users", "42", COLUMNS, ["id"]), { filters: [eq("id", "42")] });
  // A text key keeps its spaces, quotes and equals signs.
  assert.deepEqual(rowFilters("t", "O'Brien; --", COLUMNS, ["id"]), {
    filters: [eq("id", "O'Brien; --")],
  });
  assert.deepEqual(rowFilters("t", "ab=cd", COLUMNS, ["id"]), { filters: [eq("id", "ab=cd")] });
  assert.deepEqual(rowFilters("t", '"a b"', COLUMNS, ["id"]), { filters: [eq("id", "a b")] });
});

test("a key of two columns takes two values", () => {
  const key = ["order_id", "line_no"];
  for (const rest of ["5 2", "5,2", "5, 2"]) {
    assert.deepEqual(rowFilters("order_items", rest, COLUMNS, key), {
      filters: [eq("order_id", "5"), eq("line_no", "2")],
    });
  }
  assert.deepEqual(rowFilters("order_items", "5", COLUMNS, key), {
    error: "order_items needs 2 values: order_id, line_no.",
  });
});

test("column=value finds by any column", () => {
  assert.deepEqual(rowFilters("users", "email = a@b.co", COLUMNS, ["id"]), {
    filters: [eq("email", "a@b.co")],
  });
  // The column's own capitals are used, and a value may hold commas.
  assert.deepEqual(rowFilters("users", "name=Lee, Ana", COLUMNS, []), {
    filters: [eq("Name", "Lee, Ana")],
  });
  assert.deepEqual(rowFilters("users", "order_id=5, line_no=2", COLUMNS, []), {
    filters: [eq("order_id", "5"), eq("line_no", "2")],
  });
  assert.deepEqual(rowFilters("users", "email=a, nope=1", COLUMNS, []), {
    error: "users has no column “nope”.",
  });
});

test("without a key, a bare value says what to write", () => {
  assert.deepEqual(rowFilters("event_log", "42", COLUMNS, []), {
    error: "event_log has no primary key. Write column=value.",
  });
});
