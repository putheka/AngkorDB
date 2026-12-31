/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ObjectKind } from "../../bindings.ts";
import { actionsFor } from "./objectActions.ts";

const ids = (kind: ObjectKind, writable = true) =>
  actionsFor({ kind }, { writable, pinned: false }).map((a) => a.id);

const KINDS: ObjectKind[] = [
  "table",
  "partitionedTable",
  "foreignTable",
  "view",
  "materializedView",
  "function",
  "procedure",
  "sequence",
  "enumType",
];

test("a table can do everything a table can", () => {
  assert.deepEqual(ids("table"), [
    "open",
    "pin",
    "structure",
    "diagram",
    "query",
    "compare",
    "copyName",
    "copyFullName",
    "export",
    "import",
    "generate",
    "rename",
    "truncate",
    "drop",
  ]);
});

test("a read-only connection is not offered what writes", () => {
  const writes = ["refresh", "import", "generate", "rename", "truncate", "drop"];
  for (const kind of KINDS) {
    const offered = ids(kind, false);
    assert.deepEqual(
      offered.filter((id) => writes.includes(id)),
      [],
      kind,
    );
    assert.ok(offered.includes("copyName"), kind);
  }
});

test("each kind has what only it has", () => {
  assert.ok(ids("materializedView").includes("refresh"));
  assert.ok(!ids("view").includes("refresh"));
  assert.ok(!ids("view").includes("truncate"));
  assert.deepEqual(ids("function"), ["query", "definition", "copyName", "copyFullName"]);
  assert.deepEqual(ids("sequence"), ["query", "details", "copyName", "copyFullName"]);
});

test("no action is there twice, and only Drop is marked as dangerous", () => {
  for (const kind of KINDS) {
    const items = actionsFor({ kind }, { writable: true, pinned: true });
    assert.equal(new Set(items.map((i) => i.id)).size, items.length, kind);
    assert.deepEqual(
      items.filter((i) => i.destructive).map((i) => i.id),
      items.some((i) => i.id === "drop") ? ["drop"] : [],
    );
  }
  const [, pin] = actionsFor({ kind: "table" }, { writable: true, pinned: true });
  assert.equal(pin?.label, "Unpin from the explorer");
});
