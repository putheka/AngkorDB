/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EMPTY_FILTER,
  cellConditions,
  changeOperator,
  conditionText,
  formatList,
  fromText,
  newDraft,
  parseList,
  removeCondition,
  replaceCondition,
  settle,
  toText,
  withAlsoWhere,
  withCondition,
  withRawWhere,
  withValueFilter,
  withoutEach,
} from "./filters.ts";

const words = (state: typeof EMPTY_FILTER) => state.drafts.map((d) => conditionText(d));

test("every new chip has an id of its own", () => {
  const ids = Array.from({ length: 50 }, () => newDraft("a").id);
  assert.equal(new Set(ids).size, 50);
});

test("chips and what is applied are always the same", () => {
  let state = withValueFilter(EMPTY_FILTER, "status", "active");
  state = withCondition(state, "total", "ge", ["10"]);
  assert.deepEqual(words(state), ["status is active", "total is at least 10"]);
  assert.deepEqual(state.applied.filters, [
    { column: "status", op: "eq", values: ["active"] },
    { column: "total", op: "ge", values: ["10"] },
  ]);
  assert.equal(state.open, true);
  const id = state.drafts[1]?.id ?? "";
  state = replaceCondition(state, id, { column: "total", op: "lt", values: ["5"] });
  assert.deepEqual([state.drafts[1]?.id, state.applied.filters[1]?.op], [id, "lt"]);
  state = removeCondition(state, id);
  assert.equal(state.applied.filters.length, 1);
});

test("the same condition once, and one 'is' for each column", () => {
  const active = withValueFilter(EMPTY_FILTER, "status", "active");
  assert.deepEqual(words(withValueFilter(active, "status", "active")), ["status is active"]);
  assert.deepEqual(words(withValueFilter(active, "status", "invited")), ["status is invited"]);
  assert.equal(withCondition(active, "status", "ne", ["invited"]).drafts.length, 2);
  assert.deepEqual(words(withValueFilter(active, "name", null)), [
    "status is active",
    "name is NULL",
  ]);
});

test("a WHERE stands beside the conditions", () => {
  const both = withRawWhere(withValueFilter(EMPTY_FILTER, "a", "1"), "  b > 2 ");
  assert.deepEqual([both.applied.filters.length, both.applied.rawWhere], [1, "b > 2"]);
  assert.equal(withRawWhere(both, "  ").applied.rawWhere, null);
});

test("what is typed becomes a condition only when it is complete", () => {
  const text = { column: "a", op: "between" as const, boxes: ["1", ""] };
  assert.equal(fromText(text), "Enter both values.");
  assert.equal(fromText(changeOperator(text, "eq")) instanceof Object, true);
  assert.deepEqual(fromText(changeOperator(text, "isNull")), {
    column: "a",
    op: "isNull",
    values: [],
  });
  const list = { column: "a", op: "in" as const, values: ["x", "y, z", 'say "hi"', " pad"] };
  assert.deepEqual(fromText(toText(list)), list);
  assert.deepEqual(parseList(formatList(list.values)), list.values);
});

test("chips say it in words that suit the type, and stay short", () => {
  const at = { column: "at", op: "lt" as const, values: ["2026-01-31"] };
  assert.equal(conditionText(at, "time"), "at is before 2026-01-31");
  assert.equal(conditionText(at, "number"), "at is less than 2026-01-31");
  assert.equal(
    conditionText({ column: "n", op: "in", values: ["1", "2", "3", "4"] }),
    "n is any of 1, 2 or 2 more",
  );
  assert.equal(conditionText({ column: "n", op: "eq", values: [""] }), "n is empty text");
  assert.ok(conditionText({ column: "n", op: "eq", values: ["x".repeat(200)] }).length < 50);
});

test("a cell offers what makes sense for it", () => {
  assert.deepEqual(cellConditions("text", "a"), ["ne", "isNull", "isNotNull"]);
  assert.deepEqual(cellConditions("number", "1"), ["ne", "ge", "le", "isNull", "isNotNull"]);
  assert.deepEqual(cellConditions("number", null), ["isNotNull"]);
});

test("a saved filter shows what was in force, with its ids", () => {
  const settled = settle({
    open: true,
    drafts: [newDraft("typed"), { id: "f1", column: "a", op: "eq", values: ["1"] }],
    applied: {
      filters: [
        { column: "a", op: "eq", values: ["1"] },
        { column: "b", op: "isNull", values: [] },
      ],
      rawWhere: null,
    },
  });
  assert.deepEqual(words(settled), ["a is 1", "b is NULL"]);
  assert.equal(settled.drafts[0]?.id, "f1");
});

test("every way to loosen a filter by one", () => {
  const state = withRawWhere(
    withCondition(withValueFilter(EMPTY_FILTER, "a", "1"), "b", "ne", ["2"]),
    "c > 3",
  );
  const ways = withoutEach(state);
  assert.deepEqual(
    ways.map((w) => [w.applied.filters.length, w.applied.rawWhere]),
    [
      [1, "c > 3"],
      [1, "c > 3"],
      [2, null],
    ],
  );
  assert.deepEqual(ways.at(-1)?.id, null);
});

test("one more thing that has to be true keeps the raw WHERE there was", () => {
  const one = withAlsoWhere(EMPTY_FILTER, "p->>'a' = '1'");
  assert.equal(one.applied.rawWhere, "p->>'a' = '1'");
  assert.equal(one.open, true);
  assert.equal(withAlsoWhere(one, "p->>'a' = '1'").applied.rawWhere, "p->>'a' = '1'");
  // The parentheses keep an OR together, the line break ends a comment.
  const either = withRawWhere(EMPTY_FILTER, "a OR b");
  assert.equal(withAlsoWhere(either, "c").applied.rawWhere, "(a OR b) AND c");
  const comment = withRawWhere(EMPTY_FILTER, "a -- why");
  assert.equal(withAlsoWhere(comment, "c").applied.rawWhere, "(a -- why\n) AND c");
});
