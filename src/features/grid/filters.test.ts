/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EMPTY_FILTER,
  addDraftAfter,
  changeOperator,
  newDraft,
  removeDraft,
  withColumnRow,
  type FilterState,
} from "./filters.ts";

/** A bar saved by an earlier launch, whose ids were counted from `f1`. */
const restored: FilterState = {
  ...EMPTY_FILTER,
  drafts: [{ id: "f1", column: "a", op: "eq", values: ["1"] }],
};

test("every new row has an id of its own", () => {
  const ids = Array.from({ length: 50 }, () => newDraft("a").id);
  assert.equal(new Set(ids).size, 50);
  assert.ok(!ids.includes("f1"));
});

test("a row added to a restored bar is changed and removed on its own", () => {
  const two = addDraftAfter(restored, "f1", "b");
  const added = two.drafts[1]?.id ?? "";
  assert.deepEqual(
    changeOperator(two, added, "between").drafts.map((d) => d.op),
    ["eq", "between"],
  );
  assert.deepEqual(
    removeDraft(two, added, "a").drafts.map((d) => d.column),
    ["a"],
  );
});

test("filtering by a column adds a row for it and drops the blank one", () => {
  const blank: FilterState = { ...EMPTY_FILTER, drafts: [newDraft("a")] };
  const one = withColumnRow(blank, "b");
  assert.equal(one.open, true);
  assert.deepEqual(
    one.drafts.map((d) => d.column),
    ["b"],
  );
  assert.deepEqual(
    withColumnRow(restored, "b").drafts.map((d) => d.column),
    ["a", "b"],
  );
  assert.deepEqual(withColumnRow(restored, "b").applied, restored.applied);
});
