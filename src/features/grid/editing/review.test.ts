/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CellValue } from "../../../bindings.ts";
import {
  addNewRow,
  EMPTY_CHANGES,
  setCell,
  summarize,
  toggleDeleted,
  type ChangeSet,
} from "./changes.ts";
import type { Problem } from "./problems.ts";
import { differenceOf, reviewRows, takeBackField, takeBackRow } from "./review.ts";

const text = (value: string): CellValue => ({ kind: "value", text: value });
const row = (id: string) => ({ kind: "key" as const, columns: ["id"], values: [id] });
const KEY7 = 'k:["7"]';

function staged(): ChangeSet {
  let changes = setCell(EMPTY_CHANGES, row("7"), "name", "Ana", text("Anna"));
  changes = setCell(changes, row("7"), "note", null, text(""));
  changes = setCell(changes, row("8"), "qty", "1", text("x"));
  changes = setCell(changes, row("9"), "qty", "1", text("2"));
  changes = toggleDeleted(changes, [row("9")]);
  return addNewRow(changes, { id: "n1", values: { name: text("Bo") } });
}
const wrong: Problem = {
  row: { kind: "page", key: 'k:["8"]' },
  rowName: "id 8",
  column: "qty",
  message: "Use a whole number, like 12.",
  sure: true,
};
const missing: Problem = {
  row: { kind: "new", id: "n1" },
  rowName: "New row 1",
  column: "email",
  message: "It has no value yet, and the table needs one.",
  sure: false,
};

test("a block per row, the ones with a problem first", () => {
  const rows = reviewRows(staged(), [wrong, missing]);
  assert.deepEqual(
    rows.map((r) => [r.kind, r.name, r.fields.map((f) => f.column)]),
    [
      ["update", "id 8", ["qty"]],
      ["insert", "New row 1", ["name", "email"]],
      ["update", "id 7", ["name", "note"]],
      ["delete", "id 9", []],
    ],
  );
  assert.equal(rows[0]?.fields[0]?.problem, wrong);
  // NULL and an empty text are two different things.
  assert.deepEqual(rows[2]?.fields[1]?.before, { kind: "null" });
  assert.deepEqual(rows[2]?.fields[1]?.after, text(""));
});

test("a field or a row can be taken back", () => {
  const changes = staged();
  const back = takeBackField(changes, { kind: "page", key: KEY7 }, "name");
  assert.deepEqual(Object.keys(back.updates[KEY7]?.values ?? {}), ["note"]);
  const none = takeBackField(back, { kind: "page", key: KEY7 }, "note");
  assert.equal(KEY7 in none.updates, false);
  assert.deepEqual(takeBackField(changes, { kind: "new", id: "n1" }, "name").inserts, [
    { id: "n1", values: {} },
  ]);

  let left = changes;
  for (const r of reviewRows(changes, [])) left = takeBackRow(left, r);
  // The edit under the delete is what remains, as in the grid.
  assert.deepEqual(summarize(left), { cells: 1, rows: 1, inserts: 0, deletes: 0, total: 1 });
});

test("only the letters that changed", () => {
  assert.deepEqual(differenceOf("Ana Silva", "Anna Silva"), {
    lead: "An",
    removed: "",
    added: "n",
    tail: "a Silva",
  });
  assert.deepEqual(differenceOf("paid", "shipped"), {
    lead: "",
    removed: "paid",
    added: "shipped",
    tail: "",
  });
  assert.deepEqual(differenceOf("", "new"), { lead: "", removed: "", added: "new", tail: "" });
  assert.deepEqual(differenceOf("aaa", "aa"), { lead: "aa", removed: "a", added: "", tail: "" });
});

test("of a long text only the part around it", () => {
  const long = "a".repeat(5000);
  const found = differenceOf(`${long}x${long}`, `${long}y${long}`);
  assert.deepEqual([found.removed, found.added], ["x", "y"]);
  assert.equal(found.lead, `…${"a".repeat(32)}`);
  assert.equal(found.tail, `${"a".repeat(32)}…`);
  const other = differenceOf("b".repeat(9000), "c".repeat(9000));
  assert.equal(other.removed.length, 401);
});

test("what is one letter to a reader is not taken apart", () => {
  // Two emoji with the same first half, a skin tone, a family that shares its first person.
  assert.deepEqual(differenceOf("😀", "😁"), { lead: "", removed: "😀", added: "😁", tail: "" });
  assert.equal(differenceOf("👍", "👍🏽").added, "👍🏽");
  assert.equal(differenceOf("👩‍👧", "👩‍👦").removed, "👩‍👧");
  // Khmer: the vowel belongs to its consonant, and so does the stacked one under it.
  assert.deepEqual(differenceOf("កា", "កិ"), { lead: "", removed: "កា", added: "កិ", tail: "" });
  assert.equal(differenceOf("ខ្មែរ", "ខ្លែរ").lead, "");
});

test("a megabyte takes no time", () => {
  const long = "word ".repeat(200_000);
  const from = performance.now();
  differenceOf(`${long}a`, `${long}b`);
  assert.ok(performance.now() - from < 200);
});
