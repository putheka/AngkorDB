import assert from "node:assert/strict";
import { test } from "node:test";

import { dropPlace, nudge, saveStep, versionOf } from "./savedOrigin.ts";

test("⌘S writes back what was opened here, and asks when it changed elsewhere", () => {
  const origin = { id: 3, name: "Orders", version: versionOf("SELECT 1") };
  assert.equal(saveStep(undefined, [], "SELECT 1"), "name");
  assert.equal(saveStep(origin, [{ id: 3, sql: "SELECT 1\n" }], "SELECT 2"), "write");
  assert.equal(saveStep(origin, [{ id: 3, sql: "SELECT 9" }], "SELECT 2"), "ask");
  // Both made the same change: there is nothing to lose.
  assert.equal(saveStep(origin, [{ id: 3, sql: "SELECT 2" }], " SELECT 2 "), "write");
  assert.equal(saveStep(origin, [{ id: 4, sql: "SELECT 1" }], "SELECT 2"), "gone");
});

test("a version tells texts apart", () => {
  const texts = ["", "a", "b", "ab", "ba", "SELECT 1", "SELECT 2", "SELECT  1", "សុភា"];
  assert.equal(new Set(texts.map(versionOf)).size, texts.length);
});

const groups = [
  { folder: "", items: [{ id: 1 }, { id: 2 }, { id: 3 }] },
  { folder: "Reports", items: [{ id: 4 }] },
];
const on = (id: number, lower: boolean) => ({ kind: "query", id, lower }) as const;

test("dropping a query between others, or into a folder", () => {
  assert.deepEqual(dropPlace(groups, 3, on(1, false)), { folder: "", before: 1 });
  assert.deepEqual(dropPlace(groups, 1, on(2, true)), { folder: "", before: 3 });
  assert.deepEqual(dropPlace(groups, 1, on(3, true)), { folder: "", before: null });
  assert.deepEqual(dropPlace(groups, 1, on(4, false)), { folder: "Reports", before: 4 });
  assert.deepEqual(dropPlace(groups, 1, { kind: "folder", folder: "Reports" }), {
    folder: "Reports",
    before: null,
  });
});

test("dropping it where it is changes nothing", () => {
  assert.equal(dropPlace(groups, 2, on(2, true)), null);
  assert.equal(dropPlace(groups, 2, on(1, true)), null);
  assert.equal(dropPlace(groups, 2, on(3, false)), null);
  assert.equal(dropPlace(groups, 3, on(3, true)), null);
  assert.equal(dropPlace(groups, 4, { kind: "folder", folder: "Reports" }), null);
});

test("one place up or down from the menu", () => {
  assert.deepEqual(nudge(groups, 2, -1), { folder: "", before: 1 });
  assert.deepEqual(nudge(groups, 2, 1), { folder: "", before: null });
  assert.equal(nudge(groups, 1, -1), null);
  assert.equal(nudge(groups, 4, 1), null);
});
