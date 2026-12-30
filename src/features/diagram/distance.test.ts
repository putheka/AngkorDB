/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SchemaDiagram } from "@/bindings";

import { distanceAt, fitName } from "./distance.ts";
import { buildDiagram, layoutCards, makeRoom, type Card } from "./layout.ts";

test("a card shows less the further away it is", () => {
  assert.deepEqual([1.5, 0.8, 0.79, 0.5, 0.49, 0.05].map(distanceAt), [
    "near",
    "near",
    "middle",
    "middle",
    "far",
    "far",
  ]);
});

test("a name is as large as its card allows, and breaks only between words", () => {
  const { size, lines } = fitName("customer_addresses", 240, 200);
  assert.deepEqual(lines, ["customer_", "addresses"]);
  assert.ok(size > 40);
  assert.deepEqual(fitName("OrderItems", 100, 200).lines, ["Order", "Items"]);
  // Nowhere to break: one line, smaller.
  assert.deepEqual(fitName("notifications", 240, 200).lines, ["notifications"]);
  // Letters are never lost, even when nothing fits.
  assert.deepEqual(fitName("x".repeat(80), 100, 20), { size: 8, lines: ["x".repeat(80)] });
  assert.deepEqual(fitName("", 100, 20).lines, [""]);
  assert.equal(fitName("a", 500, 500, 22).size, 22);
});

const col = (name: string) => ({
  name,
  typeName: "bigint",
  nullable: false,
  primaryKey: name === "id",
  unique: false,
});
/** Forty tables that all belong to a few others, as in a real application. */
const LARGE: SchemaDiagram = {
  schema: "public",
  truncated: false,
  tables: Array.from({ length: 40 }, (_, i) => ({
    name: `table_${i}`,
    kind: "table" as const,
    columns: ["id", "parent_id", ...Array.from({ length: 3 + (i % 6) }, (_, n) => `c${n}`)].map(
      col,
    ),
  })),
  foreignKeys: Array.from({ length: 36 }, (_, i) => ({
    name: `fk_${i + 1}`,
    schema: "public",
    table: `table_${i + 1}`,
    columns: ["parent_id"],
    targetSchema: "public",
    targetTable: `table_${Math.floor(i / 9)}`,
    targetColumns: ["id"],
  })),
};

const overlaps = (cards: Card[], at: ReadonlyMap<string, { x: number; y: number }>) =>
  cards.some((a, i) =>
    cards.slice(i + 1).some((b) => {
      const p = at.get(a.id);
      const q = at.get(b.id);
      assert.ok(p && q);
      return (
        p.x < q.x + b.width && q.x < p.x + a.width && p.y < q.y + b.height && q.y < p.y + a.height
      );
    }),
  );

test("forty tables fitted to a 1280 px window have names that can be read", () => {
  const { cards, links } = buildDiagram(LARGE);
  const at = layoutCards(cards, links);
  assert.equal(overlaps(cards, at), false);
  const right = Math.max(...cards.map((c) => (at.get(c.id)?.x ?? 0) + c.width));
  const bottom = Math.max(...cards.map((c) => (at.get(c.id)?.y ?? 0) + c.height));
  // What is left of 1280 × 820 beside the explorer and inside the bars of the diagram.
  const zoom = Math.min(750 / right, 600 / bottom);
  for (const card of cards) {
    const { size } = fitName(card.name, card.width - 16, card.height - 12);
    assert.ok(size * zoom >= 9, `${card.name} is ${(size * zoom).toFixed(1)} px`);
  }
});

test("a line always points from an earlier column of cards to a later one", () => {
  const { cards, links } = buildDiagram(LARGE);
  const at = layoutCards(cards, links);
  for (const l of links) assert.ok((at.get(l.source)?.x ?? 0) < (at.get(l.target)?.x ?? 0), l.id);
});

test("a picture lists every column, and what is below makes room", () => {
  const wide: SchemaDiagram = {
    ...LARGE,
    tables: [
      { name: "wide", kind: "table", columns: Array.from({ length: 100 }, (_, i) => col(`c${i}`)) },
      { name: "below", kind: "table", columns: [col("id")] },
      { name: "beside", kind: "table", columns: [col("id")] },
    ],
    foreignKeys: [],
  };
  const folded = buildDiagram(wide).cards;
  const full = buildDiagram(wide, Infinity).cards;
  assert.equal(full[0]?.columns.length, 100);
  assert.equal(full[0]?.hidden, 0);
  const at = new Map([
    ["public.wide", { x: 0, y: 0 }],
    ["public.below", { x: 50, y: 900 }],
    ["public.beside", { x: 400, y: 900 }],
  ]);
  const room = makeRoom(folded, full, at);
  assert.deepEqual(room.get("public.wide"), { x: 0, y: 0 });
  assert.deepEqual(room.get("public.beside"), { x: 400, y: 900 });
  assert.equal(overlaps(full, room), false);
});
