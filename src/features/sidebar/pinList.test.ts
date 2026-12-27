/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clashingNames,
  movePin,
  recentNotPinned,
  sanitizePins,
  togglePin,
  type PinnedTable,
} from "./pinList.ts";

const table = (name: string, schema = "public"): PinnedTable => ({ schema, name, kind: "table" });
const names = (list: PinnedTable[]) => list.map((p) => p.name);

test("pinning adds at the end, and again takes it off", () => {
  const pins = togglePin([table("a")], table("b"));
  assert.deepEqual(names(pins), ["a", "b"]);
  assert.deepEqual(names(togglePin(pins, table("a"))), ["b"]);
  // The same name in another schema is another table.
  assert.equal(togglePin(pins, table("a", "audit")).length, 3);
});

test("pins can be put in another order", () => {
  const pins = [table("a"), table("b"), table("c")];
  assert.deepEqual(names(movePin(pins, 0, 2)), ["b", "c", "a"]);
  assert.deepEqual(names(movePin(pins, 2, 0)), ["c", "a", "b"]);
  for (const to of [-1, 3, 1]) assert.deepEqual(names(movePin(pins, 1, to)), ["a", "b", "c"]);
});

test("recent leaves out what is pinned and stops at five", () => {
  const recents = ["a", "b", "c", "d", "e", "f", "g"].map((n) => table(n));
  assert.deepEqual(names(recentNotPinned(recents, [table("b")])), ["a", "c", "d", "e", "f"]);
});

test("a name is only qualified when two schemas have it", () => {
  const clashes = clashingNames([table("users"), table("users", "audit"), table("orders")]);
  assert.deepEqual([...clashes], ["users"]);
  assert.deepEqual([...clashingNames([table("users"), table("users")])], []);
});

test("odd stored pins are dropped", () => {
  assert.deepEqual(sanitizePins("no"), []);
  assert.deepEqual(sanitizePins([1, null, { schema: "s" }, table("ok")]), [table("ok")]);
});
