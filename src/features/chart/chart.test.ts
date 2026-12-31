/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ResultColumn } from "@/bindings";
import {
  buildChart,
  caption,
  suggest,
  timeOf,
  withType,
  type ChartSpec,
  type Row,
} from "./chartModel.ts";
import { drawChart, hitAt, niceTicks, numberTexts, timeText, timeTicks } from "./drawing.ts";

const TYPES = {
  int: [23, "integer"],
  money: [1700, "numeric(12,2)"],
  text: [25, "text"],
  day: [1082, "date"],
  time: [1184, "timestamp with time zone"],
  json: [3802, "jsonb"],
  list: [1009, "text[]"],
} as const;
const cols = (spec: Record<string, keyof typeof TYPES>): ResultColumn[] =>
  Object.entries(spec).map(([name, type]) => ({
    name,
    typeOid: TYPES[type][0],
    typeName: TYPES[type][1],
  }));

const suggested = (columns: ResultColumn[], rows: Row[]): ChartSpec => {
  const spec = suggest(columns, rows);
  assert.ok(!("reason" in spec), JSON.stringify(spec));
  return spec;
};

test("a line over time, bars for groups, dots for two numbers", () => {
  const days: Row[] = [
    ["2026-01-01", "3"],
    ["2026-01-02", "5"],
  ];
  assert.deepEqual(suggested(cols({ day: "day", total: "int" }), days), {
    type: "line",
    x: 0,
    y: 1,
    color: null,
  });
  // Several rows for a day: the column that tells them apart gives the colors.
  const twice: Row[] = [
    ["2026-01-01", "paid", "3"],
    ["2026-01-01", "open", "4"],
    ["2026-01-02", "paid", "5"],
  ];
  assert.deepEqual(suggested(cols({ day: "day", status: "text", total: "int" }), twice), {
    type: "line",
    x: 0,
    y: 2,
    color: 1,
  });
  const groups: Row[] = [
    ["paid", "7"],
    ["open", "2"],
  ];
  assert.equal(suggested(cols({ status: "text", count: "int" }), groups).type, "bar");
  // An id is no measure, and a year is a place.
  const orders: Row[] = [
    ["1", "10", "2"],
    ["2", "20", "4"],
  ];
  assert.deepEqual(suggested(cols({ id: "int", total: "money", weight: "money" }), orders), {
    type: "dots",
    x: 1,
    y: 2,
    color: null,
  });
  assert.deepEqual(suggested(cols({ total: "money", year: "int" }), orders), {
    type: "bar",
    x: 1,
    y: 0,
    color: null,
  });
});

test("single rows with two numbers are dots, colored by their name", () => {
  const columns = cols({ id: "int", weight: "money", price: "money", region: "text" });
  const rows = Array.from({ length: 9 }, (_, i): Row => [
    `${i}`,
    `${i * 2}`,
    `${9 - i}`,
    `r${i % 2}`,
  ]);
  const spec = suggested(columns, rows);
  assert.deepEqual(spec, { type: "dots", x: 1, y: 2, color: 3 });
  // From bars to dots: a measure goes on the axis, not the id.
  assert.equal(withType({ type: "bar", x: 3, y: 2, color: null }, "dots", columns)?.x, 1);
});

test("it says why there is no chart", () => {
  const none = suggest(cols({ name: "text", data: "json" }), [["a", "{}"]]);
  assert.deepEqual(none, { reason: "A chart needs a column with numbers." });
  const alone = suggest(cols({ count: "int" }), [["5"]]);
  assert.ok("reason" in alone && /second column/.test(alone.reason));
});

test("another type keeps the columns that can go there", () => {
  const columns = cols({ status: "text", day: "day", total: "int", tags: "list" });
  const bar: ChartSpec = { type: "bar", x: 0, y: 2, color: null };
  assert.deepEqual(withType(bar, "line", columns), { ...bar, type: "line", x: 1 });
  assert.equal(withType(bar, "dots", cols({ status: "text", tags: "list" })), null);
});

test("bars start at zero, whatever the numbers", () => {
  const columns = cols({ name: "text", n: "int" });
  const spec: ChartSpec = { type: "bar", x: 0, y: 1, color: null };
  for (const values of [
    ["1000", "1010"],
    ["-5", "-9"],
    ["-5", "9"],
  ]) {
    const rows = values.map((v, i): Row => [`g${i}`, v]);
    const drawing = drawChart(buildChart(spec, columns, rows), 600, 400);
    assert.ok(drawing.zero !== null);
    assert.ok(drawing.numberTicks.some((t) => t.text === "0" && t.at === drawing.zero));
    // Every bar begins at the zero line.
    for (const bar of drawing.marks[0]?.d.split("Z").filter(Boolean) ?? []) {
      const y = Number(/^M[\d.-]+ ([\d.-]+)/.exec(bar)?.[1]);
      assert.ok(Math.abs(y - drawing.zero) < 0.1, `${y} is not ${drawing.zero}`);
    }
  }
});

