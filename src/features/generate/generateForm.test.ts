/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { GeneratorPlan, PlanColumn } from "../../bindings.ts";
import {
  MAX_ROWS,
  defaultForm,
  defaultSpec,
  fkKey,
  insertSql,
  kindsFor,
  newSeed,
  preview,
  resolve,
  warnings,
  type GenerateForm,
} from "./generateForm.ts";
import { literal } from "../../lib/literal.ts";
import { guessPlan } from "./guess.ts";

const NOW = new Date("2026-06-15T00:00:00Z");

function col(name: string, baseType: string, extra: Partial<PlanColumn> = {}): PlanColumn {
  return {
    position: 1,
    name,
    typeName: baseType,
    baseType,
    isArray: false,
    nullable: false,
    defaultValue: null,
    identity: null,
    generated: false,
    maxLength: null,
    numericPrecision: null,
    numericScale: null,
    enumLabels: null,
    ...extra,
  };
}

const quote = (n: string) => (/^[a-z_][a-z0-9_]*$/.test(n) ? n : `"${n.replaceAll('"', '""')}"`);

const PLAN: GeneratorPlan = {
  schema: "public",
  table: "order_items",
  columns: [
    col("id", "int8", { identity: "byDefault" }),
    col("order_id", "int8"),
    col("sku", "text"),
    col("qty", "int4"),
    col("unit_price", "numeric", { numericPrecision: 12, numericScale: 2 }),
    col("note", "text", { nullable: true }),
    col("total", "numeric", { generated: true, defaultValue: "qty * unit_price" }),
  ],
  uniqueSets: [{ name: "order_items_pkey", columns: ["id"], primary: true, partial: false }],
  checks: [
    {
      name: "qty_check",
      definition: "CHECK ((qty > 0))",
      columns: ["qty"],
      rules: [{ kind: "min", column: "qty", value: "0", text: false, inclusive: false }],
      understood: true,
    },
  ],
  foreignKeys: [
    {
      name: "order_items_order_id_fkey",
      columns: ["order_id"],
      targetSchema: "public",
      targetTable: "orders",
      targetColumns: ["id"],
      selfReference: false,
      parentKeys: [["1"], ["2"], ["3"]],
      parentsEmpty: false,
      moreParents: false,
      problem: null,
    },
  ],
};

const guess = guessPlan(PLAN, NOW);
const form = (extra: Partial<GenerateForm> = {}): GenerateForm => ({ ...defaultForm(5), ...extra });

test("with nothing changed, the rows are the guess, and the server fills identity and generated columns", () => {
  const p = preview(resolve(guess, form()).input);
  assert.ok(p.ok);
  assert.deepEqual(p.names, ["order_id", "sku", "qty", "unit_price", "note"]);
  assert.equal(p.rows.length, 10);
  assert.ok(p.rows.every((r) => ["1", "2", "3"].includes(r[0] as string) && Number(r[2]) >= 1));
});

test("changing a generator changes the next preview, and only that column", () => {
  const before = preview(resolve(guess, form()).input);
  const after = preview(
    resolve(guess, form({ edits: { qty: { spec: { kind: "integer", min: 500, max: 600 } } } }))
      .input,
  );
  assert.ok(before.ok && after.ok);
  const at = before.names.indexOf("qty");
  assert.ok(after.rows.every((r) => Number(r[at]) >= 500 && Number(r[at]) <= 600));
  const others = (rows: (string | null)[][]) => rows.map((r) => r.filter((_, i) => i !== at));
  assert.deepEqual(others(after.rows), others(before.rows));
});

test("a new seed gives other rows, the same seed gives the same rows", () => {
  const rows = (seed: number) => preview(resolve(guess, form({ seed })).input);
  assert.deepEqual(rows(1), rows(1));
  assert.notDeepEqual(rows(1), rows(2));
  assert.ok(newSeed(() => 0) >= 1 && newSeed(() => 0.999999999999) <= 999_999_999);
});

test("the null rate of a column and of a foreign key can be set", () => {
  const p = preview(
    resolve(
      guess,
      form({
        rowCount: 400,
        edits: { note: { nullRate: 1 }, [fkKey("order_items_order_id_fkey")]: { nullRate: 0 } },
      }),
    ).input,
    400,
  );
  assert.ok(p.ok);
  assert.ok(p.rows.every((r) => r[p.names.indexOf("note")] === null));
});

