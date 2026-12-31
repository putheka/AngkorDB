import assert from "node:assert/strict";
import { test } from "node:test";

import { dropAt, dropped, nudge, saveStep, versionOf } from "./savedOrigin.ts";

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
const all = () => true;
const noReports = (folder: string) => folder !== "Reports";

test("what is above a dropped query says where it lands", () => {
  // On the screen: 1, 2, 3, Reports, 4.
  assert.deepEqual(dropAt(groups, all, 3, 0), { folder: "", before: 1 });
  assert.deepEqual(dropAt(groups, all, 1, 1), { folder: "", before: 3 });
  assert.deepEqual(dropAt(groups, all, 1, 2), { folder: "", before: null });
  // Right below the name of the folder, and below its last query.
  assert.deepEqual(dropAt(groups, all, 1, 3), { folder: "Reports", before: 4 });
  assert.deepEqual(dropAt(groups, all, 1, 4), { folder: "Reports", before: null });
  // Closed, it takes the query at its end.
  assert.deepEqual(dropAt(groups, noReports, 1, 3), { folder: "Reports", before: null });
  // Above the only folder there is.
  const only = [{ folder: "Reports", items: [{ id: 4 }, { id: 5 }] }];
  assert.deepEqual(dropAt(only, all, 5, 0), { folder: "", before: null });
});

test("dropping it where it is changes nothing", () => {
  assert.equal(dropAt(groups, all, 2, 1), null);
  assert.equal(dropAt(groups, all, 3, 2), null);
  assert.equal(dropAt(groups, all, 4, 4), null);
});

test("the list shows a drop at once", () => {
  const list = [
    { id: 1, folder: "" },
    { id: 2, folder: "" },
    { id: 4, folder: "Reports" },
  ];
  const after = (id: number, folder: string, before: number | null) =>
    dropped(list, id, { folder, before }).map((q) => `${q.id}${q.folder}`);
  assert.deepEqual(after(2, "", 1), ["2", "1", "4Reports"]);
  assert.deepEqual(after(1, "Reports", 4), ["2", "1Reports", "4Reports"]);
  assert.deepEqual(after(1, "Reports", null), ["2", "4Reports", "1Reports"]);
});

test("one place up or down from the menu", () => {
  assert.deepEqual(nudge(groups, 2, -1), { folder: "", before: 1 });
  assert.deepEqual(nudge(groups, 2, 1), { folder: "", before: null });
  assert.equal(nudge(groups, 1, -1), null);
  assert.equal(nudge(groups, 4, 1), null);
});
