import assert from "node:assert/strict";
import { test } from "node:test";

import { changingStatements, impactLines, pickShown } from "./impact.ts";

test("the estimate says how many of how many, and calls itself one", () => {
  assert.deepEqual(
    impactLines({
      kind: "rows",
      targets: [{ schema: "public", table: "orders", deletes: true, rows: 1204, total: 1300 }],
      cascades: [
        { schema: "public", table: "order_items" },
        { schema: "billing", table: "payments" },
      ],
    }),
    [
      "Deletes about 1,204 of 1,300 rows in orders (estimate)",
      "Also deletes the linked rows in order_items, billing.payments",
    ],
  );
});

test("without a total only the number is given, and one row is a row", () => {
  const target = { schema: "sales", table: "orders", deletes: false, total: null };
  const lines = (rows: number) =>
    impactLines({ kind: "rows", targets: [{ ...target, rows }], cascades: [] });
  assert.deepEqual(lines(1), ["Changes about 1 row in sales.orders (estimate)"]);
  assert.deepEqual(lines(12), ["Changes about 12 rows in sales.orders (estimate)"]);
});

test("a long list of cascades is cut", () => {
  const cascades = ["a", "b", "c", "d", "e", "f"].map((table) => ({ schema: "public", table }));
  assert.deepEqual(impactLines({ kind: "rows", targets: [], cascades }), [
    "Also deletes the linked rows in a, b, c, d and 2 more tables",
  ]);
});

test("what can't be known is said, with the reason", () => {
  assert.deepEqual(impactLines({ kind: "unknown", reason: "The server took too long to say." }), [
    "Can't estimate the rows. The server took too long to say.",
  ]);
});

test("a statement without WHERE is shown even when it comes last", () => {
  const sql = "UPDATE t SET a = 1 WHERE id = 1";
  const range = { start: 0, end: sql.length };
  const base = { range, kind: "write", command: "UPDATE", unlocksWrites: false } as const;
  const all = [0, 1, 2, 3].flatMap((script) =>
    changingStatements(script, sql, [
      { ...base, missingWhere: script === 3 },
      { ...base, kind: "read", missingWhere: false },
    ]),
  );
  assert.equal(all.length, 4);
  assert.ok(all.every((s) => s.countable));
  assert.deepEqual(
    pickShown(all, 2).map((s) => s.script),
    [0, 3],
  );
});

test("a drop, a truncate and a write with no WHERE throw data away; the rest doesn't", () => {
  const classes = (
    [
      ["DROP", "schema", false],
      ["TRUNCATE", "write", false],
      ["DELETE", "write", true],
      ["DELETE", "write", false],
      ["CREATE", "schema", false],
    ] as const
  ).map(([command, kind, missingWhere]) => ({
    range: { start: 0, end: 1 },
    kind,
    command,
    missingWhere,
    unlocksWrites: false,
  }));
  assert.deepEqual(
    changingStatements(0, "x", classes).map((s) => s.ruinous),
    [true, true, true, false, false],
  );
});
