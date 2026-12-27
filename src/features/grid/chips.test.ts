import assert from "node:assert/strict";
import test from "node:test";

import { chipTone, isStatusColumn } from "./chips.ts";

const column = (name: string, typeOid = 25, typeName = "text") => ({ name, typeOid, typeName });
const rows = (...values: (string | null)[]) => values.map((value) => [value]);

test("known words have a tone, however they are written", () => {
  assert.equal(chipTone("paid"), "success");
  assert.equal(chipTone("In Progress"), "info");
  assert.equal(chipTone("in-progress"), "info");
  assert.equal(chipTone("PENDING"), "warning");
  assert.equal(chipTone("canceled"), "danger");
  assert.equal(chipTone("purple"), "neutral");
});

test("a status column is an enum, or text named like one, with a few short labels", () => {
  assert.ok(isStatusColumn(column("status"), 0, rows("paid", null, "pending")));
  assert.ok(isStatusColumn(column("payment_state", 1043), 0, rows("open")));
  assert.ok(isStatusColumn(column("mood", 16500, "mood"), 0, rows("happy", "sad")));
});

test("other columns stay plain text", () => {
  assert.ok(!isStatusColumn(column("name"), 0, rows("paid")));
  assert.ok(!isStatusColumn(column("status", 23, "integer"), 0, rows("1")));
  assert.ok(!isStatusColumn(column("status"), 0, rows("a whole sentence about what went wrong")));
  assert.ok(!isStatusColumn(column("status"), 0, rows(null)));
  assert.ok(!isStatusColumn(column("point", 17000, "geometry"), 0, rows("POINT(1 2)")));
  const many = Array.from({ length: 13 }, (_, i) => `s${i}`);
  assert.ok(!isStatusColumn(column("status"), 0, rows(...many)));
});
