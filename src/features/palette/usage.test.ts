/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { rank } from "./ranking.ts";
import { boosts, noteUse, readUses, startOrder, type Use } from "./usage.ts";

const DAY = 24 * 60 * 60 * 1000;
const used = (...ids: string[]) => ids.reduce<Use[]>((uses, id) => noteUse(uses, id, 0), []);
const command = (label: string) => ({ kind: "command" as const, label, id: label });

test("what is used more goes first, and old use counts less", () => {
  const now = boosts(used("a", "b", "b", "b"), 0);
  assert.ok((now.get("b") ?? 0) > (now.get("a") ?? 0));
  const often = noteUse(used("old", "old", "old"), "new", 60 * DAY);
  const later = boosts(often, 60 * DAY);
  assert.ok((later.get("new") ?? 0) > (later.get("old") ?? 0));
});

test("use decides between equal matches, and never beats the start of the name", () => {
  const items = [command("Export one"), command("Export two"), command("Reexport")];
  const labels = (uses: Use[]) => rank(items, "export", boosts(uses, 0)).map((h) => h.item.label);
  // Equal, nothing used: as they were.
  assert.deepEqual(labels([]), ["Export one", "Export two", "Reexport"]);
  assert.deepEqual(labels(used("Export two")), ["Export two", "Export one", "Reexport"]);
  assert.equal(labels(used(...Array<string>(100).fill("Reexport")))[2], "Reexport");
});

test("the start lists used commands, then those of the tab, then the rest", () => {
  const items = ["activity", "backup", "filter", "add"].map((id) => ({ id }));
  const order = (uses: Use[]) =>
    startOrder(items, boosts(uses, 0), ["add", "filter"]).map((i) => i.id);
  assert.deepEqual(order([]), ["add", "filter", "activity", "backup"]);
  assert.deepEqual(order(used("backup")), ["backup", "add", "filter", "activity"]);
});

test("only so many are kept, and storage is not trusted", () => {
  const ids = Array.from({ length: 300 }, (_, i) => String(i));
  assert.equal(used(...ids).length, 200);
  assert.deepEqual(readUses(null), {});
  assert.deepEqual(
    readUses({ byConnection: { a: [{ id: "x", weight: 1, at: 2 }, { id: 3 }, null], b: "no" } }),
    { a: [{ id: "x", weight: 1, at: 2 }], b: [] },
  );
});
