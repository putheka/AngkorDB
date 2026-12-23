/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Difference } from "@/bindings";

import {
  DEFAULT_KINDS,
  actionFor,
  buildSync,
  comment,
  quoteIdent,
  quoteLiteral,
  type DestColumn,
  type SyncInput,
} from "./syncScript.ts";

const col = (name: string, patch: Partial<DestColumn> = {}): DestColumn => ({
  name,
  generated: false,
  identityAlways: false,
  ...patch,
});

const d = (
  kind: Difference["kind"],
  key: string[],
  source: (string | null)[] | null,
  target: (string | null)[] | null,
): Difference => ({ kind, key, source, target });

const input = (patch: Partial<SyncInput> = {}): SyncInput => ({
  differences: [
    d("onlySource", ["3"], ["Vanna", null], null),
    d("changed", ["2"], ["Sok", "b"], ["Sok Chan", "b"]),
    d("onlyTarget", ["9"], null, ["Gone", "z"]),
  ],
  keyColumns: ["id"],
  columns: ["name", "note"],
  direction: "toTarget",
  kinds: { insert: true, update: true, delete: true },
  dest: { schema: "public", table: "users", columns: [col("id"), col("name"), col("note")] },
  fromLabel: "public.users in Local dev",
  toLabel: "public.users in Prod",
  stoppedAt: null,
  moreDifferences: 0,
  ...patch,
});

test("names and values are quoted so they can't change the statement", () => {
  assert.equal(quoteIdent('we"ird'), '"we""ird"');
  assert.equal(quoteLiteral(null), "NULL");
  assert.equal(quoteLiteral(""), "''");
  assert.equal(quoteLiteral("it's"), "'it''s'");
  assert.equal(quoteLiteral("'; DROP TABLE users; --"), "'''; DROP TABLE users; --'");
  // A backslash is kept as it is whatever the server's string settings.
  assert.equal(quoteLiteral("a\\b"), "E'a\\\\b'");
  assert.equal(quoteLiteral("a\\'b"), "E'a\\\\''b'");
  assert.equal(quoteLiteral("សួស្តី 🙂"), "'សួស្តី 🙂'");
});

test("which write each difference needs depends on the direction", () => {
  assert.equal(actionFor("onlySource", "toTarget"), "insert");
  assert.equal(actionFor("onlyTarget", "toTarget"), "delete");
  assert.equal(actionFor("changed", "toTarget"), "update");
  assert.equal(actionFor("onlySource", "toSource"), "delete");
  assert.equal(actionFor("onlyTarget", "toSource"), "insert");
  assert.equal(actionFor("changed", "toSource"), "update");
  assert.deepEqual(DEFAULT_KINDS, { insert: true, update: true, delete: false });
});

test("the target is made like the source: deletes, then updates, then inserts", () => {
  const plan = buildSync(input());
  assert.deepEqual(
    plan.statements.map((s) => s.sql),
    [
      `DELETE FROM "public"."users" WHERE "id" = '9'`,
      `UPDATE "public"."users" SET "name" = 'Sok' WHERE "id" = '2'`,
      `INSERT INTO "public"."users" ("id", "name", "note") VALUES ('3', 'Vanna', NULL)`,
    ],
  );
  assert.deepEqual(plan.counts, { insert: 1, update: 1, delete: 1 });
  assert.deepEqual(plan.skipped, []);
  assert.match(
    plan.script,
    /^-- AngkorDB data sync\n-- Make public\.users in Prod like public\.users in Local dev: 1 insert, 1 update, 1 delete\./,
  );
  assert.match(plan.script, /\nBEGIN;\nDELETE FROM .*;\nUPDATE .*;\nINSERT .*;\nCOMMIT;\n$/);
});

test("the other direction takes the values from the target", () => {
  const plan = buildSync(input({ direction: "toSource" }));
  assert.deepEqual(
    plan.statements.map((s) => s.sql),
    [
      `DELETE FROM "public"."users" WHERE "id" = '3'`,
      `UPDATE "public"."users" SET "name" = 'Sok Chan' WHERE "id" = '2'`,
      `INSERT INTO "public"."users" ("id", "name", "note") VALUES ('9', 'Gone', 'z')`,
    ],
  );
});

test("a kind that is off writes nothing", () => {
  const plan = buildSync(input({ kinds: { insert: true, update: false, delete: false } }));
  assert.deepEqual(plan.counts, { insert: 1, update: 0, delete: 0 });
  assert.equal(plan.statements.length, 1);
  // With everything off there is nothing to run, and the script says so.
  const none = buildSync(input({ kinds: { insert: false, update: false, delete: false } }));
  assert.equal(none.statements.length, 0);
  assert.match(none.script, /-- Nothing to do\.\n$/);
  assert.ok(!none.script.includes("BEGIN;"));
});

