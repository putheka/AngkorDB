/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BIG_INDEX_PLAN,
  BIG_SCAN_PLAN,
  CTE_PLAN,
  INDEX_PLAN,
  JOIN_PLAN,
  LIMIT_PLAN,
  planWithoutActuals,
  SUBQUERY_PLAN,
  UPDATE_PLAN,
} from "../../../dev/planFixtures.ts";
import { parsePlan } from "./plan.ts";
import { comparePlans, headline, plainName } from "./words.ts";

const parse = (value: unknown) => parsePlan(JSON.stringify(value));
const estimated = (value: unknown) => parse(planWithoutActuals(value));

test("the sentence names the step that took the time, for every plan in the test data", () => {
  const said = (value: unknown) => headline(parse(value)).replace(/[\d.]+ ms/, "N ms");
  assert.equal(said(BIG_SCAN_PLAN), "85% of the time went to reading all of metrics_big.");
  // The WITH part is counted once: it is read by a step that waits for it.
  assert.equal(said(CTE_PLAN), "60% of the time went to reading all of metrics_big.");
  // `orders` waited for the subquery, and is not to blame for it.
  assert.equal(said(SUBQUERY_PLAN), "48% of the time went to reading all of metrics_big.");
  // Runs this short have no slow part.
  assert.equal(
    said(JOIN_PLAN),
    "It ran in N ms. The largest part, 25%, went to grouping the rows.",
  );
  assert.match(said(INDEX_PLAN), /^It ran in N ms\. .* went to reading all of users\.$/);
  assert.match(said(UPDATE_PLAN), /^It ran in N ms\. .* went to reading all of short_codes\.$/);
  // Stopped after five rows: not "all of".
  assert.match(said(LIMIT_PLAN), /reading metrics_big row by row\.$/);
});

test("own times add up to no more than the run", () => {
  for (const value of [BIG_SCAN_PLAN, CTE_PLAN, SUBQUERY_PLAN, JOIN_PLAN, INDEX_PLAN]) {
    const plan = parse(value);
    const sum = plan.nodes.reduce((all, n) => all + (n.exclusiveMs ?? 0), 0);
    assert.ok(sum <= (plan.executionMs ?? 0) * 1.001, `${sum} of ${plan.executionMs}`);
  }
});

test("without running it, it only says what the planner expects", () => {
  assert.equal(
    headline(estimated(BIG_SCAN_PLAN)),
    "The planner expects 93% of the work in reading all of metrics_big.",
  );
});

test("a trigger that takes the most is named", () => {
  const plan = parse([
    {
      Plan: {
        "Node Type": "ModifyTable",
        Operation: "Insert",
        "Relation Name": "orders",
        "Actual Total Time": 2,
        "Actual Loops": 1,
      },
      Triggers: [{ "Trigger Name": "audit", Time: 90, Calls: 100 }],
      "Execution Time": 100,
    },
  ]);
  assert.equal(headline(plan), "90% of the time went to the trigger audit.");
  assert.equal(plainName(plan.root), "Writes the new rows");
});

test("steps have plain names, and unknown ones keep their own", () => {
  assert.deepEqual(parse(BIG_SCAN_PLAN).nodes.map(plainName), [
    "Sums up all the rows",
    "Collects rows from the workers",
    "Sums up all the rows",
    "Reads the whole table",
  ]);
  const odd = parse([{ Plan: { "Node Type": "Custom Scan", "Total Cost": 10 } }]);
  assert.equal(plainName(odd.root), null);
  assert.match(headline(odd), /in the step Custom Scan\.$/);
});

test("it says that an index may help, and only where that can be", () => {
  const warnings = (value: unknown) => parse(value).nodes.flatMap((n) => n.warnings);
  assert.match(warnings(BIG_SCAN_PLAN).join(), /An index on the filtered column may help\./);
  // Half of the rows are kept, or there is no filter: an index is no help.
  assert.doesNotMatch(warnings(CTE_PLAN).join(), /index/);
  assert.doesNotMatch(warnings(SUBQUERY_PLAN).join(), /index/);
  // Fewer rows than expected under a LIMIT is no bad estimate.
  assert.deepEqual(warnings(LIMIT_PLAN), []);
  assert.deepEqual(warnings(JOIN_PLAN), []);
});

test("a plan is compared with the one before", () => {
  const faster = comparePlans(parse(BIG_INDEX_PLAN), parse(BIG_SCAN_PLAN));
  assert.equal(faster?.verdict, "better");
  assert.match(faster?.lead ?? "", /^21\.5 ms before, 0\.05 ms now: \d+ times faster\.$/);
  assert.deepEqual(faster?.changes, [
    "metrics_big: reads only the index (Index Only Scan), was reads the whole table (Parallel Seq Scan)",
  ]);
  // The time also went down because the blocks were in memory: that is said.
  assert.match(faster?.note ?? "", /2,537 blocks before/);

  const slower = comparePlans(parse(BIG_SCAN_PLAN), parse(BIG_INDEX_PLAN));
  assert.equal(slower?.verdict, "worse");
  assert.equal(slower?.note, null);

  const same = comparePlans(parse(BIG_SCAN_PLAN), parse(BIG_SCAN_PLAN));
  assert.deepEqual([same?.verdict, same?.changes], ["same", ["The plan is the same."]]);

  const cost = comparePlans(estimated(BIG_INDEX_PLAN), estimated(BIG_SCAN_PLAN));
  assert.match(cost?.lead ?? "", /^Expected cost 14,549 before, \d+ now\.$/);
  // Measured times and expected costs can't be compared.
  assert.equal(comparePlans(parse(BIG_SCAN_PLAN), estimated(BIG_SCAN_PLAN)), null);
});