test("a generator that can't give enough unique values shows why, not rows", () => {
  const edits = { id: { spec: { kind: "boolean" as const, trueRatio: 0.5 } } };
  const p = preview(resolve(guess, form({ rowCount: 50, edits })).input);
  assert.ok(!p.ok);
  assert.equal(p.column, "id");
  assert.match(p.message, /id must be unique/);
});

test("which generators a column offers", () => {
  const kinds = kindsFor(col("a", "text", { nullable: true }));
  assert.ok(kinds.includes("email") && kinds.includes("null") && kinds.includes("skip"));
  assert.ok(!kinds.includes("unsupported"));
  assert.ok(!kindsFor(col("a", "text")).includes("null"));
  assert.deepEqual(kindsFor(col("t", "numeric", { generated: true })), ["skip"]);
});

test("every generator starts with options that work for the column", () => {
  const column = col("x", "numeric", {
    numericPrecision: 10,
    numericScale: 3,
    nullable: true,
    enumLabels: ["p", "q"],
  });
  for (const kind of kindsFor(column)) {
    if (kind === "skip") continue;
    const spec = defaultSpec(kind, column, NOW);
    assert.equal(spec.kind, kind);
    const rows = preview(
      resolve(
        {
          ...guess,
          choices: [{ column: "x", spec, nullRate: 0, nullable: true, maxLength: null }],
          parents: [],
          unique: [],
          order: ["x"],
        },
        form({ rowCount: 5 }),
      ).input,
    );
    assert.ok(rows.ok, `${kind}: ${rows.ok ? "" : rows.message}`);
    assert.equal(rows.rows.length, 5);
  }
  assert.deepEqual(defaultSpec("decimal", column, NOW), {
    kind: "decimal",
    min: 1,
    max: 1000,
    scale: 3,
  });
  assert.deepEqual(defaultSpec("enum", column, NOW), { kind: "enum", values: ["p", "q"] });
});

// ---- The INSERT ------------------------------------------------------------------------------

test("the first INSERT quotes names and values and writes NULL", () => {
  assert.equal(
    insertSql(
      "public.t",
      ["id", "Order Id", "note"],
      [
        ["1", "a'b", null],
        ["2", "c", "x"],
      ],
      quote,
    ),
    `INSERT INTO public.t (id, "Order Id", note) VALUES\n  ('1', 'a''b', NULL),\n  ('2', 'c', 'x');`,
  );
  assert.equal(insertSql("public.t", [], [], quote), "INSERT INTO public.t DEFAULT VALUES;");
});

test("a backslash can't end or escape a literal, with the server setting either way", () => {
  assert.equal(literal("plain"), "'plain'");
  assert.equal(literal("it's"), "'it''s'");
  assert.equal(literal("a\\b"), "E'a\\\\b'");
  // `\'` (a backslash and a quote): both doubled, so the literal stays closed.
  assert.equal(literal("\\'; DROP TABLE t; --"), "E'\\\\''; DROP TABLE t; --'");
  assert.equal(
    insertSql("public.t", ["a"], [["x\\"]], quote),
    "INSERT INTO public.t (a) VALUES\n  (E'x\\\\');",
  );
});

test("the INSERT of the preview carries the rows of the preview", () => {
  const p = preview(resolve(guess, form()).input);
  assert.ok(p.ok);
  const sql = insertSql("public.order_items", p.names, p.rows, quote);
  assert.match(
    sql,
    /^INSERT INTO public\.order_items \(order_id, sku, qty, unit_price, note\) VALUES\n/,
  );
  assert.equal(sql.split("\n").length, 11);
  assert.ok(sql.includes(`('${p.rows[0]?.[0]}'`));
});

// ---- Warnings --------------------------------------------------------------------------------

const warn = (extra: Partial<GenerateForm> = {}, plan: GeneratorPlan = PLAN) => {
  const g = plan === PLAN ? guess : guessPlan(plan, NOW);
  return warnings(plan, resolve(g, form(extra)), form(extra));
};

test("a table that is fine has no warnings", () => {
  assert.deepEqual(warn(), []);
});

test("a NOT NULL column with a null rate is warned about, a nullable one is not", () => {
  const w = warn({ edits: { sku: { nullRate: 0.2 }, note: { nullRate: 0.2 } } });
  assert.deepEqual(
    w.map((x) => [x.level, x.column]),
    [["warning", "sku"]],
  );
  assert.match(w[0]?.message ?? "", /sku is NOT NULL: its null rate of 20% is ignored/);
});

