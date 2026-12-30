import assert from "node:assert/strict";
import { test } from "node:test";

import type { ObjectKind, RowIdentity } from "@/bindings";

import { readOnlyBecause } from "./readOnly.ts";

const key: RowIdentity = { kind: "primaryKey", columns: ["id"] };
const refused: RowIdentity = { kind: "readOnly", reason: "from the server" };

test("a table with a key, or one still being read, can be changed", () => {
  assert.equal(readOnlyBecause("off", "table", key), null);
  assert.equal(readOnlyBecause("confirm", "partitionedTable", key), null);
  assert.equal(readOnlyBecause("touch-id", "table"), null);
  assert.equal(readOnlyBecause("off", "table", { kind: "ctid" }), null);
});

test("the connection comes first: changing anything else would not help", () => {
  assert.equal(readOnlyBecause("read-only", "view", refused)?.wayOut.to, "safeMode");
});

test("each reason has its own sentence", () => {
  const kinds: ObjectKind[] = ["view", "materializedView", "foreignTable", "partitionedTable"];
  const reasons = kinds.map((kind) => readOnlyBecause("off", kind, refused)?.reason);
  reasons.push(readOnlyBecause("read-only", "table", key)?.reason);
  assert.equal(new Set(reasons).size, 5);
  assert.ok(!reasons.includes(undefined));
});
