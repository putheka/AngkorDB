/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DiagramChange, Marks } from "./diagramEdits.ts";
import { approvalLines, failureText, positionsAfterApply } from "./applySupport.ts";
import type { Card } from "../layout.ts";

const drop = (table: string): DiagramChange => ({ kind: "dropTable", schema: "public", table });

test("the approval names the changes, the transaction and the loss of data", () => {
  const lines = approvalLines([drop("tags")], 1, true);
  assert.deepEqual(lines, [
    "Drop table tags",
    "1 statement, run in one transaction: if one fails, nothing changes",
    "Dropping a table or column deletes its data for good",
  ]);
  const many = approvalLines(
    Array.from({ length: 11 }, (_, i) => drop(`t${i}`)),
    14,
    false,
  );
  assert.equal(many.length, 10);
  assert.equal(many[8], "…and 3 more changes");
  assert.match(many[9] ?? "", /^14 statements, run in one transaction/);
});

const card = (name: string, kind: Card["kind"] = "table"): Card => ({
  id: `public.${name}`,
  schema: "public",
  name,
  kind,
  columns: [],
  hidden: 0,
  width: 100,
  height: 50,
});

test("positions are kept for what exists after the apply, rounded", () => {
  const marks: Marks = {
    tables: {
      gone: { state: "dropped", renamedFrom: null },
      fresh: { state: "new", renamedFrom: null },
    },
    columns: {},
    foreignKeys: {},
  };
  const now = new Map([
    ["public.users", { x: 10.4, y: 20.6 }],
    ["public.fresh", { x: 300, y: 40 }],
    ["public.gone", { x: 1, y: 1 }],
    ["other.stub", { x: 5, y: 5 }],
  ]);
  const cards = [
    card("users"),
    card("fresh"),
    card("gone"),
    { ...card("stub"), id: "other.stub", schema: "other", kind: null },
  ];
  assert.deepEqual(positionsAfterApply(now, cards, marks), {
    "public.users": { x: 10, y: 21 },
    "public.fresh": { x: 300, y: 40 },
  });
});

test("a failure says which statement and that nothing changed", () => {
  assert.equal(
    failureText(2, 5, 'relation "x" does not exist'),
    'Statement 3 of 5 failed: relation "x" does not exist. Nothing was changed.',
  );
  assert.equal(failureText(0, 1, "boom."), "Statement 1 of 1 failed: boom. Nothing was changed.");
});
