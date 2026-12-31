import assert from "node:assert/strict";
import { test } from "node:test";

import type { ColumnSummary, Histogram } from "../../../bindings.ts";
import { amount, barsOf, distinctWords, emptyWords, percent, placeWords } from "./summary.ts";

const summary = (part: Partial<ColumnSummary>): ColumnSummary => ({
  rows: 1000,
  nullShare: 0,
  distinct: 10,
  smallest: null,
  largest: null,
  common: [],
  histogram: null,
  ...part,
});

test("a share is never rounded to nothing or to everything", () => {
  assert.deepEqual([0, 0.0004, 0.014, 0.25, 0.994, 1].map(percent), [
    "0%",
    "Less than 1%",
    "1%",
    "25%",
    "More than 99%",
    "100%",
  ]);
  assert.equal(emptyWords(summary({})), "None");
  assert.equal(emptyWords(summary({ nullShare: 1 })), "All of them");
  assert.equal(emptyWords(summary({ nullShare: 0.0101 })), "1%");
});

test("an estimate is told as one", () => {
  assert.equal(amount(1_000_000, false), "about 1,000,000");
  assert.equal(amount(1_000_000, true), "1,000,000");
  assert.equal(distinctWords(summary({ distinct: 50 }), false), "about 50");
  assert.equal(distinctWords(summary({ distinct: null }), false), "Not known");
});

test("a column in which nothing comes twice", () => {
  assert.equal(distinctWords(summary({ distinct: 1000 }), true), "Every value is different");
  assert.equal(
    distinctWords(summary({ distinct: 1000 }), false),
    "Nearly every value is different",
  );
  assert.equal(
    distinctWords(summary({ distinct: 750, nullShare: 0.25 }), true),
    "Every value is different",
  );
  assert.equal(distinctWords(summary({ distinct: 999 }), true), "999");
  // One row says nothing about that.
  assert.equal(distinctWords(summary({ rows: 1, distinct: 1 }), true), "1");
});

test("the bars are as high as their share of the highest", () => {
  const numbers: Histogram = { kind: "number", from: 0, to: 40, bars: [0.1, 0.4, null, 0.2] };
  const bars = barsOf(numbers, "UTC");
  assert.deepEqual(
    bars.map((b) => b.height),
    [0.25, 1, 0, 0.5],
  );
  assert.equal(bars[1]?.label, "10 to 20: 40%");
  assert.equal(barsOf({ ...numbers, from: 7, to: 7, bars: [0.9] }, "UTC")[0]?.label, "7: 90%");
});

test("the axis has words that fit its size", () => {
  const number = (from: number, to: number): Histogram => ({ kind: "number", from, to, bars: [] });
  assert.equal(placeWords(number(0, 1), 0.1234, "UTC"), "0.123");
  assert.equal(placeWords(number(0, 50_000), 1234.5, "UTC"), "1,235");
  assert.equal(placeWords(number(0, 5e12), 2.5e12, "UTC"), "2.5T");
  const day = 86_400;
  const date = (to: number): Histogram => ({ kind: "date", from: 0, to, bars: [] });
  assert.equal(placeWords(date(400 * day), 31 * day, "UTC"), "Feb 1, 1970");
  assert.equal(placeWords(date(day), 3600 * 9.5, "UTC"), "Jan 1, 09:30");
});