test("a foreign key with no parent rows: an error when required, a warning when optional", () => {
  const empty = (nullable: boolean): GeneratorPlan => ({
    ...PLAN,
    columns: PLAN.columns.map((c) => (c.name === "order_id" ? { ...c, nullable } : c)),
    foreignKeys: [
      {
        ...(PLAN.foreignKeys[0] as GeneratorPlan["foreignKeys"][number]),
        parentKeys: [],
        parentsEmpty: true,
      },
    ],
  });
  const required = warn({}, empty(false));
  assert.deepEqual(
    required.map((x) => x.level),
    ["error"],
  );
  assert.match(required[0]?.message ?? "", /public\.orders has no rows for order_id to point at/);
  const optional = warn({}, empty(true));
  assert.deepEqual(
    optional.map((x) => x.level),
    ["warning"],
  );
  assert.match(optional[0]?.message ?? "", /order_id will be NULL/);
});

test("a check that can't be read, or that the chosen generator can't honour, is warned about", () => {
  const odd: GeneratorPlan = {
    ...PLAN,
    checks: [
      ...PLAN.checks,
      { name: "odd", definition: "CHECK (f(x))", columns: ["sku"], rules: [], understood: false },
    ],
  };
  assert.match(
    warn({}, odd)
      .map((w) => w.message)
      .join("\n"),
    /The check odd can't be read/,
  );

  const low = warn({ edits: { qty: { spec: { kind: "integer", min: -5, max: 5 } } } });
  assert.equal(low.length, 1);
  assert.match(
    low[0]?.message ?? "",
    /qty \(qty_check\) needs more than 0, but its generator starts at -5/,
  );
  assert.equal(warn({ edits: { qty: { spec: { kind: "integer", min: 1, max: 5 } } } }).length, 0);

  const listed: GeneratorPlan = {
    ...PLAN,
    checks: [
      {
        name: "kind_check",
        definition: "",
        columns: ["sku"],
        rules: [{ kind: "oneOf", column: "sku", values: ["a", "b"], text: true }],
        understood: true,
      },
    ],
  };
  // The guess honours the list; another generator doesn't.
  assert.deepEqual(warn({}, listed), []);
  assert.match(
    warn({ edits: { sku: { spec: { kind: "email" } } } }, listed)[0]?.message ?? "",
    /only takes a, b/,
  );
  assert.match(
    warn({ edits: { sku: { spec: { kind: "enum", values: ["a", "z"] } } } }, listed)[0]?.message ??
      "",
    /its list has other values/,
  );
});

test("dates against a check on dates", () => {
  const plan: GeneratorPlan = {
    ...PLAN,
    columns: [col("born", "date")],
    uniqueSets: [],
    foreignKeys: [],
    checks: [
      {
        name: "born_check",
        definition: "",
        columns: ["born"],
        rules: [{ kind: "min", column: "born", value: "2000-01-01", text: true, inclusive: true }],
        understood: true,
      },
    ],
  };
  assert.deepEqual(warn({}, plan), []);
  const w = warn(
    { edits: { born: { spec: { kind: "date", from: "1990-01-01", to: "2000-01-01" } } } },
    plan,
  );
  assert.match(
    w[0]?.message ?? "",
    /needs dates from 2000-01-01, but its generator starts at 1990-01-01/,
  );
});

test("unsupported types, skipped NOT NULL columns, identity and a bad row count are errors or warned", () => {
  const plan: GeneratorPlan = {
    ...PLAN,
    columns: [col("id", "int8", { identity: "always" }), col("blob", "bytea"), col("name", "text")],
    uniqueSets: [],
    foreignKeys: [],
    checks: [],
  };
  const w = warn(
    {
      rowCount: 0,
      edits: { name: { spec: { kind: "skip" } }, id: { spec: { kind: "sequence", start: 1 } } },
    },
    plan,
  );
  assert.deepEqual(w.map((x) => `${x.level}:${x.column}`).sort(), [
    "error:blob",
    "error:name",
    "error:null",
    "warning:id",
  ]);
  assert.ok(warn({ rowCount: MAX_ROWS + 1 }).some((x) => /from 1 to 100,000/.test(x.message)));
  assert.ok(!warn({ rowCount: MAX_ROWS }).some((x) => x.level === "error"));
});
