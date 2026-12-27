/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { rowTitle } from "./rowTitle.ts";

const title = (row: Record<string, string | null>) =>
  rowTitle(
    Object.keys(row).map((name) => ({ name })),
    (column) => row[column] ?? null,
    "Row 5",
  );

test("a row is called by its name before its address", () => {
  assert.equal(title({ id: "5", email: "a@b.c", name: "Sok" }), "Sok");
  assert.equal(title({ id: "5", email: "a@b.c", name: null }), "a@b.c");
  assert.equal(title({ id: "5", Title: "Hello" }), "Hello");
  assert.equal(title({ id: "5", product_name: "Tea" }), "Tea");
});

test("a row with nothing to call it keeps its number", () => {
  assert.equal(title({ id: "5", total: "1.00" }), "Row 5");
  assert.equal(title({ id: "5", name: "  " }), "Row 5");
});
