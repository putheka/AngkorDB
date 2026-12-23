/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Marks } from "./diagramEdits.ts";
import {
  baseIdsOf,
  blankColumnForm,
  changesForEdit,
  newColumnOf,
  startPositions,
  uniqueName,
} from "./editSupport.ts";
import type { Card, Point } from "../layout.ts";

const card = (name: string, kind: Card["kind"] = "table"): Card => ({
  id: `public.${name}`,
  schema: "public",
  name,
  kind,
  columns: [],
  hidden: 0,
  width: 260,
  height: 100,
});

const noMarks: Marks = { tables: {}, columns: {}, foreignKeys: {} };
const at = (x: number, y: number): Point => ({ x, y });

test("a name is made unique with a number", () => {
  assert.equal(uniqueName("new_table", ["users"]), "new_table");
  assert.equal(uniqueName("new_table", ["new_table"]), "new_table_2");
  assert.equal(uniqueName("new_table", ["new_table", "new_table_2"]), "new_table_3");
});

test("cards start where they are, then where they were kept, placed or laid out", () => {
  const cards = [card("a"), card("b"), card("c"), card("d")];
  const result = startPositions(cards, {
    marks: noMarks,
    existing: new Map([["public.a", at(1, 1)]]),
    kept: { "public.a": at(9, 9), "public.b": at(2, 2) },
    placed: { c: at(3, 3), b: at(8, 8) },
    automatic: new Map([["public.d", at(4, 4)]]),
  });
  assert.deepEqual(result.get("public.a"), at(1, 1));
  assert.deepEqual(result.get("public.b"), at(2, 2));
  assert.deepEqual(result.get("public.c"), at(3, 3));
  assert.deepEqual(result.get("public.d"), at(4, 4));
});

test("a renamed table keeps the place of its old name", () => {
  const marks: Marks = {
    ...noMarks,
    tables: { people: { state: "changed", renamedFrom: "users" } },
  };
  const result = startPositions([card("people")], {
    marks,
    existing: new Map(),
    kept: { "public.users": at(5, 6) },
    placed: {},
    automatic: new Map([["public.users", at(0, 0)]]),
  });
  assert.deepEqual(result.get("public.people"), at(5, 6));

  const onCanvas = startPositions([card("people")], {
    marks,
    existing: new Map([["public.users", at(7, 7)]]),
    kept: { "public.users": at(5, 6) },
    placed: {},
    automatic: new Map(),
  });
  assert.deepEqual(onCanvas.get("public.people"), at(7, 7));
});

test("a card with no place goes in a row below the others", () => {
  const result = startPositions([card("a"), card("x"), card("y")], {
    marks: noMarks,
    existing: new Map([["public.a", at(0, 200)]]),
    kept: {},
    placed: {},
    automatic: new Map(),
  });
  assert.deepEqual(result.get("public.x"), at(0, 348));
  assert.deepEqual(result.get("public.y"), at(308, 348));
});

test("moved cards are kept under their database id, and new tables are left out", () => {
  const marks: Marks = {
    ...noMarks,
    tables: {
      people: { state: "changed", renamedFrom: "users" },
      tags: { state: "new", renamedFrom: null },
      orders: { state: "unchanged", renamedFrom: null },
    },
  };
  const now = new Map([
    ["public.people", at(1, 1)],
    ["public.tags", at(2, 2)],
    ["public.orders", at(3, 3)],
    ["billing.invoices", at(4, 4)],
  ]);
  const stub = { ...card("invoices", null), schema: "billing", id: "billing.invoices" };
  const out = baseIdsOf(now, [card("people"), card("tags"), card("orders"), stub], marks);
  assert.deepEqual([...out.entries()].sort(), [
    ["public.orders", at(3, 3)],
    ["public.users", at(1, 1)],
  ]);
});

test("the form for a new column", () => {
  const form = { ...blankColumnForm("  email "), typeName: " varchar(9) ", defaultValue: " 'x' " };
  assert.deepEqual(newColumnOf(form), {
    name: "email",
    typeName: "varchar(9)",
    nullable: true,
    defaultValue: "'x'",
    primaryKey: false,
  });
  assert.equal(newColumnOf(blankColumnForm("a")).defaultValue, null);
});

test("an edit becomes only the changes it makes", () => {
  const current = { name: "email", typeName: "text", nullable: true };
  const same = { ...blankColumnForm("email"), typeName: "TEXT" };
  assert.deepEqual(changesForEdit("public", "users", current, same), []);

  const all = {
    ...blankColumnForm("mail"),
    typeName: "varchar(200)",
    nullable: false,
    defaultValue: "''",
    using: "email::varchar",
  };
  assert.deepEqual(changesForEdit("public", "users", current, all), [
    {
      kind: "alterColumn",
      schema: "public",
      table: "users",
      column: "email",
      typeName: "varchar(200)",
      using: "email::varchar",
      nullable: false,
      defaultValue: "''",
    },
    { kind: "renameColumn", schema: "public", table: "users", column: "email", to: "mail" },
  ]);

  const onlyRename = { ...blankColumnForm("mail"), typeName: "text" };
  assert.deepEqual(changesForEdit("public", "users", current, onlyRename), [
    { kind: "renameColumn", schema: "public", table: "users", column: "email", to: "mail" },
  ]);
});
