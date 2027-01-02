import assert from "node:assert/strict";
import { test } from "node:test";

import { pathOf } from "./tabPath.ts";

const base = { id: "t", preview: false };

test("a table is in its own schema, not in the one that is browsed", () => {
  assert.deepEqual(
    pathOf(
      { ...base, kind: "table", schema: "sales", name: "orders", objectKind: "view" },
      "public",
    ),
    { schema: "sales", object: { name: "orders", kind: "view" } },
  );
});

test("a diagram and a search are about a schema", () => {
  const sales = { schema: "sales", object: null };
  assert.deepEqual(pathOf({ ...base, kind: "diagram", schema: "sales" }, "public"), sales);
  assert.deepEqual(pathOf({ ...base, kind: "search", schema: "sales" }, "public"), sales);
});

test("a query is about the whole database, and with no tab it is the schema that is browsed", () => {
  const none = { schema: null, object: null };
  assert.deepEqual(pathOf({ ...base, kind: "query", number: 1 }, "public"), none);
  assert.deepEqual(pathOf({ ...base, kind: "activity" }, "public"), none);
  assert.deepEqual(pathOf(undefined, "public"), { schema: "public", object: null });
});
