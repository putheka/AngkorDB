/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ConstraintInfo, IndexInfo, StructureColumn } from "../../bindings.ts";
import { columnUses } from "./columnUses.ts";
import { sectionAt, type SectionTop } from "./sectionAt.ts";

const column = (name: string): StructureColumn => ({
  position: 1,
  name,
  typeName: "text",
  nullable: true,
  defaultValue: null,
  identity: null,
  generated: null,
  collation: null,
  comment: null,
  isPrimaryKey: false,
  foreignKeys: [],
});
const index = (name: string, columns: string[], more: Partial<IndexInfo> = {}): IndexInfo => ({
  name,
  definition: "",
  columns,
  method: "btree",
  unique: false,
  primary: false,
  valid: true,
  partial: false,
  sizeBytes: null,
  constraint: null,
  comment: null,
  ...more,
});
const check: ConstraintInfo = {
  name: "total_positive",
  kind: "check",
  definition: "CHECK ((total > 0))",
  columns: ["total"],
  references: null,
  deferrable: false,
  initiallyDeferred: false,
  validated: true,
  comment: null,
};

test("a column knows the indexes and checks it is in", () => {
  const uses = columnUses({
    columns: [column("id"), column("email"), column("Order Id"), column("total")],
    indexes: [
      index("pkey", ["id"], { primary: true, unique: true }),
      index("email_key", ["email"], { unique: true }),
      index("pair", ["email", '"Order Id"'], { unique: true }),
      index("lower_idx", ["lower(email)"]),
      index("open_idx", ["total"], { unique: true, partial: true }),
    ],
    constraints: [check, { ...check, kind: "primaryKey", columns: ["id"] }],
  });
  assert.deepEqual(uses.get("id"), { unique: false, indexes: [], checks: [] });
  assert.deepEqual(uses.get("email"), {
    unique: true,
    indexes: ["email_key", "pair, column 1 of 2"],
    checks: [],
  });
  // Unique only together with another column, so not unique by itself.
  assert.deepEqual(uses.get("Order Id"), {
    unique: false,
    indexes: ["pair, column 2 of 2"],
    checks: [],
  });
  assert.deepEqual(uses.get("total"), {
    unique: false,
    indexes: ["open_idx, some rows only"],
    checks: ["total_positive: CHECK ((total > 0))"],
  });
});

test("the section being read is the last one that reached the top", () => {
  const tops: SectionTop[] = [
    { id: "info", top: 0 },
    { id: "columns", top: 60 },
    { id: "indexes", top: 900 },
    { id: "ddl", top: 1000 },
  ];
  const at = (top: number) => sectionAt(tops, { top, view: 400, page: 1300 });
  assert.equal(at(0), "info");
  assert.equal(at(59), "columns");
  assert.equal(at(500), "columns");
  // At the end the last one is read, though it can't reach the top.
  assert.equal(at(900), "ddl");
  // Everything fits: nothing scrolls, so it is the first.
  assert.equal(sectionAt(tops, { top: 0, view: 1300, page: 1300 }), "info");
  assert.equal(sectionAt([], { top: 0, view: 1, page: 1 }), null);
});
