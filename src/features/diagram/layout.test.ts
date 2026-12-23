/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SchemaDiagram } from "@/bindings";

import {
  MAX_ROWS,
  buildDiagram,
  findCards,
  inHandle,
  layoutCards,
  outHandle,
  related,
} from "./layout.ts";

const col = (name: string, primaryKey = false) => ({
  name,
  typeName: "bigint",
  nullable: !primaryKey,
  primaryKey,
  unique: primaryKey,
});

const SHOP: SchemaDiagram = {
  schema: "public",
  truncated: false,
  tables: [
    { name: "users", kind: "table", columns: [col("id", true), col("email")] },
    { name: "orders", kind: "table", columns: [col("id", true), col("user_id")] },
    { name: "notes", kind: "table", columns: [col("body")] },
  ],
  foreignKeys: [
    {
      name: "orders_user_id_fkey",
      schema: "public",
      table: "orders",
      columns: ["user_id"],
      targetSchema: "public",
      targetTable: "users",
      targetColumns: ["id"],
    },
    {
      name: "invoices_order_id_fkey",
      schema: "billing",
      table: "invoices",
      columns: ["order_id"],
      targetSchema: "public",
      targetTable: "orders",
      targetColumns: ["id"],
    },
  ],
};

test("a key is a line from the referenced column to the key column", () => {
  const { cards, links } = buildDiagram(SHOP);
  const link = links.find((l) => l.name === "orders_user_id_fkey");
  assert.deepEqual(link && { ...link, id: undefined }, {
    id: undefined,
    name: "orders_user_id_fkey",
    source: "public.users",
    sourceHandle: outHandle("id"),
    target: "public.orders",
    targetHandle: inHandle("user_id"),
    label: "orders (user_id) → users (id)",
  });
  const orders = cards.find((c) => c.id === "public.orders");
  assert.deepEqual(
    orders?.columns.map((c) => [c.name, c.primaryKey, c.foreignKey]),
    [
      ["id", true, false],
      ["user_id", false, true],
    ],
  );
});

test("a table of another schema is a stub with only its key columns", () => {
  const { cards, links } = buildDiagram(SHOP);
  const stub = cards.find((c) => c.id === "billing.invoices");
  assert.equal(stub?.kind, null);
  assert.deepEqual(
    stub?.columns.map((c) => [c.name, c.foreignKey]),
    [["order_id", true]],
  );
  assert.ok(links.some((l) => l.target === "billing.invoices" && l.source === "public.orders"));
});

test("columns past the limit fold away, and a line to one of them ends at the header", () => {
  const many = Array.from({ length: MAX_ROWS + 5 }, (_, i) => col(`c${i}`));
  const { cards, links } = buildDiagram({
    schema: "public",
    truncated: false,
    tables: [
      { name: "wide", kind: "table", columns: many },
      { name: "parent", kind: "table", columns: [col("id", true)] },
    ],
    foreignKeys: [
      {
        name: "last_fkey",
        schema: "public",
        table: "wide",
        columns: [`c${MAX_ROWS + 4}`],
        targetSchema: "public",
        targetTable: "parent",
        targetColumns: ["id"],
      },
    ],
  });
  const wide = cards.find((c) => c.name === "wide");
  assert.equal(wide?.columns.length, MAX_ROWS);
  assert.equal(wide?.hidden, 5);
  assert.equal(links[0]?.targetHandle, inHandle(null));
});

test("linked cards don't overlap, referenced tables go left, loose ones go below", () => {
  const { cards, links } = buildDiagram(SHOP);
  const at = layoutCards(cards, links);
  assert.equal(at.size, cards.length);
  const box = (id: string) => {
    const p = at.get(id);
    const c = cards.find((x) => x.id === id);
    assert.ok(p && c);
    return { ...p, right: p.x + c.width, bottom: p.y + c.height };
  };
  const users = box("public.users");
  const orders = box("public.orders");
  const invoices = box("billing.invoices");
  assert.ok(users.right <= orders.x, "users is left of orders");
  assert.ok(orders.right <= invoices.x, "orders is left of invoices");
  const notes = box("public.notes");
  assert.ok(
    notes.y >= Math.max(users.bottom, orders.bottom, invoices.bottom),
    "a table without keys is below",
  );
});

test("a self-reference and a schema without keys still lay out", () => {
  const { cards, links } = buildDiagram({
    schema: "public",
    truncated: false,
    tables: [
      { name: "staff", kind: "table", columns: [col("id", true), col("manager_id")] },
      { name: "a", kind: "table", columns: [] },
      { name: "b", kind: "view", columns: [col("x")] },
    ],
    foreignKeys: [
      {
        name: "staff_manager_fkey",
        schema: "public",
        table: "staff",
        columns: ["manager_id"],
        targetSchema: "public",
        targetTable: "staff",
        targetColumns: ["id"],
      },
    ],
  });
  assert.equal(links.length, 1);
  const at = layoutCards(cards, links);
  const xs = cards.map((c) => `${at.get(c.id)?.x},${at.get(c.id)?.y}`);
  assert.equal(new Set(xs).size, 3, "each card has its own place");
});

test("a click lights up the card, its neighbours and the lines between them", () => {
  const { links } = buildDiagram(SHOP);
  const lit = related(links, "public.orders");
  assert.deepEqual([...lit.cards].sort(), ["billing.invoices", "public.orders", "public.users"]);
  assert.equal(lit.links.size, 2);
  const alone = related(links, "public.notes");
  assert.deepEqual([...alone.cards], ["public.notes"]);
  assert.equal(alone.links.size, 0);
});

test("search finds names that start with the text first, and stubs by schema", () => {
  const { cards } = buildDiagram(SHOP);
  assert.deepEqual(
    findCards(cards, "ORD").map((c) => c.name),
    ["orders"],
  );
  // No name starts with "s", so all four come by name (a stub by `schema.name`).
  assert.deepEqual(
    findCards(cards, "s").map((c) => c.id),
    ["billing.invoices", "public.notes", "public.orders", "public.users"],
  );
  assert.deepEqual(
    findCards(cards, "o").map((c) => c.id),
    ["public.orders", "billing.invoices", "public.notes"],
  );
  assert.deepEqual(
    findCards(cards, "billing.inv").map((c) => c.id),
    ["billing.invoices"],
  );
  assert.deepEqual(findCards(cards, "   "), []);
  const named = buildDiagram({
    ...SHOP,
    tables: [
      { name: "user_order_totals", kind: "view", columns: [] },
      { name: "users", kind: "table", columns: [] },
    ],
    foreignKeys: [],
  }).cards;
  assert.deepEqual(
    findCards(named, "us").map((c) => c.name),
    ["users", "user_order_totals"],
  );
});
