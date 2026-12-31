import assert from "node:assert/strict";
import test from "node:test";

import {
  chooseDropped,
  dropPlace,
  dropPrompt,
  dropTarget,
  isImportable,
  refusal,
} from "./fileDrop.ts";

test("data files are importable, whatever the case, and nothing else is", () => {
  for (const f of ["/a/b.csv", "/a/B.CSV", "/a/x.tsv", "/a/x.json", "/a/x.NDJSON", "/a/x.jsonl"]) {
    assert.ok(isImportable(f), f);
  }
  for (const f of ["/a/b.sql", "/a/b", "/a/.csv", "/a.d/csv", "/a/b.csv.zip", "/a/b.png"]) {
    assert.ok(!isImportable(f), f);
  }
});

test("the first importable file is taken and the rest are counted as left", () => {
  assert.deepEqual(chooseDropped(["/a/x.png", "/a/y.csv", "/a/z.json"]), {
    path: "/a/y.csv",
    left: 2,
  });
  assert.deepEqual(chooseDropped(["/a/y.csv"]), { path: "/a/y.csv", left: 0 });
  assert.deepEqual(chooseDropped(["/a/x.png", "/a/y.sql"]), { path: null, left: 2 });
  assert.deepEqual(chooseDropped([]), { path: null, left: 0 });
});

test("a file goes into the table in front, or becomes a new table", () => {
  const table = { kind: "table", schema: "sales", name: "orders", objectKind: "table" };
  assert.deepEqual(dropTarget(table, "public"), { schema: "sales", table: "orders" });
  assert.deepEqual(dropTarget({ ...table, objectKind: "partitionedTable" }, null), {
    schema: "sales",
    table: "orders",
  });
  // Views and foreign tables can't be imported into; neither can other tabs, or none.
  assert.deepEqual(dropTarget({ ...table, objectKind: "view" }, "app"), {
    schema: "app",
    table: null,
  });
  assert.deepEqual(dropTarget({ kind: "query" }, null), { schema: "public", table: null });
  assert.deepEqual(dropTarget(null, "app"), { schema: "app", table: null });
});

test("the place under the pointer decides", () => {
  const front = { kind: "table", schema: "sales", name: "orders", objectKind: "table" };
  const row = { schema: "app", table: "users" };
  const at = (row: { schema: string; table: string } | null, overSidebar: boolean) =>
    dropPlace({ row, overSidebar }, front, "public");
  assert.deepEqual(at(row, true), row);
  assert.deepEqual(at(null, true), { schema: "public", table: null });
  assert.deepEqual(at(null, false), { schema: "sales", table: "orders" });
});

test("the prompts say where the file goes and why it can't", () => {
  assert.equal(dropPrompt({ schema: "s", table: "t" }, "/a/b.csv"), "Add to t");
  assert.equal(dropPrompt({ schema: "s", table: null }, "/a/b.csv"), "New table from b.csv");
  assert.match(refusal(["/a.png"]), /That file/);
  assert.match(refusal(["/a.png", "/b.png"]), /None of those/);
});
