import assert from "node:assert/strict";
import { test } from "node:test";

import type { ColorTag, ConnectionConfig, DbObject } from "../../bindings.ts";
import type { Bookmark } from "../bookmarks/bookmark.ts";
import { buildExplorer, environments, type ExplorerInput } from "./explorerRows.ts";

const connection = (
  id: string,
  group: string | null = null,
  color: ColorTag = "none",
): ConnectionConfig => ({
  id,
  name: id,
  host: "localhost",
  port: 5432,
  user: "me",
  database: "shop",
  sslMode: "disable",
  color,
  group,
  safeMode: "off",
  hasPassword: false,
});
const object = (name: string, kind: DbObject["kind"] = "table", oid = 1): DbObject => ({
  oid,
  schema: "public",
  name,
  kind,
  rowEstimate: null,
  detail: null,
});

const base: ExplorerInput = {
  connections: [
    connection("api", "Prod", "red"),
    connection("local", "dev", "green"),
    connection("scratch"),
  ],
  activeId: null,
  front: null,
  query: "",
  closed: new Set(),
};
const front: NonNullable<ExplorerInput["front"]> = {
  database: "shop",
  databaseCount: 3,
  schemas: ["public", "sales"],
  schema: "public",
  objects: [object("orders"), object("customers", "table", 2), object("next_id", "sequence", 3)],
  bookmarks: [],
  note: null,
};
const names = (input: ExplorerInput) =>
  buildExplorer(input).map((row) => ("key" in row ? row.key : ""));

test("groups connections by environment, those without one last", () => {
  assert.deepEqual(
    environments(base.connections).map((e) => [e.label, e.color, e.items.length]),
    [
      ["DEV", "green", 1],
      ["PROD", "red", 1],
      ["Other", "none", 1],
    ],
  );
  assert.equal(environments([connection("a")])[0]?.label, "Connections");
});

test("an environment takes the color of its most careful connection", () => {
  const mixed = [connection("a", "work", "green"), connection("b", "Work", "red")];
  assert.deepEqual(
    environments(mixed).map((e) => [e.label, e.color]),
    [["WORK", "red"]],
  );
});

test("the front connection opens to its database, schemas and objects", () => {
  assert.deepEqual(names({ ...base, activeId: "local", front }), [
    "env:DEV",
    "conn:local",
    "database",
    "schema:public",
    "group:tables",
    "table:2",
    "table:1",
    "group:sequences",
    "sequence:3",
    "schema:sales",
    "env:PROD",
    "conn:api",
    "env:Other",
    "conn:scratch",
  ]);
});

test("closed rows hide what is under them", () => {
  const closed = new Set(["env:PROD", "group:tables"]);
  const rows = names({ ...base, activeId: "local", front, closed });
  assert.ok(!rows.includes("conn:api"));
  assert.ok(rows.includes("group:tables") && !rows.includes("table:1"));
  assert.deepEqual(
    names({ ...base, activeId: "local", front, closed: new Set(["conn:local"]) }).slice(0, 2),
    ["env:DEV", "conn:local"],
  );
});

test("a query finds objects and connections, also inside closed rows", () => {
  const closed = new Set(["env:DEV", "conn:local", "group:tables"]);
  assert.deepEqual(names({ ...base, activeId: "local", front, closed, query: "orders" }), [
    "env:DEV",
    "conn:local",
    "group:tables",
    "table:1",
  ]);
  assert.deepEqual(names({ ...base, activeId: "local", front, query: "scratch" }), [
    "env:Other",
    "conn:scratch",
  ]);
  assert.deepEqual(names({ ...base, query: "zzz" }), []);
});

test("says that a schema is loading, failed or empty", () => {
  const note = { text: "Loading…", failed: false };
  const loading = buildExplorer({ ...base, activeId: "local", front: { ...front, note } });
  assert.ok(loading.some((row) => row.type === "note" && row.text === "Loading…"));
  const empty = buildExplorer({ ...base, activeId: "local", front: { ...front, objects: [] } });
  assert.ok(empty.some((row) => row.type === "note" && /empty/.test(row.text)));
});

const bookmark = (id: string, name: string, table: string, schema = "public"): Bookmark => ({
  id,
  name,
  schema,
  table,
  objectKind: "table",
  filter: { filters: [], rawWhere: null },
  sort: [],
  layout: { order: [], hidden: [], widths: {}, pinned: [], named: [] },
  shown: [],
});

test("bookmarks are under their table, and found by their own name", () => {
  const input = {
    ...base,
    activeId: "local",
    front: {
      ...front,
      bookmarks: [
        bookmark("b1", "Unpaid", "orders"),
        bookmark("b2", "Elsewhere", "orders", "sales"),
        bookmark("b3", "Of a table that is gone", "old"),
      ],
    },
  };
  const all = names(input);
  assert.equal(all[all.indexOf("bookmark:b1") - 1], "table:1");
  assert.ok(!all.includes("bookmark:b2"));
  assert.ok(!all.includes("bookmark:b3"));

  const found = buildExplorer({ ...input, query: "unpaid" });
  const last = found.at(-1);
  assert.ok(last?.type === "bookmark" && last.apart);
  assert.equal(last.bookmark.id, "b1");
  // A table that is found doesn't bring its bookmarks.
  assert.ok(!names({ ...input, query: "orders" }).includes("bookmark:b1"));
});
