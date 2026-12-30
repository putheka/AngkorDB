import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowRef, UndoData } from "../../../bindings.ts";
import { EMPTY_CHANGES, keyOf, setCell, toTableChanges } from "./changes.ts";
import { describeUndo, planUndo, undoRefs } from "./undoSave.ts";

const key = (id: string): RowRef => ({ kind: "key", columns: ["id"], values: [id] });
const plain = (name: string) => ({ name, generated: false, identity: null });
const COLUMNS = [plain("id"), plain("name"), { ...plain("size"), generated: true }];

const UNDO: UndoData = {
  columns: ["id", "name", "size"],
  updated: [{ row: key("20"), before: ["2", null, "0"], after: ["20", "two", "3"] }],
  inserted: [{ row: key("4"), after: ["4", "four", "4"] }],
  deleted: [{ row: key("1"), before: ["1", "one", "3"] }],
  triggers: false,
  cascades: false,
};
const UNTOUCHED = [["20", "two", "3"], ["4", "four", "4"], null];
let n = 0;
const newId = () => `new-${++n}`;

test("a save is taken back by the reverse edits, generated columns left out", () => {
  assert.deepEqual(undoRefs(UNDO), [key("20"), key("4"), key("1")]);
  const plan = planUndo(UNDO, UNTOUCHED, COLUMNS, EMPTY_CHANGES, newId);
  assert.deepEqual([plan.rows, plan.leftOut, plan.newIds], [3, 0, 0]);
  assert.deepEqual(toTableChanges(plan.changes), {
    updates: [
      { row: key("20"), values: { id: { kind: "value", text: "2" }, name: { kind: "null" } } },
    ],
    inserts: [
      { values: { id: { kind: "value", text: "1" }, name: { kind: "value", text: "one" } } },
    ],
    deletes: [key("4")],
  });
});

test("rows changed, removed or taken again since are left alone", () => {
  const plan = planUndo(
    UNDO,
    [["20", "someone else", "3"], null, ["1", "again", "5"]],
    COLUMNS,
    EMPTY_CHANGES,
    newId,
  );
  assert.deepEqual([plan.rows, plan.leftOut], [0, 3]);
  assert.deepEqual(plan.changes, EMPTY_CHANGES);
  assert.deepEqual(describeUndo(plan, UNDO, "⌘S"), {
    title: "Nothing to undo",
    description: "3 rows left alone: changed since the save.",
  });
});

test("an edit made after the save is kept, and so are the ones of other rows", () => {
  let staged = setCell(EMPTY_CHANGES, key("20"), "name", "two", { kind: "value", text: "newer" });
  staged = setCell(staged, key("7"), "name", "seven", { kind: "null" });
  const plan = planUndo(UNDO, UNTOUCHED, COLUMNS, staged, newId);
  assert.deepEqual([plan.rows, plan.leftOut], [2, 1]);
  assert.deepEqual(plan.changes.updates, staged.updates);
  assert.ok(keyOf(key("4")) in plan.changes.deletes);
});

test("an id only the server gives out is not asked for, and that is said", () => {
  const columns = [{ ...plain("id"), identity: "always" as const }, plain("name"), plain("size")];
  const only = { ...UNDO, updated: [], inserted: [], cascades: true, triggers: true };
  const plan = planUndo(only, [null], columns, EMPTY_CHANGES, newId);
  assert.deepEqual(Object.keys(plan.changes.inserts[0]?.values ?? {}), ["name", "size"]);
  assert.deepEqual(describeUndo(plan, only, "⌘S"), {
    title: "Put back 1 row",
    description:
      "Not saved yet: check, then press ⌘S. 1 row will get a new id. Linked rows in other tables don't come back. What triggers did elsewhere stays.",
  });
});