test("rows of one group are added up, and that is said", () => {
  const columns = cols({ status: "text", total: "money" });
  const rows: Row[] = [
    ["paid", "1.10"],
    ["open", "5"],
    ["paid", "2.20"],
    [null, "4"],
    ["open", null],
  ];
  const data = buildChart({ type: "bar", x: 0, y: 1, color: null }, columns, rows);
  assert.deepEqual(data.groups, ["paid", "open", "NULL"]);
  assert.deepEqual(
    data.series[0]?.points.map((p) => Math.round((p.y ?? 0) * 100) / 100),
    [3.3, 5, 4],
  );
  assert.deepEqual(data.notes, ["Rows with the same status are added up."]);
  assert.equal(caption(data), "total by status");
});

test("what doesn't fit is folded or left out, and counted", () => {
  const columns = cols({ day: "day", name: "text", n: "int" });
  const rows = Array.from({ length: 24 }, (_, i): Row => [
    `2026-01-0${1 + (i % 2)}`,
    `n${i >> 1}`,
    `${100 - i}`,
  ]);
  const bars = buildChart({ type: "bar", x: 0, y: 2, color: 1 }, columns, rows);
  assert.equal(bars.series.length, 8);
  assert.equal(bars.series[7]?.name, "Other (5)");
  assert.equal(bars.series[7]?.color, null);
  // The whole is still the whole.
  const sum = bars.series.flatMap((s) => s.points).reduce((all, p) => all + (p.y ?? 0), 0);
  assert.equal(
    sum,
    rows.reduce((all, r) => all + Number(r[2]), 0),
  );

  const lines = buildChart({ type: "line", x: 0, y: 2, color: 1 }, columns, rows);
  assert.equal(lines.series.length, 7);
  assert.match(lines.notes.join(), /5 more name left out/);

  const many = Array.from({ length: 60 }, (_, i): Row => [null, `n${i}`, "1"]);
  const cut = buildChart({ type: "bar", x: 1, y: 2, color: null }, columns, many);
  assert.equal(cut.groups.length, 50);
  assert.match(cut.notes.join(), /Only the first 50 name are drawn, 10 rows left out/);
});

test("a missing number is a gap in a line, not a zero", () => {
  const columns = cols({ day: "day", n: "int" });
  const rows: Row[] = [
    ["2026-01-03", "3"],
    ["2026-01-01", "1"],
    ["2026-01-02", null],
    ["infinity", "9"],
  ];
  const data = buildChart({ type: "line", x: 0, y: 1, color: null }, columns, rows);
  assert.deepEqual(
    data.series[0]?.points.map((p) => p.y),
    [1, null, 3],
  );
  assert.deepEqual(data.notes, ["1 row without a value left out."]);
  const drawing = drawChart(data, 600, 300);
  // Both points stand alone, so they are drawn as dots.
  assert.equal(drawing.marks.find((m) => m.kind === "dots")?.d.match(/M/g)?.length, 2);
  assert.equal(drawing.marks.find((m) => m.kind === "line")?.d.includes("L"), false);
});

test("10,000 points are a few elements and quick; more says it is a part", () => {
  const columns = cols({ at: "time", v: "money" });
  const rows = Array.from({ length: 12_000 }, (_, i): Row => {
    const at = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
    return [`${at.slice(0, 10)} ${at.slice(11, 19)}+00`, String(Math.sin(i / 50) * 10)];
  });
  const from = performance.now();
  const data = buildChart(suggested(columns, rows), columns, rows);
  const drawing = drawChart(data, 1000, 400);
  const took = performance.now() - from;
  assert.equal(drawing.marks.length, 1);
  assert.equal(drawing.hits.length, 10_000);
  assert.match(data.notes.join(), /Only the first 10,000 rows are drawn\. There are more\./);
  assert.ok(took < 1000, `${took} ms`);
  const hit = hitAt(drawing, "line", drawing.plot.right, drawing.plot.top + 10);
  assert.equal(hit, 9_999);
  assert.equal(hitAt(drawing, "line", 2, 2), null);
});

test("ticks are round, and written in one style", () => {
  assert.deepEqual(niceTicks(0, 97, 5), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(0.1, 0.32, 3), [0.1, 0.2, 0.3, 0.4]);
  assert.ok(niceTicks(5, 5, 4).length > 1);
  assert.deepEqual(numberTexts([0, 1000, 2000]), ["0", "1,000", "2,000"]);
  assert.deepEqual(numberTexts([0, 10_000, 20_000]), ["0", "10K", "20K"]);
  // Shortened, these would all be 1.23M.
  assert.equal(new Set(numberTexts([1_230_000, 1_230_500, 1_231_000])).size, 3);
});

test("times are at full hours, days and months, as the table shows them", () => {
  const at = (text: string) => timeOf(text) ?? assert.fail(text);
  assert.equal(timeText(at("2026-03-01 07:30:00+07")), "2026-03-01 07:30:00");
  assert.equal(timeOf("infinity"), null);
  assert.equal(timeOf("0044-03-15 BC"), null);
  const texts = (from: string, to: string, n: number) =>
    timeTicks(at(from), at(to), n).map((t) => t.text);
  assert.deepEqual(texts("2025-11-10", "2026-02-20", 4), ["Dec 2025", "Jan 2026", "Feb"]);
  assert.deepEqual(texts("2026-01-01 22:00:00", "2026-01-02 02:00:00", 4), [
    "Jan 1, 22:00",
    "23:00",
    "Jan 2, 00:00",
    "01:00",
    "02:00",
  ]);
  assert.deepEqual(texts("1990-05-01", "2026-05-01", 4), ["2000", "2010", "2020"]);
});
