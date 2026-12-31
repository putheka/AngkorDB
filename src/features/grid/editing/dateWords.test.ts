/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  dayOf,
  describeMoment,
  readWords,
  settle,
  stepDay,
  weeksOf,
  withDay,
  zoneOf,
} from "./dateWords.ts";

// A Thursday, on whatever clock the tests run.
const now = new Date(2026, 11, 31, 9, 5, 7);
const date = (text: string) => readWords("date", text, now);
const stamp = (text: string) => readWords("timestamp", text, now);

test("words stand for days", () => {
  assert.equal(date("today"), "2026-12-31");
  assert.equal(date(" Tomorrow "), "2027-01-01");
  assert.equal(date("yesterday"), "2026-12-30");
  assert.equal(date("now"), "2026-12-31");
  // The next one, never today.
  assert.equal(date("fri"), "2027-01-01");
  assert.equal(date("thursday"), "2027-01-07");
});

test("steps from now", () => {
  assert.equal(date("+3d"), "2027-01-03");
  assert.equal(date("+3"), "2027-01-03");
  assert.equal(date("- 2 weeks"), "2026-12-17");
  assert.equal(date("+1y"), "2027-12-31");
  // No February 31.
  assert.equal(date("+2mo"), "2027-02-28");
  assert.equal(date("+2m"), "2027-02-28");
  assert.equal(stamp("+30m"), "2026-12-31 09:35:07");
  assert.equal(stamp("+3d"), "2027-01-03 09:05:07");
  assert.equal(readWords("time", "-2h", now), "07:05:07");
});

test("a day with a time", () => {
  assert.equal(stamp("tomorrow"), "2027-01-01 00:00:00");
  assert.equal(stamp("tomorrow 14:30"), "2027-01-01 14:30:00");
  assert.equal(stamp("friday at 8:15"), "2027-01-01 08:15:00");
});

test("anything else is left to the database", () => {
  for (const text of ["", "2026-12-30", "infinity", "+07", "+3x", "tomorrow 25:00", "next year"]) {
    assert.equal(stamp(text), null, text);
  }
  assert.equal(date("+2h"), null);
  assert.equal(date("tomorrow 14:30"), null);
  assert.equal(readWords("time", "tomorrow", now), null);
  assert.equal(readWords("time", "+3d", now), null);
});

test("the zone of a moment", () => {
  assert.equal(zoneOf("2026-12-30 14:30:00.123+07"), "+07");
  assert.equal(zoneOf("2026-12-30T14:30Z"), "Z");
  assert.equal(zoneOf("2026-12-30 14:30 Asia/Tokyo"), "Asia/Tokyo");
  assert.equal(zoneOf("2026-12-30 14:30"), null);
  assert.equal(zoneOf("2026-12-30 02:30 pm"), null);
  assert.equal(zoneOf("2026-12-30"), null);
});

test("a moment without a zone keeps the one it had", () => {
  const before = "2026-01-01 10:00:00+05:30";
  const settled = (text: string) => settle("timestamptz", text, before, now);
  assert.equal(settled("2026-12-30 14:30"), "2026-12-30 14:30+05:30");
  assert.equal(settled("2026-12-30"), "2026-12-30 00:00:00+05:30");
  assert.equal(settled("2026-12-30 14:30Z"), "2026-12-30 14:30Z");
  assert.equal(settled("infinity"), "infinity");
  assert.equal(settled("2026-12-30 02:30 pm"), "2026-12-30 02:30 pm");
  // Without a value before, this Mac's.
  assert.match(settle("timestamptz", "2026-12-30 14:30", "", now), /14:30[+-]\d{2}(:\d{2})?$/);
  // Other kinds have none.
  assert.equal(settle("timestamp", "2026-12-30 14:30", "", now), "2026-12-30 14:30");
  assert.equal(settle("date", "tomorrow", "", now), "2027-01-01");
});

test("another day keeps the time and the zone", () => {
  const day = { year: 2027, month: 2, day: 3 };
  assert.equal(withDay("date", "2026-12-30", day), "2027-02-03");
  assert.equal(withDay("timestamptz", "2026-12-30 14:30:01.5+07", day), "2027-02-03 14:30:01.5+07");
  assert.equal(withDay("timestamp", "", day), "2027-02-03 00:00:00");
  assert.match(withDay("timestamptz", "infinity", day), /^2027-02-03 00:00:00[+-]\d{2}/);
});

test("which day a value is", () => {
  assert.deepEqual(dayOf("2026-12-30 14:30+07"), { year: 2026, month: 12, day: 30 });
  for (const text of ["2026-02-30", "infinity", "0044-03-15 BC", "12/30/2026", ""]) {
    assert.equal(dayOf(text), null, text);
  }
});

test("a value in words, with the zone that is edited", () => {
  const bangkok = () => 420;
  const said = (value: string) => describeMoment("timestamptz", value, bangkok);
  assert.equal(
    said("2027-01-01 10:00:00+00"),
    "Fri, Jan 1, 2027, 10:00 in UTC. On this Mac that is 17:00.",
  );
  assert.equal(
    said("2027-01-01 20:00:00+00"),
    "Fri, Jan 1, 2027, 20:00 in UTC. On this Mac that is Sat, Jan 2, 2027, 03:00.",
  );
  assert.equal(
    said("2027-01-01T10:00:00+07:00"),
    "Fri, Jan 1, 2027, 10:00 in UTC+07:00, this Mac's time zone.",
  );
  assert.equal(said("2027-01-01 10:00 Asia/Tokyo"), "Fri, Jan 1, 2027, 10:00 in Asia/Tokyo.");
  assert.equal(describeMoment("date", "2027-01-01"), "Fri, Jan 1, 2027.");
  assert.equal(
    describeMoment("timestamp", "2027-01-01 10:00:05"),
    "Fri, Jan 1, 2027, 10:00:05. No time zone.",
  );
  assert.equal(said("infinity"), null);
});

test("the calendar's weeks and steps", () => {
  // January 2027 starts on a Friday.
  const monday = weeksOf(2027, 1, 1);
  assert.deepEqual(monday[0], [null, null, null, null, 1, 2, 3]);
  assert.equal(monday.length, 6);
  assert.deepEqual(weeksOf(2027, 1, 0)[0], [null, null, null, null, null, 1, 2]);
  const last = { year: 2027, month: 1, day: 31 };
  assert.deepEqual(stepDay(last, { days: 1 }), { year: 2027, month: 2, day: 1 });
  assert.deepEqual(stepDay(last, { months: 1 }), { year: 2027, month: 2, day: 28 });
  assert.deepEqual(stepDay(last, { months: -12 }), { year: 2026, month: 1, day: 31 });
});
