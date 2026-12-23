/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SchemaDiagram } from "@/bindings";

import { diagramSvg, fit, route, roundedPath, type Palette } from "./exportSvg.ts";
import { buildDiagram, layoutCards } from "./layout.ts";

const PALETTE: Palette = {
  background: "#ffffff",
  card: "#fafafa",
  header: "#eeeeee",
  stub: "#f0f0f0",
  text: "#111111",
  muted: "#777777",
  border: "#dddddd",
  line: "#888888",
  primaryKey: "#f59e0b",
  foreignKey: "#0ea5e9",
};

const col = (name: string, primaryKey = false, typeName = "bigint") => ({
  name,
  typeName,
  nullable: !primaryKey,
  primaryKey,
  unique: primaryKey,
});

const SHOP: SchemaDiagram = {
  schema: "public",
  truncated: false,
  tables: [
    { name: "users", kind: "table", columns: [col("id", true), col("email", false, "citext")] },
    { name: "orders", kind: "table", columns: [col("id", true), col("user_id")] },
    { name: 'a<b&"c"', kind: "view", columns: [col("x<y")] },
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
      name: "invoices_fkey",
      schema: "billing",
      table: "invoices",
      columns: ["order_id"],
      targetSchema: "public",
      targetTable: "orders",
      targetColumns: ["id"],
    },
  ],
};

function draw(diagram = SHOP) {
  const { cards, links } = buildDiagram(diagram);
  const at = layoutCards(cards, links);
  return { cards, links, at, ...diagramSvg(cards, links, at, PALETTE) };
}

test("every table is in the picture, with its columns, marks and types", () => {
  const { svg } = draw();
  for (const text of ["users", "orders", "billing.invoices", "email", "citext", "PK", "FK"]) {
    assert.ok(svg.includes(`>${text}<`) || svg.includes(`>${text}*<`), `${text} is drawn`);
  }
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.endsWith("</svg>"));
  // One line per foreign key, and the stub of another schema is dashed.
  assert.equal([...svg.matchAll(/stroke-width="1.25"\/>/g)].length, 2 * 2);
  assert.equal([...svg.matchAll(/stroke-dasharray/g)].length, 1);
});

test("names are escaped, so a table can't break the file or add to it", () => {
  const { svg } = draw();
  assert.ok(svg.includes("a&lt;b&amp;&quot;c&quot;"));
  assert.ok(svg.includes("x&lt;y"));
  assert.ok(!svg.includes("a<b"));
  const evil = draw({
    ...SHOP,
    tables: [{ name: "</text><script>alert(1)</script>", kind: "table", columns: [] }],
    foreignKeys: [],
  });
  assert.ok(!evil.svg.includes("<script>"));
});

test("the picture's box holds every card and a margin", () => {
  const { cards, at, svg, width, height } = draw();
  const box = /viewBox="(-?\d+) (-?\d+) (\d+) (\d+)"/.exec(svg);
  assert.ok(box);
  const [x0, y0, w, h] = box.slice(1).map(Number) as [number, number, number, number];
  assert.equal(w, width);
  assert.equal(h, height);
  for (const card of cards) {
    const p = at.get(card.id);
    assert.ok(p);
    assert.ok(p.x - x0 >= 32 - 1 && p.y - y0 >= 32 - 1, `${card.id} has its margin`);
    assert.ok(p.x + card.width <= x0 + w - 32 + 1 && p.y + card.height <= y0 + h - 32 + 1);
  }
});

test("a card dragged away is drawn where it is now", () => {
  const { cards, links, at } = draw();
  const moved = new Map(at);
  moved.set("public.users", { x: 5000, y: 3000 });
  const far = diagramSvg(cards, links, moved, PALETTE);
  assert.ok(far.width > 5000 && far.height > 3000);
});

test("a schema with no tables is still a valid, small picture", () => {
  const empty = diagramSvg([], [], new Map(), PALETTE);
  assert.ok(empty.width > 0 && empty.height > 0);
  assert.ok(empty.svg.includes("<svg "));
});

test("long text is cut with an ellipsis, short text is left alone", () => {
  assert.equal(fit("short", 200, 6.6), "short");
  const cut = fit("a_very_long_column_name_indeed", 60, 6.6);
  assert.ok(cut.endsWith("…") && [...cut].length <= 9);
  assert.equal(fit("x", 1, 6.6), "x");
});

test("a line goes straight across between cards, and around when the target is not to the right", () => {
  const across = route({ x: 0, y: 10 }, { x: 200, y: 50 });
  assert.deepEqual(
    across.map((p) => [p.x, p.y]),
    [
      [0, 10],
      [100, 10],
      [100, 50],
      [200, 50],
    ],
  );
  const back = route({ x: 300, y: 10 }, { x: 100, y: 90 });
  assert.equal(back.length, 6);
  assert.deepEqual(
    [back[0], back[back.length - 1]],
    [
      { x: 300, y: 10 },
      { x: 100, y: 90 },
    ],
  );
  // The same row, as in a self-reference, doesn't produce a line on top of itself.
  const same = route({ x: 260, y: 40 }, { x: 0, y: 40 });
  assert.ok(same.some((p) => p.y !== 40));
});

test("rounded corners keep the ends and never cut more than the segments allow", () => {
  const d = roundedPath(route({ x: 0, y: 10 }, { x: 200, y: 50 }));
  assert.ok(d.startsWith("M0 10") && d.endsWith("L200 50"));
  assert.equal([...d.matchAll(/Q/g)].length, 2);
  // Two corners right next to each other: the radius shrinks to fit.
  assert.doesNotThrow(() =>
    roundedPath([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 4, y: 2 },
    ]),
  );
});
