/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ColumnInfo } from "../../../bindings.ts";
import { keysOf, linkedRow, nameColumnOf } from "./linkedRow.ts";

const column = (name: string, typeOid = 25) => ({ name, typeOid, typeName: "text" });

test("the name on top, then the first fields that have a value", () => {
  const columns = ["id", "nick", "name", "a", "b", "c", "d", "e", "f"].map((n) => column(n));
  const row = linkedRow(columns, ["42", null, "Sok", "1", "2", "3", "4", "5", "6"], ["id"]);
  assert.equal(row.title, "Sok");
  // `nick` is empty and gives its place to one that is not; the order is the table's.
  assert.deepEqual(
    row.fields.map((f) => f.column),
    ["a", "b", "c", "d", "e", "f"],
  );
  assert.equal(row.more, 1);
});

test("NULL is shown when there is room, JSON and bytes are not", () => {
  const columns = [column("id", 23), column("total"), column("data", 3802), column("file", 17)];
  const row = linkedRow(columns, ["1", null, "{}", "\\x00"], ["id"]);
  assert.deepEqual(row, {
    title: null,
    fields: [{ column: "total", typeName: "text", value: null }],
    more: 2,
  });
});

test("long values are cut", () => {
  const row = linkedRow([column("bio")], ["x".repeat(5000)], []);
  assert.equal(row.fields[0]?.value?.length, 121);
});

test("the column that names a row", () => {
  const info = (name: string, typeOid = 25) => column(name, typeOid) as unknown as ColumnInfo;
  assert.equal(nameColumnOf([info("id", 23), info("email"), info("name")], ["id"]), "name");
  assert.equal(nameColumnOf([info("id", 23), info("note", 1043)], ["id"]), "note");
  // The key itself is on screen already.
  assert.equal(nameColumnOf([info("name")], ["name"]), null);
  assert.equal(nameColumnOf([info("id", 23), info("total", 1700)], ["id"]), null);
});

test("each key of a page once, NULL left out", () => {
  assert.deepEqual(keysOf([["2"], ["1"], [null], ["2"]], 0), ["1", "2"]);
});
