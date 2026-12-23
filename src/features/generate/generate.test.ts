/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { GeneratorPlan, PlanColumn } from "../../bindings.ts";
import {
  GenerateError,
  capacity,
  formatScaled,
  makeValue,
  type GeneratorSpec,
} from "./generators.ts";
import { guessPlan, guessSpec, type GuessContext } from "./guess.ts";
import { Rng } from "./rng.ts";
import {
  RowGenerator,
  previewRows,
  type ColumnChoice,
  type GenerateInput,
} from "./rowGenerator.ts";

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

const ctx = (extra: Partial<GuessContext> = {}): GuessContext => ({
  now: NOW,
  rules: [],
  unique: false,
  ...extra,
});

function choice(
  column: string,
  spec: GeneratorSpec,
  extra: Partial<ColumnChoice> = {},
): ColumnChoice {
  return { column, spec, nullRate: 0, nullable: false, maxLength: null, ...extra };
}

function input(columns: ColumnChoice[], extra: Partial<GenerateInput> = {}): GenerateInput {
  return {
    seed: 7,
    rowCount: 100,
    order: columns.map((c) => c.column),
    columns,
    parents: [],
    unique: [],
    ...extra,
  };
}

// ---- The random stream ---------------------------------------------------------------------

test("the same seed draws the same numbers, another seed draws others", () => {
  const draw = (seed: number) =>
    Array.from(
      { length: 20 },
      (
        (r) => () =>
          r.int(0, 1_000_000)
      )(new Rng(seed)),
    );
  assert.deepEqual(draw(42), draw(42));
  assert.notDeepEqual(draw(42), draw(43));
});

test("a whole number stays inside its range, ends included, however wide", () => {
  const rng = new Rng(1);
  const seen = new Set<number>();
  for (let i = 0; i < 2000; i++) {
    const n = rng.int(3, 6);
    assert.ok(n >= 3 && n <= 6);
    seen.add(n);
  }
  assert.deepEqual([...seen].sort(), [3, 4, 5, 6]);
  for (let i = 0; i < 500; i++) {
    const wide = rng.int(0, 2 ** 40);
    assert.ok(Number.isInteger(wide) && wide >= 0 && wide <= 2 ** 40);
  }
  assert.equal(rng.int(5, 5), 5);
});

test("each column has a stream of its own", () => {
  const a = Rng.forColumn(9, "email");
  const b = Rng.forColumn(9, "name");
  assert.notEqual(a.next(), b.next());
  assert.equal(Rng.forColumn(9, "email").next(), Rng.forColumn(9, "email").next());
});

// ---- Same seed, same rows ------------------------------------------------------------------

const MIXED = [
  choice("id", { kind: "sequence", start: 1 }),
  choice("email", { kind: "email" }),
  choice("name", { kind: "fullName" }),
  choice("age", { kind: "integer", min: 18, max: 80 }),
  choice("joined", {
    kind: "timestamp",
    from: "2024-01-01T00:00:00Z",
    to: "2026-01-01T00:00:00Z",
    zone: true,
  }),
  choice("note", { kind: "lorem", minWords: 2, maxWords: 6 }, { nullable: true, nullRate: 0.3 }),
];

test("a preview is the first rows of the run: same seed, same rows", () => {
  const run = new RowGenerator(input(MIXED, { rowCount: 1000 })).take(1000);
  const preview = previewRows(input(MIXED, { rowCount: 1000 }), 10);
  assert.deepEqual(preview.rows, run.slice(0, 10));
  assert.deepEqual(preview.names, ["id", "email", "name", "age", "joined", "note"]);
  // Asked again: the same.
  assert.deepEqual(new RowGenerator(input(MIXED, { rowCount: 1000 })).take(1000), run);
  // Another seed: other rows.
  assert.notDeepEqual(
    new RowGenerator(input(MIXED, { seed: 8, rowCount: 1000 })).take(10),
    preview.rows,
  );
});