test("only the cells that changed are updated, NULL and empty told apart", () => {
  const plan = buildSync(
    input({
      columns: ["a", "b", "c"],
      dest: { schema: "s", table: "t", columns: [col("id"), col("a"), col("b"), col("c")] },
      differences: [d("changed", ["1"], ["x", null, "same"], ["x", "", "same"])],
    }),
  );
  assert.deepEqual(
    plan.statements.map((s) => s.sql),
    [`UPDATE "s"."t" SET "b" = NULL WHERE "id" = '1'`],
  );
});

test("a composite key is matched on every column", () => {
  const plan = buildSync(
    input({
      keyColumns: ["a", "b"],
      differences: [d("onlyTarget", ["1", "x'y"], null, ["v", "w"])],
    }),
  );
  assert.equal(
    plan.statements[0]?.sql,
    `DELETE FROM "public"."users" WHERE "a" = '1' AND "b" = 'x''y'`,
  );
});

test("a value that may have been cut short is never written back", () => {
  const long = "x".repeat(200);
  const plan = buildSync(
    input({
      differences: [
        d("onlySource", ["1"], [long, null], null),
        d("changed", ["2"], [long, "b"], [`${long}`.slice(0, 199), "b"]),
        // Cut at the same place on both sides: nothing visibly differs.
        d("changed", ["3"], [long, "b"], [long, "b"]),
        d("onlySource", ["4"], ["fine", null], null),
      ],
    }),
  );
  assert.deepEqual(
    plan.statements.map((s) => s.key),
    [["4"]],
  );
  assert.deepEqual(
    plan.skipped.map((s) => s.key),
    [["1"], ["2"], ["3"]],
  );
  assert.match(plan.skipped[0]?.reason ?? "", /cut short/);
  assert.match(plan.script, /3 rows left out/);
});

test("rows whose values weren't read are skipped, deletes need only the key", () => {
  const plan = buildSync(
    input({
      differences: [d("onlySource", ["1"], null, null), d("onlyTarget", ["2"], null, null)],
    }),
  );
  assert.deepEqual(
    plan.statements.map((s) => s.kind),
    ["delete"],
  );
  assert.deepEqual(
    plan.skipped.map((s) => s.kind),
    ["insert"],
  );
});

test("computed columns are left out and identity columns can be given a value", () => {
  const plan = buildSync(
    input({
      dest: {
        schema: "public",
        table: "users",
        columns: [
          col("id", { identityAlways: true }),
          col("name"),
          col("note", { generated: true }),
        ],
      },
      differences: [d("onlySource", ["3"], ["Vanna", "n"], null)],
    }),
  );
  assert.equal(
    plan.statements[0]?.sql,
    `INSERT INTO "public"."users" ("id", "name") OVERRIDING SYSTEM VALUE VALUES ('3', 'Vanna')`,
  );
  assert.ok(plan.warnings.some((w) => w.includes("Computed columns") && w.includes("note")));
});

test("the script warns about what it can't cover", () => {
  const plan = buildSync(
    input({
      stoppedAt: 1_000_000,
      moreDifferences: 4_000,
      dest: {
        schema: "public",
        table: "users",
        columns: [col("id"), col("name"), col("note"), col("created_at"), col("is_admin")],
      },
    }),
  );
  assert.equal(plan.warnings.length, 3);
  assert.match(plan.warnings[0] ?? "", /stopped at 1,000,000 rows per table/);
  assert.match(plan.warnings[1] ?? "", /4,000 more differences/);
  assert.match(plan.warnings[2] ?? "", /default or NULL.*created_at, is_admin/);
  assert.match(plan.script, /-- Note: The comparison stopped/);
  // No inserts, no column warning.
  const noInserts = buildSync(input({ kinds: { insert: false, update: true, delete: true } }));
  assert.ok(!noInserts.warnings.some((w) => w.includes("default or NULL")));
});

test("a name with a line break can't leave the comment and become SQL", () => {
  assert.equal(comment("a\nb\r\nc\u2028d"), "-- a b c d");
  const nasty = "users\n; DROP TABLE users; --\r\nx";
  const plan = buildSync(
    input({
      keyColumns: ["id\nDELETE FROM x"],
      differences: [d("onlySource", ["3"], ["Vanna", null], null)],
      dest: {
        schema: "public",
        table: nasty,
        columns: [
          col("id\nDELETE FROM x"),
          col("name"),
          col("note"),
          col("evil\n; DROP TABLE y; --"),
        ],
      },
      fromLabel: `${nasty} in Local\ndev`,
      toLabel: `${nasty} in Prod\u2028x`,
      stoppedAt: 5,
    }),
  );
  const lines = plan.script.split(/\r\n|\n|\r|\u2028|\u2029|\u0085/);
  const begin = lines.indexOf("BEGIN;");
  assert.ok(begin > 0);
  for (const line of lines.slice(0, begin)) {
    assert.ok(line === "" || line.startsWith("--"), `not a comment: ${line}`);
  }
  // The statement itself keeps the name inside quotes, line break and all.
  assert.match(
    plan.statements[0]?.sql ?? "",
    /^INSERT INTO "public"\."users\n; DROP TABLE users; --\r\nx"/,
  );
});
