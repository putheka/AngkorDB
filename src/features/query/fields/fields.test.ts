import assert from "node:assert/strict";
import { test } from "node:test";

import type { QueryField } from "../../../bindings.ts";
import {
  choicesOf,
  fieldAt,
  inWords,
  isMissing,
  mayHaveFields,
  problemOf,
  toSend,
  valueOf,
} from "./fields.ts";
import { forget, readMemory, remember } from "./memory.ts";

const field = (
  name: string,
  typeOid?: number,
  typeName = "",
  choices: string[] = [],
): QueryField => ({
  name,
  uses: [0],
  fieldType: typeOid === undefined ? null : { typeOid, typeName, choices },
});
const id = field("id", 23, "integer");
const note = field("note", 25, "text");

test("a text without a field never asks the server", () => {
  for (const sql of ["SELECT 1", "SELECT a::date", "SELECT x := 1", "SELECT '12:30'", "a : b"]) {
    assert.equal(mayHaveFields(sql), false, sql);
  }
  for (const sql of ["SELECT :a", "WHERE a=:_b", "SELECT :ឈ្មោះ"]) {
    assert.equal(mayHaveFields(sql), true, sql);
  }
});

test("an empty box is a value in a text only, and NULL always is one", () => {
  assert.equal(isMissing(id, {}), true);
  assert.equal(isMissing(id, { id: " " }), true);
  assert.equal(isMissing(id, { id: null }), false);
  assert.equal(isMissing(id, { id: "0" }), false);
  assert.equal(isMissing(note, {}), true);
  assert.equal(isMissing(note, { note: "" }), false);
  assert.equal(isMissing(field("unknown"), { unknown: "" }), false);
  // A name from Object.prototype is a name like any other.
  assert.equal(valueOf({}, "constructor"), undefined);
  assert.equal(isMissing(field("toString", 25), {}), true);
});

test("a value of the wrong kind is told before it is sent", () => {
  assert.equal(problemOf(id, { id: "12" }), null);
  assert.match(problemOf(id, { id: "abc" }) ?? "", /whole number/);
  assert.equal(problemOf(id, { id: "1.5" }), "It has no decimals. Use a whole number, like 12.");
  assert.match(problemOf(field("d", 1082, "date"), { d: "2026-02-30" }) ?? "", /28 days/);
  assert.equal(problemOf(id, { id: "" }), null);
  assert.equal(problemOf(note, { note: "abc" }), null);
});

test("yes or no and enums are chosen", () => {
  assert.deepEqual(choicesOf(field("ok", 16, "boolean")), ["true", "false"]);
  assert.deepEqual(choicesOf(field("mood", 16500, "mood", ["sad", "ok"])), ["sad", "ok"]);
  assert.deepEqual(choicesOf(id), []);
});

test("what is sent, and what a question says about it", () => {
  const values = { id: "5", other: "x", note: null };
  assert.deepEqual(toSend([id, note], values), [
    { name: "id", value: "5" },
    { name: "note", value: null },
  ]);
  assert.equal(inWords(toSend([id, note], values)), ":id = 5, :note = NULL");
  assert.equal(inWords([{ name: "a", value: "" }]), ":a = empty text");
  assert.equal(inWords([{ name: "a", value: "x\ny".padEnd(60, "z") }]).length, ":a = ".length + 41);
});

test("the field an error points at", () => {
  assert.equal(fieldAt("WHERE id = :user_id AND", 11), "user_id");
  assert.equal(fieldAt("WHERE id = :user_id AND", 6), null);
  assert.equal(fieldAt("a::date", 1), null);
});

test("the last values are kept per saved query", () => {
  let memory = remember({}, 7, { id: "5", note: null });
  memory = remember(memory, 7, { id: "6" });
  assert.deepEqual(memory, { 7: { id: "6", note: null } });
  // A deleted query leaves nothing for the one that gets its number.
  assert.deepEqual(forget(remember(memory, 8, { id: "1" }), 7), { 8: { id: "1" } });
  assert.deepEqual(remember(forget(memory, 7), 7, { day: "x" }), { 7: { day: "x" } });
  // A document is not worth keeping.
  assert.deepEqual(remember({}, 1, { doc: "x".repeat(5000) }), {});
  for (let i = 100; i < 400; i++) memory = remember(memory, i, { a: "1" });
  assert.equal(Object.keys(memory).length, 200);
  assert.ok(Object.hasOwn(memory, "399"));
});

test("anything odd in storage is left out", () => {
  assert.deepEqual(readMemory(null), {});
  assert.deepEqual(readMemory({ bySaved: [1] }), {});
  assert.deepEqual(
    readMemory({ bySaved: { 3: { a: "x", b: 4, c: null }, x: { a: "1" }, 4: {} } }),
    {
      3: { a: "x", c: null },
    },
  );
});
