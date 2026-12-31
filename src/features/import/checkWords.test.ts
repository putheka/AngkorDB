import assert from "node:assert/strict";
import test from "node:test";

import type { ImportCheck, ImportProblem } from "../../bindings.ts";
import { badValue, importLabel, problemText } from "./checkWords.ts";

const problem = (more: Partial<ImportProblem> = {}): ImportProblem => ({
  column: "born",
  source: "Born",
  typeName: "date",
  kind: "invalid",
  rows: 3,
  atLeast: false,
  previewRows: [],
  samples: [],
  ...more,
});
const check = (more: Partial<ImportCheck> = {}): ImportCheck => ({
  rows: 1200,
  moreRows: false,
  badRows: 3,
  preview: [],
  problems: [problem()],
  ...more,
});

test("a problem says how many rows of how many, and what is wrong", () => {
  assert.equal(problemText(problem(), check()), "3 of 1,200 rows have a bad date in born");
  assert.equal(
    problemText(problem({ rows: 1 }), check()),
    "1 of 1,200 rows has a bad date in born",
  );
  assert.equal(
    problemText(problem({ rows: 200, atLeast: true }), check({ rows: 100_000, moreRows: true })),
    "At least 200 of the first 100,000 rows have a bad date in born",
  );
  assert.equal(
    problemText(problem({ kind: "missing", column: "email" }), check()),
    "3 of 1,200 rows have no email, which can't be empty",
  );
});

test("each type has its own words", () => {
  assert.equal(badValue("character varying(20)"), "text longer than 20");
  assert.equal(badValue("timestamp with time zone"), "a bad date or time");
  assert.equal(badValue("time without time zone"), "a bad time");
  assert.equal(badValue("numeric(10,2)"), "a bad number");
  assert.equal(badValue("bigint"), "a bad whole number");
  assert.equal(badValue("interval"), "a value interval doesn't know");
  assert.equal(badValue("date[]"), "a bad list");
});

test("the button counts the rows only when all of them were looked at", () => {
  assert.equal(importLabel(undefined, false), "Import");
  assert.equal(importLabel(check({ badRows: 0, problems: [] }), false), "Import 1,200 rows");
  assert.equal(importLabel(check(), true), "Import 1,197 rows");
  assert.equal(importLabel(check(), false), "Import");
  assert.equal(importLabel(check({ rows: 1, badRows: 0, problems: [] }), false), "Import 1 row");
  assert.equal(importLabel(check({ moreRows: true }), false), "Import");
  assert.equal(importLabel(check({ moreRows: true }), true), "Import the good rows");
});
