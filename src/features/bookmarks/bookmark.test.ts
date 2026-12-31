import assert from "node:assert/strict";
import { test } from "node:test";

import type { TypeKind } from "../grid/columnHeader.ts";
import { EMPTY_LAYOUT } from "../grid/columns.ts";
import {
  describeArrangement,
  describeMissing,
  isChanged,
  missingColumns,
  prune,
  suggestName,
  toSql,
  type Arrangement,
  type Bookmark,
} from "./bookmark.ts";
import { readBookmarks } from "./readBookmarks.ts";

const COLUMNS = ["id", "email", "status", "country", "balance", "created_at"];
const KINDS: Record<string, TypeKind> = {
  id: "number",
  balance: "number",
  created_at: "time",
  is_admin: "boolean",
};
const kindOf = (column: string): TypeKind => KINDS[column] ?? "text";

const suspended: Arrangement = {
  filter: { filters: [{ column: "status", op: "eq", values: ["suspended"] }], rawWhere: null },
  sort: [{ column: "created_at", dir: "desc" }],
  layout: EMPTY_LAYOUT,
};
const saved: Bookmark = {
  ...suspended,
  id: "b1",
  name: "Suspended users, newest first",
  schema: "public",
  table: "users",
  objectKind: "table",
  shown: COLUMNS,
};
const none: Arrangement = {
  filter: { filters: [], rawWhere: null },
  sort: [],
  layout: EMPTY_LAYOUT,
};
const users = { schema: "public", name: "users" };

test("the name comes from the filter and the sort", () => {
  assert.equal(suggestName("users", suspended, kindOf), "Suspended users, newest first");
  assert.equal(suggestName("order_items", none, kindOf), "Order items");
  const more: Arrangement = {
    ...none,
    filter: {
      filters: [
        { column: "country", op: "eq", values: ["KH"] },
        { column: "status", op: "eq", values: ["past_due"] },
        { column: "balance", op: "ge", values: ["100"] },
      ],
      rawWhere: null,
    },
    sort: [{ column: "balance", dir: "desc" }],
  };
  assert.equal(
    suggestName("users", more, kindOf),
    "Past due users, country is KH, balance is at least 100, highest balance first",
  );
});

test("a boolean or a number is not put before the table as if it were a word", () => {
  const filter = (column: string, value: string) => ({
    ...none,
    filter: { filters: [{ column, op: "eq" as const, values: [value] }], rawWhere: null },
  });
  assert.equal(suggestName("users", filter("is_admin", "true"), kindOf), "Users, is admin is true");
  assert.equal(suggestName("users", filter("id", "7"), kindOf), "Users, id is 7");
});

test("a suggested name is free and not too long", () => {
  const taken = ["suspended USERS, newest first", "Suspended users, newest first 2"];
  assert.equal(suggestName("users", suspended, kindOf, taken), "Suspended users, newest first 3");
  const long = { ...none, filter: { filters: [], rawWhere: "x = 1 OR ".repeat(40) } };
  assert.ok(suggestName("users", long, kindOf).length <= 80);
});

test("changed: a condition, the sort, a column; not the order of conditions nor a width", () => {
  const changed = (current: Arrangement) => isChanged(saved, current, COLUMNS);
  assert.equal(changed(suspended), false);
  assert.equal(changed({ ...suspended, sort: [] }), true);
  assert.equal(changed({ ...suspended, filter: { filters: [], rawWhere: null } }), true);
  assert.equal(changed({ ...suspended, layout: { ...EMPTY_LAYOUT, hidden: ["email"] } }), true);
  assert.equal(
    changed({ ...suspended, layout: { ...EMPTY_LAYOUT, widths: { email: 300 } } }),
    false,
  );
  // The table's own order written out is the same order.
  assert.equal(changed({ ...suspended, layout: { ...EMPTY_LAYOUT, order: COLUMNS } }), false);

  const [a, b] = [
    { column: "id", op: "gt" as const, values: ["1"] },
    { column: "email", op: "isNull" as const, values: [] },
  ];
  assert.equal(
    isChanged(
      { ...none, filter: { filters: [a, b], rawWhere: null } },
      { ...none, filter: { filters: [b, a], rawWhere: null } },
      COLUMNS,
    ),
    false,
  );
});

test("a column that is gone is left out and named, and that is no change", () => {
  const now = COLUMNS.filter((c) => c !== "status" && c !== "country");
  const missing = missingColumns(saved, now);
  assert.deepEqual(missing, [
    { name: "status", filtered: true, sorted: false },
    { name: "country", filtered: false, sorted: false },
  ]);
  assert.equal(
    describeMissing(missing),
    "status and country are no longer in this table. That part of the filter is left out.",
  );
  const opened = prune(saved, now);
  assert.deepEqual(opened.filter.filters, []);
  assert.deepEqual(opened.sort, saved.sort);
  assert.equal(isChanged(saved, opened, now), false);
  assert.deepEqual(missingColumns(saved, COLUMNS), []);
});

test("many missing columns are counted", () => {
  const missing = missingColumns(saved, []);
  assert.equal(
    describeMissing(missing),
    "status, created_at, id and 3 more columns are no longer in this table. That part of the filter and sort is left out.",
  );
});

test("as SQL: the same filter, sort and columns", () => {
  assert.equal(
    toSql(users, suspended, COLUMNS, 500),
    "SELECT *\nFROM public.users\nWHERE status = 'suspended'\nORDER BY created_at DESC\nLIMIT 500;",
  );
  assert.equal(
    toSql(
      { schema: "public", name: "user" },
      {
        filter: {
          filters: [
            { column: "email", op: "iLike", values: ["o'%"] },
            { column: "id", op: "in", values: ["1", "2"] },
            { column: "balance", op: "between", values: ["1", "9"] },
            { column: "country", op: "isNotNull", values: [] },
          ],
          rawWhere: "WHERE id > 5 OR id < 2 -- odd\n;",
        },
        sort: [{ column: "id", dir: "asc" }],
        layout: { ...EMPTY_LAYOUT, hidden: ["status", "country", "created_at"], pinned: ["email"] },
      },
      COLUMNS,
      100,
    ),
    [
      "SELECT email, id, balance",
      'FROM public."user"',
      "WHERE email::text ILIKE 'o''%'",
      "  AND id IN ('1', '2')",
      "  AND balance BETWEEN '1' AND '9'",
      "  AND country IS NOT NULL",
      "  AND (id > 5 OR id < 2 -- odd\n)",
      "ORDER BY id",
      "LIMIT 100;",
    ].join("\n"),
  );
});

test("what is kept is said before it is saved", () => {
  assert.deepEqual(describeArrangement(suspended, COLUMNS, kindOf), [
    { label: "Filter", text: "status is suspended" },
    { label: "Sort", text: "created_at descending" },
    { label: "Columns", text: "All 6" },
  ]);
});

test("read back from storage: a broken bookmark is dropped, the others stay", () => {
  const text = JSON.stringify({
    here: [saved, { ...saved, id: "" }, { ...saved, objectKind: "nonsense" }, null, 3],
    there: "nothing",
  });
  assert.deepEqual(readBookmarks(JSON.parse(text)), { here: [saved], there: [] });
  assert.deepEqual(readBookmarks(null), {});
  const odd = { ...saved, filter: { filters: [{ column: "a", op: "rm" }], rawWhere: 4 } };
  assert.deepEqual(readBookmarks({ here: [odd] })["here"]?.[0]?.filter, none.filter);
});
