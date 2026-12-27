/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { arrayItems, arrayPreview, jsonSummary, relativeTime, splitDateTime } from "./pretty.ts";

test("JSON is summed up by its keys or its length", () => {
  assert.equal(jsonSummary('{"n": 1, "tags": []}'), "{ n, tags }");
  assert.equal(jsonSummary('{"a":1,"b":1,"c":1,"d":1,"e":1}'), "{ a, b, c, d, … }");
  assert.equal(jsonSummary("[1,2,3]"), "[3 items]");
  assert.equal(jsonSummary("{}"), "{}");
  assert.equal(jsonSummary('"text"'), null);
  assert.equal(jsonSummary("{broken"), null);
});

test("array items are read with their quotes and escapes", () => {
  assert.deepEqual(arrayItems("{a,b}"), ["a", "b"]);
  assert.deepEqual(arrayItems('{"b c","say \\"hi\\"",NULL}'), ["b c", 'say "hi"', "NULL"]);
  assert.deepEqual(arrayItems("{}"), []);
  assert.equal(arrayItems("{{1},{2}}"), null);
  assert.equal(arrayItems("[1:2]={1,2}"), null);
});

test("a date and its time are told apart; odd values are left alone", () => {
  assert.deepEqual(splitDateTime("2026-01-05 07:00:00+07"), {
    date: "2026-01-05",
    time: "07:00:00+07",
  });
  assert.equal(splitDateTime("2026-01-05"), null);
  assert.equal(splitDateTime("infinity"), null);
  assert.equal(splitDateTime("0044-03-15 12:00:00 BC")?.date, "0044-03-15");
  assert.equal(splitDateTime("0044-03-15 12:00:00 BC")?.time, "12:00:00 BC");
});

test("how long ago, in words", () => {
  const now = Date.parse("2026-01-08T07:00:00+07:00");
  assert.equal(relativeTime("2026-01-05 07:00:00+07", now), "3 days ago");
  assert.equal(relativeTime("2026-01-05T07:00:00.000Z", now), "3 days ago");
  assert.equal(relativeTime("2026-01-08 09:00:00+07", now), "in 2 hours");
  assert.equal(relativeTime("2026-01-08 07:00:10+07", now), "just now");
  assert.equal(relativeTime("infinity", now), null);
});

test("a huge value costs no more to draw than a small one", () => {
  const many = arrayPreview(`{${Array.from({ length: 5000 }, (_, i) => i).join(",")}}`);
  assert.equal(many?.items.length, 50);
  assert.equal(many?.total, 5000);
  assert.equal(arrayPreview(`{${"x".repeat(500)}}`)?.items[0]?.length, 101);
  assert.equal(arrayPreview(`{${"a,".repeat(60_000)}a}`), null);
  assert.equal(jsonSummary(`[${"1,".repeat(60_000)}1]`), null);
});