test("changing one column's generator leaves the others' values alone", () => {
  const other = MIXED.map((c) =>
    c.column === "age" ? choice("age", { kind: "integer", min: 1, max: 5 }) : c,
  );
  const before = new RowGenerator(input(MIXED)).take(50);
  const after = new RowGenerator(input(other)).take(50);
  const without = (rows: (string | null)[][]) => rows.map((r) => r.filter((_, i) => i !== 3));
  assert.deepEqual(without(after), without(before));
  assert.notDeepEqual(
    after.map((r) => r[3]),
    before.map((r) => r[3]),
  );
});

test("columns left to the server are not in the rows", () => {
  const generator = new RowGenerator(
    input([choice("id", { kind: "skip" }), choice("qty", { kind: "integer", min: 1, max: 3 })]),
  );
  assert.deepEqual(generator.names, ["qty"]);
  assert.equal(generator.next().length, 1);
});

// ---- Values: lengths, ranges, formats ------------------------------------------------------

test("values keep to their ranges and formats", () => {
  const rows = new RowGenerator(
    input(
      [
        choice("n", { kind: "integer", min: -5, max: 5 }),
        choice("price", { kind: "decimal", min: 0, max: 999.99, scale: 2 }),
        choice("d", { kind: "date", from: "2025-02-01", to: "2025-02-28" }),
        choice("ts", {
          kind: "timestamp",
          from: "2025-01-01T00:00:00Z",
          to: "2025-01-02T00:00:00Z",
          zone: false,
        }),
        choice("u", { kind: "uuid" }),
        choice("b", { kind: "boolean", trueRatio: 1 }),
        choice("t", { kind: "time" }),
      ],
      { rowCount: 3000 },
    ),
  ).take(3000);
  for (const [n, price, d, ts, u, b, t] of rows) {
    assert.ok(Number(n) >= -5 && Number(n) <= 5);
    assert.match(price as string, /^\d{1,3}\.\d{2}$/);
    assert.ok(Number(price) <= 999.99);
    assert.match(d as string, /^2025-02-\d{2}$/);
    assert.ok((d as string) >= "2025-02-01" && (d as string) <= "2025-02-28");
    assert.match(ts as string, /^2025-01-0[12] \d{2}:\d{2}:\d{2}$/);
    assert.ok((ts as string) <= "2025-01-02 00:00:00");
    assert.match(
      u as string,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.equal(b, "true");
    assert.match(t as string, /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
  }
  // Both ends of a small range are reached.
  assert.ok(rows.some((r) => r[0] === "-5") && rows.some((r) => r[0] === "5"));
});

test("a time zone is written for a timestamptz column", () => {
  const draw = makeValue({
    kind: "timestamp",
    from: "2025-01-01T00:00:00Z",
    to: "2025-01-01T00:00:10Z",
    zone: true,
  });
  assert.match(draw(new Rng(1)), /^2025-01-01 00:00:\d{2}\+00$/);
});

test("text is cut to the column's length, in characters not bytes", () => {
  const rows = new RowGenerator(
    input([
      choice("email", { kind: "email" }, { maxLength: 8 }),
      choice("w", { kind: "constant", value: "ខ្មែរខ្មែរខ្មែរ" }, { maxLength: 3 }),
    ]),
  ).take(200);
  for (const [email, w] of rows) {
    assert.ok([...(email as string)].length <= 8);
    assert.equal([...(w as string)].length, 3);
  }
});

test("a decimal is written with its scale, negative ones too", () => {
  assert.equal(formatScaled(1250, 2), "12.50");
  assert.equal(formatScaled(5, 2), "0.05");
  assert.equal(formatScaled(-5, 2), "-0.05");
  assert.equal(formatScaled(42, 0), "42");
});

test("NULL comes at the asked rate, and never in a column that can't be NULL", () => {
  const rows = new RowGenerator(
    input(
      [
        choice("maybe", { kind: "city" }, { nullable: true, nullRate: 0.2 }),
        choice("never", { kind: "city" }, { nullable: false, nullRate: 0.9 }),
        choice("always", { kind: "null" }, { nullable: true }),
      ],
      { rowCount: 10_000 },
    ),
  ).take(10_000);
  const share = rows.filter((r) => r[0] === null).length / rows.length;
  assert.ok(share > 0.17 && share < 0.23, String(share));
  assert.ok(rows.every((r) => r[1] !== null));
  assert.ok(rows.every((r) => r[2] === null));
});

test("arrays are written as a Postgres literal with quoting", () => {
  const draw = makeValue({
    kind: "array",
    element: { kind: "constant", value: 'a "b", c\\d' },
    min: 2,
    max: 2,
  });
  assert.equal(draw(new Rng(1)), '{"a \\"b\\", c\\\\d","a \\"b\\", c\\\\d"}');
  const empty = makeValue({ kind: "array", element: { kind: "city" }, min: 0, max: 0 });
  assert.equal(empty(new Rng(1)), "{}");
});

test("a spec a person got wrong is said so", () => {
  const wrong: GeneratorSpec[] = [
    { kind: "integer", min: 5, max: 1 },
    { kind: "enum", values: [] },
    { kind: "date", from: "2026-02-01", to: "2026-01-01" },
    { kind: "boolean", trueRatio: 2 },
    { kind: "unsupported" },
  ];
  for (const spec of wrong) {
    assert.throws(() => makeValue(spec, "c"), GenerateError, JSON.stringify(spec));
  }
});

// ---- Unique ---------------------------------------------------------------------------------

test("a unique column never repeats, even when the range is barely big enough", () => {
  const rows = new RowGenerator(
    input([choice("code", { kind: "integer", min: 1, max: 1200 })], {
      rowCount: 1000,
      unique: [{ name: "code_key", columns: ["code"] }],
    }),
  ).take(1000);
  assert.equal(new Set(rows.map((r) => r[0])).size, 1000);
});

test("a unique email, a sequence and a pair of columns never repeat", () => {
  const rows = new RowGenerator(
    input(
      [
        choice("id", { kind: "sequence", start: 100 }),
        choice("email", { kind: "email" }),
        choice("a", { kind: "integer", min: 1, max: 10 }),
        choice("b", { kind: "integer", min: 1, max: 10 }),
      ],
      {
        rowCount: 90,
        unique: [
          { name: "pk", columns: ["id"] },
          { name: "email_key", columns: ["email"] },
          { name: "pair", columns: ["a", "b"] },
        ],
      },
    ),
  ).take(90);
  assert.equal(new Set(rows.map((r) => r[0])).size, 90);
  assert.equal(rows[0]?.[0], "100");
  assert.equal(new Set(rows.map((r) => r[1])).size, 90);
  assert.equal(new Set(rows.map((r) => `${r[2]}/${r[3]}`)).size, 90);
});

test("NULLs in a unique column do not count as repeats", () => {
  const rows = new RowGenerator(
    input([choice("x", { kind: "integer", min: 1, max: 50 }, { nullable: true, nullRate: 0.9 })], {
      rowCount: 300,
      unique: [{ name: "x_key", columns: ["x"] }],
    }),
  ).take(300);
  assert.ok(rows.filter((r) => r[0] === null).length > 240);
  const values = rows.flatMap((r) => (r[0] === null ? [] : [r[0]]));
  assert.equal(new Set(values).size, values.length);
});

test("too few different values for the unique rows asked is said before anything is made", () => {
  const tooSmall = () =>
    new RowGenerator(
      input([choice("flag", { kind: "boolean", trueRatio: 0.5 })], {
        rowCount: 10_000,
        unique: [{ name: "flag_key", columns: ["flag"] }],
      }),
    );
  assert.throws(tooSmall, (e: unknown) => {
    assert.ok(e instanceof GenerateError);
    assert.equal(e.column, "flag");
    assert.match(
      e.message,
      /flag must be unique, and 10,000 rows need that many different values, but .* only 2/,
    );
    return true;
  });
  // A pair is as big as its parts together.
  assert.doesNotThrow(
    () =>
      new RowGenerator(
        input(
          [
            choice("a", { kind: "boolean", trueRatio: 0.5 }),
            choice("b", { kind: "integer", min: 1, max: 5 }),
          ],
          {
            rowCount: 10,
            unique: [{ name: "pair", columns: ["a", "b"] }],
          },
        ),
      ),
  );
  // A column the server fills makes the set unique by itself.
  assert.doesNotThrow(
    () =>
      new RowGenerator(
        input([choice("id", { kind: "skip" }), choice("v", { kind: "boolean", trueRatio: 0.5 })], {
          rowCount: 10_000,
          unique: [{ name: "pk", columns: ["id", "v"] }],
        }),
      ),
  );
});

test("when unique values run out half way, it stops with a message that names the column", () => {
  // 50 values for 50 rows: the last ones are rare, so 100 tries are not always enough.
  let failure: GenerateError | null = null;
  for (let seed = 1; seed <= 20 && !failure; seed++) {
    try {
      new RowGenerator(
        input([choice("n", { kind: "integer", min: 1, max: 50 })], {
          seed,
          rowCount: 50,
          unique: [{ name: "n_key", columns: ["n"] }],
        }),
      ).take(50);
    } catch (e) {
      if (e instanceof GenerateError) failure = e;
    }
  }
  assert.ok(failure, "some seed should run out");
  assert.equal(failure.column, "n");
  assert.match(failure.message, /Could not find a new value for n after 100 tries/);
});

test("capacity says how many different values a spec can give", () => {
  assert.equal(capacity({ kind: "integer", min: 1, max: 10 }), 10);
  assert.equal(capacity({ kind: "enum", values: ["a", "b", "a"] }), 2);
  assert.equal(capacity({ kind: "date", from: "2026-01-01", to: "2026-01-10" }), 10);
  assert.equal(capacity({ kind: "decimal", min: 0, max: 1, scale: 2 }), 101);
  assert.equal(capacity({ kind: "constant", value: "x" }), 1);
  assert.equal(capacity({ kind: "uuid" }), Infinity);
});

// ---- Guessing from the type and the name ---------------------------------------------------

test("a generator is guessed for ten typical column names", () => {
  const kind = (name: string, type: string, extra: Partial<PlanColumn> = {}, c = ctx()) =>
    guessSpec(col(name, type, extra), c).kind;
  assert.equal(kind("email", "text"), "email");
  assert.equal(kind("customer_email", "varchar"), "email");
  assert.equal(kind("first_name", "text"), "firstName");
  assert.equal(kind("last_name", "text"), "lastName");
  assert.equal(kind("name", "text"), "fullName");
  assert.equal(kind("phone", "text"), "phone");
  assert.equal(kind("city", "text"), "city");
  assert.equal(kind("company", "text"), "company");
  assert.equal(kind("website", "text"), "url");
  assert.equal(kind("description", "text"), "lorem");
  assert.equal(kind("sku", "text"), "code");
  assert.equal(kind("price", "numeric", { numericPrecision: 12, numericScale: 2 }), "decimal");
  assert.equal(kind("created_at", "timestamptz"), "timestamp");
  assert.equal(kind("born_on", "date"), "date");
  assert.equal(kind("is_active", "bool"), "boolean");
  assert.equal(kind("qty", "int4"), "integer");
  assert.equal(kind("id", "int8", {}, ctx({ unique: true })), "sequence");
  assert.equal(kind("meta", "jsonb"), "json");
  assert.equal(kind("session", "uuid"), "uuid");
  assert.equal(kind("ip", "inet"), "ip");
  // Names that only contain a keyword are not guessed from it.
  assert.equal(kind("account_id", "int4"), "integer");
  assert.notEqual(kind("stage", "text"), "lorem" + "x");
  assert.deepEqual(guessSpec(col("stage", "text"), ctx()), {
    kind: "lorem",
    minWords: 1,
    maxWords: 3,
  });
  assert.deepEqual(guessSpec(col("file_name", "text"), ctx()), {
    kind: "lorem",
    minWords: 1,
    maxWords: 3,
  });
});

test("the server fills identity, generated and sequence columns", () => {
  assert.equal(guessSpec(col("id", "int8", { identity: "always" }), ctx()).kind, "skip");
  assert.equal(guessSpec(col("id", "int4", { identity: "byDefault" }), ctx()).kind, "skip");
  assert.equal(guessSpec(col("d", "int4", { generated: true }), ctx()).kind, "skip");
  assert.equal(
    guessSpec(col("n", "int4", { defaultValue: "nextval('s'::regclass)" }), ctx()).kind,
    "skip",
  );
  // Another default is not a reason to leave a column empty.
  assert.equal(
    guessSpec(col("created_at", "timestamptz", { defaultValue: "now()" }), ctx()).kind,
    "timestamp",
  );
});

test("enums, arrays and types without a generator", () => {
  assert.deepEqual(guessSpec(col("status", "user_status", { enumLabels: ["a", "b"] }), ctx()), {
    kind: "enum",
    values: ["a", "b"],
  });
  assert.deepEqual(guessSpec(col("moods", "mood", { isArray: true, enumLabels: ["a"] }), ctx()), {
    kind: "array",
    element: { kind: "enum", values: ["a"] },
    min: 0,
    max: 3,
  });
  assert.equal(guessSpec(col("blob", "bytea", { nullable: true }), ctx()).kind, "null");
  assert.equal(guessSpec(col("blob", "bytea", { defaultValue: "''::bytea" }), ctx()).kind, "skip");
  assert.equal(guessSpec(col("blob", "bytea"), ctx()).kind, "unsupported");
});

test("checks narrow the guess: a bound, a list, the room of a numeric", () => {
  const bound = (kind: "min" | "max", value: string, inclusive: boolean) => ({
    kind,
    column: "x",
    value,
    text: false,
    inclusive,
  });
  // qty > 0 → from 1
  const above = guessSpec(col("x", "int4"), ctx({ rules: [bound("min", "0", false)] }));
  assert.deepEqual(above, { kind: "integer", min: 1, max: 1000 });
  // 0 <= x <= 100
  const range = guessSpec(
    col("x", "int4"),
    ctx({ rules: [bound("min", "0", true), bound("max", "100", true)] }),
  );
  assert.deepEqual(range, { kind: "integer", min: 0, max: 100 });
  // A smallint never leaves its type.
  const small = guessSpec(col("x", "int2"), ctx({ rules: [bound("min", "40000", true)] }));
  assert.ok(small.kind === "integer" && small.max <= 32_767);
  // x IN ('a', 'b') beats the guess from the name
  const listed = guessSpec(
    col("email", "text"),
    ctx({ rules: [{ kind: "oneOf", column: "email", values: ["a", "b"], text: true }] }),
  );
  assert.deepEqual(listed, { kind: "enum", values: ["a", "b"] });
  // numeric(5,2) can't hold more than 999.99
  const room = guessSpec(col("price", "numeric", { numericPrecision: 5, numericScale: 2 }), ctx());
  assert.ok(room.kind === "decimal" && room.max <= 999.99 && room.scale === 2);
  // dates: a text bound on a date column
  const born = guessSpec(
    col("born", "date"),
    ctx({
      rules: [{ kind: "min", column: "born", value: "2000-01-01", text: true, inclusive: true }],
    }),
  );
  assert.ok(born.kind === "date" && born.from >= "2000-01-01");
});

test("dates are guessed around the given day, so the same day gives the same guess", () => {
  const a = guessSpec(col("created_at", "timestamptz"), ctx());
  assert.deepEqual(a, guessSpec(col("created_at", "timestamptz"), ctx()));
  assert.ok(a.kind === "timestamp" && a.to.startsWith("2026-06-15") && a.zone);
  const later = guessSpec(col("expires_at", "timestamp"), ctx());
  assert.ok(
    later.kind === "timestamp" &&
      later.from.startsWith("2026-06-15") &&
      later.to.startsWith("2027-06"),
  );
  const born = guessSpec(col("birth_date", "date"), ctx());
  assert.ok(born.kind === "date" && born.to <= "2008-06-16");
});

// ---- A whole table ---------------------------------------------------------------------------

const ORDER_ITEMS: GeneratorPlan = {
  schema: "public",
  table: "order_items",
  columns: [
    col("order_id", "int8"),
    col("line_no", "int2"),
    col("product_sku", "text"),
    col("qty", "int4"),
    col("unit_price", "numeric", { numericPrecision: 12, numericScale: 2 }),
    col("note", "text", { nullable: true }),
  ],
  uniqueSets: [
    { name: "order_items_pkey", columns: ["order_id", "line_no"], primary: true, partial: false },
  ],
  checks: [
    {
      name: "order_items_qty_check",
      definition: "CHECK ((qty > 0))",
      columns: ["qty"],
      rules: [{ kind: "min", column: "qty", value: "0", text: false, inclusive: false }],
      understood: true,
    },
    { name: "odd", definition: "CHECK (f(x))", columns: ["x"], rules: [], understood: false },
  ],
  foreignKeys: [
    {
      name: "order_items_order_id_fkey",
      columns: ["order_id"],
      targetSchema: "public",
      targetTable: "orders",
      targetColumns: ["id"],
      selfReference: false,
      parentKeys: Array.from({ length: 1000 }, (_, i) => [String(i + 1)]),
      parentsEmpty: false,
      moreParents: false,
      problem: null,
    },
  ],
};

test("a whole table is guessed and generated: parents, a composite key, a check", () => {
  const guess = guessPlan(ORDER_ITEMS, NOW);
  assert.deepEqual(guess.order, [
    "order_id",
    "line_no",
    "product_sku",
    "qty",
    "unit_price",
    "note",
  ]);
  assert.deepEqual(
    guess.parents.map((p) => p.columns),
    [["order_id"]],
  );
  assert.ok(!guess.choices.some((c) => c.column === "order_id"));
  assert.deepEqual(guess.notes, [
    "The check odd can't be read, so some generated rows may be refused.",
  ]);

  const rows = new RowGenerator({
    seed: 3,
    rowCount: 10_000,
    order: guess.order,
    columns: guess.choices,
    parents: guess.parents,
    unique: guess.unique,
  }).take(10_000);

  const at = (name: string) => guess.order.indexOf(name);
  for (const row of rows) {
    assert.ok(Number(row[at("order_id")]) >= 1 && Number(row[at("order_id")]) <= 1000);
    assert.ok(Number(row[at("qty")]) >= 1, "qty > 0");
    assert.match(row[at("unit_price")] as string, /^\d{1,10}\.\d{2}$/);
    assert.ok(row[at("line_no")] !== null && row[at("order_id")] !== null);
  }
  // The composite primary key never repeats, though order_id alone repeats a lot.
  assert.equal(new Set(rows.map((r) => `${r[0]}/${r[1]}`)).size, 10_000);
  assert.ok(new Set(rows.map((r) => r[0])).size < 10_000);
  assert.ok(rows.some((r) => r[at("note")] === null));
});

test("a parent table without rows stops a required key and nulls an optional one", () => {
  const empty = (nullable: boolean) => {
    const plan: GeneratorPlan = {
      ...ORDER_ITEMS,
      columns: ORDER_ITEMS.columns.map((c) => (c.name === "order_id" ? { ...c, nullable } : c)),
      uniqueSets: [],
      foreignKeys: [
        {
          ...(ORDER_ITEMS.foreignKeys[0] as GeneratorPlan["foreignKeys"][number]),
          parentKeys: [],
          parentsEmpty: true,
        },
      ],
    };
    const guess = guessPlan(plan, NOW);
    return {
      guess,
      make: () =>
        new RowGenerator({
          seed: 1,
          rowCount: 5,
          order: guess.order,
          columns: guess.choices,
          parents: guess.parents,
          unique: guess.unique,
        }),
    };
  };
  const required = empty(false);
  assert.match(
    required.guess.notes.join("\n"),
    /orders has no rows, so order_id has nothing to point at/,
  );
  assert.throws(required.make, /orders has no rows for order_id to point at/);
  const optional = empty(true);
  assert.match(optional.guess.notes.join("\n"), /order_id will be NULL/);
  assert.ok(
    optional
      .make()
      .take(5)
      .every((r) => r[0] === null),
  );
});

test("a composite foreign key points at one whole parent row", () => {
  const generator = new RowGenerator({
    seed: 1,
    rowCount: 200,
    order: ["country", "region", "n"],
    columns: [choice("n", { kind: "integer", min: 1, max: 3 })],
    parents: [
      {
        name: "fk",
        table: "public.regions",
        columns: ["country", "region"],
        keys: [
          ["TH", "BKK"],
          ["KH", "PNH"],
        ],
        nullRate: 0,
        nullable: false,
      },
    ],
    unique: [],
  });
  const pairs = new Set(generator.take(200).map((r) => `${r[0]}/${r[1]}`));
  assert.deepEqual([...pairs].sort(), ["KH/PNH", "TH/BKK"]);
});
