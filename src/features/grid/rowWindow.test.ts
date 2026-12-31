import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowPage } from "../../bindings.ts";
import {
  askFor,
  CHUNK,
  endOf,
  extended,
  MOST_ROWS,
  nextRead,
  opened,
  rowsToShow,
  type Read,
  type RowWindow,
  type Stretch,
} from "./rowWindow.ts";

const TOTAL = 20_300;

/** What the server would answer: a table with the numbers from 1 on. */
function read(start: number, limit: number, total = TOTAL): RowPage {
  const length = Math.max(0, Math.min(limit, total - start));
  return {
    columns: [{ name: "id", typeOid: 20, typeName: "bigint" }],
    rows: Array.from({ length }, (_, i) => [String(start + i + 1)]),
    identity: { kind: "primaryKey", columns: ["id"] },
    ctids: [],
    hasMore: start + length < total,
    orderKey: [0],
  };
}

const NEW = { reads: 0, total: null, ms: 1 };
const top = () => opened(read(0, CHUNK), 0, null, NEW);

/** Read until nothing is missing around `wanted`, and check that the rows are the right ones. */
function settle(from: RowWindow, wanted: Stretch): { w: RowWindow; reads: Read[] } {
  let w = from;
  const reads: Read[] = [];
  for (let next = nextRead(w, wanted); next; next = nextRead(w, wanted)) {
    reads.push(next);
    assert.ok(reads.length < 20, "it never settles");
    const page = read(next.start, next.limit);
    w =
      next.kind === "jump"
        ? opened(page, next.start, null, { ...NEW, total: w.total })
        : extended(w, page, next, wanted);
    w.rows.forEach((row, i) => assert.equal(row[0], String(w.start + i + 1)));
    assert.ok(w.rows.length <= MOST_ROWS + CHUNK);
  }
  return { w, reads };
}

test("the next rows are read before the end of those that are held", () => {
  assert.equal(nextRead(opened(read(0, 1000), 0, null, NEW), { from: 0, to: 30 }), null);
  assert.deepEqual(nextRead(top(), { from: 100, to: 130 }), {
    kind: "down",
    start: 500,
    limit: 500,
  });
});

test("scrolling through everything and back holds a few thousand rows at most", () => {
  let w = top();
  let most = 0;
  for (let from = 0; from < TOTAL; from += 300) {
    const wanted = { from, to: Math.min(TOTAL, from + 30) };
    w = settle(w, wanted).w;
    most = Math.max(most, w.rows.length);
    assert.ok(w.start <= from && endOf(w) >= wanted.to);
  }
  assert.ok(most <= MOST_ROWS);
  assert.equal(w.total, TOTAL);
  assert.equal(endOf(w), TOTAL);
  for (let from = TOTAL - 30; from >= 0; from -= 300) {
    w = settle(w, { from, to: from + 30 }).w;
    assert.ok(w.start <= from && endOf(w) >= from + 30);
    assert.ok(w.rows.length <= MOST_ROWS);
  }
  // It still knows how many there are, though the last ones were let go.
  assert.equal(w.total, TOTAL);
  assert.equal(w.hasMore, true);
});

test("a place far away is read at once, without what lies between", () => {
  const { w, reads } = settle(top(), { from: 12_345, to: 12_375 });
  assert.equal(reads.length, 1);
  assert.equal(w.start, 11_500);
  assert.ok(endOf(w) >= 12_875);
});

test("many selected rows are all read, up to what is held", () => {
  const { w } = settle(top(), { from: 0, to: 3000 });
  assert.ok(w.start === 0 && endOf(w) >= 3000);
  assert.ok(settle(top(), { from: 0, to: 9000 }).w.rows.length <= MOST_ROWS);
});

test("the server is asked from the nearest row that is known", () => {
  const w = { ...opened(read(10_000, 1000), 10_000, null, NEW), total: TOTAL };
  const from = (start: number, limit = CHUNK) => askFor(w, start, limit);
  assert.deepEqual(from(0), { offset: 0, anchor: null });
  assert.deepEqual(from(11_000), { offset: 0, anchor: { side: "after", values: ["11000"] } });
  assert.deepEqual(from(9500), { offset: 0, anchor: { side: "before", values: ["10001"] } });
  assert.deepEqual(from(10_000), { offset: 0, anchor: { side: "from", values: ["10001"] } });
  assert.deepEqual(from(12_000), { offset: 1000, anchor: { side: "after", values: ["11000"] } });
  assert.deepEqual(from(19_500, 800), { offset: 0, anchor: { side: "before", values: [] } });
  // Without a key only the number of the row is left.
  assert.deepEqual(askFor({ ...w, orderKey: null }, 11_000, CHUNK), {
    offset: 11_000,
    anchor: null,
  });
});

test("a read past the end doesn't say how many rows there are", () => {
  assert.equal(opened(read(50_000, 500), 50_000, null, NEW).total, null);
  assert.equal(opened(read(0, 500, 0), 0, null, NEW).total, 0);
  assert.equal(opened(read(20_000, 500), 20_000, null, NEW).total, TOTAL);
  // There are more than was thought.
  assert.equal(opened(read(0, 500), 0, null, { ...NEW, total: 400 }).total, null);
});

test("the grid is as long as the table, as far as that is known", () => {
  assert.equal(rowsToShow(top(), { count: 1_000_000, exact: false }), 1_000_000);
  assert.equal(rowsToShow(top(), { count: 100, exact: false }), 1000);
  assert.equal(rowsToShow(top(), null), 1000);
  assert.equal(rowsToShow(top(), { count: 700, exact: true }), 700);
  assert.equal(rowsToShow({ ...top(), total: 600 }, { count: 1_000_000, exact: false }), 600);
});
