/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EMPTY_LAYOUT,
  frozenCount,
  findColumns,
  matchColumns,
  sanitizeLayout,
  toggleNamed,
  togglePinned,
  visibleColumns,
  withHidden,
} from "./columns.ts";

const columns = [
  { name: "id", typeName: "bigint" },
  { name: "packageable_type", typeName: "character varying(255)" },
  { name: "packageable_id", typeName: "bigint" },
  { name: "total_price", typeName: "numeric(20,6)" },
  { name: "created_at", typeName: "timestamp with time zone" },
];

test("an empty search keeps every column", () => {
  assert.equal(matchColumns(columns, ""), columns);
  assert.equal(matchColumns(columns, "   "), columns);
});

test("search looks at the name and the type, ignoring case", () => {
  assert.deepEqual(
    matchColumns(columns, "PACKAGEABLE").map((c) => c.name),
    ["packageable_type", "packageable_id"],
  );
  assert.deepEqual(
    matchColumns(columns, "bigint").map((c) => c.name),
    ["id", "packageable_id"],
  );
});

test("every word of the search has to match", () => {
  assert.deepEqual(
    matchColumns(columns, "packageable bigint").map((c) => c.name),
    ["packageable_id"],
  );
  assert.deepEqual(matchColumns(columns, "packageable nothing"), []);
});

test("a typed name finds the closest columns first", () => {
  const names = (query: string) => findColumns(columns, query).map((c) => c.name);
  assert.equal(findColumns(columns, " "), columns);
  assert.deepEqual(names("id"), ["id", "packageable_id"]);
  assert.deepEqual(names("p"), [
    "packageable_type",
    "packageable_id",
    "total_price",
    "created_at", // `timestamp`
  ]);
  assert.deepEqual(names("PackageableId"), ["packageable_id"]);
  assert.deepEqual(names("bigint"), ["id", "packageable_id"]);
  assert.deepEqual(names("packageable bigint"), ["packageable_id"]);
  assert.deepEqual(names("nothing"), []);
});

test("hiding and showing only touch the named columns", () => {
  const layout = { ...EMPTY_LAYOUT, hidden: ["a", "b"] };
  assert.deepEqual(withHidden(layout, ["c", "d"], true).hidden, ["a", "b", "c", "d"]);
  assert.deepEqual(withHidden(layout, ["b", "x"], false).hidden, ["a"]);
});

test("hiding a column that is already hidden does not list it twice", () => {
  const layout = { ...EMPTY_LAYOUT, hidden: ["a"] };
  assert.deepEqual(withHidden(layout, ["a", "b"], true).hidden, ["a", "b"]);
});

const result = (name: string) => ({ name, typeName: "text", typeOid: 25 });
const shown = (names: string[], layout: typeof EMPTY_LAYOUT) =>
  visibleColumns(names.map(result), layout).map((v) => v.column.name);

test("pinned columns come first, each side keeping the saved order", () => {
  const layout = { ...EMPTY_LAYOUT, order: ["c", "b", "a", "d"], pinned: ["a", "d"] };
  assert.deepEqual(shown(["a", "b", "c", "d"], layout), ["a", "d", "c", "b"]);
  assert.deepEqual(togglePinned(layout, "a").pinned, ["d"]);
  assert.deepEqual(togglePinned(layout, "b").pinned, ["a", "d", "b"]);
});

test("a saved layout survives new and dropped columns", () => {
  const layout = { ...EMPTY_LAYOUT, order: ["gone", "b", "a"], pinned: ["gone"], hidden: ["gone"] };
  assert.deepEqual(shown(["a", "b", "added"], layout), ["b", "a", "added"]);
});

test("pinning more than fits leaves room to scroll", () => {
  assert.equal(frozenCount([100, 100, 100], 1000), 3);
  assert.equal(frozenCount([300, 300, 300], 900), 2);
  assert.equal(frozenCount([900], 900), 0);
  assert.equal(frozenCount([100], 0), 0);
});

test("a key with names beside it gets the room for them, once", () => {
  const layout = { ...EMPTY_LAYOUT, widths: { user_id: 90, team_id: 300 } };
  const shown = toggleNamed(toggleNamed(layout, "user_id"), "team_id");
  assert.deepEqual(shown.named, ["user_id", "team_id"]);
  assert.deepEqual(shown.widths, { user_id: 200, team_id: 300 });
  assert.deepEqual(toggleNamed(shown, "user_id").named, ["team_id"]);
});

test("a layout from storage is cleaned", () => {
  assert.deepEqual(sanitizeLayout(null), EMPTY_LAYOUT);
  assert.deepEqual(
    sanitizeLayout({ order: ["a", 1], hidden: "no", widths: { a: 5, b: "x", c: 300.4 } }),
    { order: ["a"], hidden: [], widths: { a: 20, c: 300 }, pinned: [], named: [] },
  );
});
