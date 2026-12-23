/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_RECENT,
  dropRecent,
  pushRecent,
  readRecents,
  type RecentNotebook,
} from "./notebookRecents.ts";

const entry = (path: string, at = "2026-12-23T08:00:00.000Z"): RecentNotebook => ({
  path,
  title: path,
  at,
});

test("the notebook used last comes first, once, and the list stops at ten", () => {
  let list: RecentNotebook[] = [];
  for (let i = 0; i < MAX_RECENT + 3; i++) list = pushRecent(list, entry(`/n/${i}`));
  assert.equal(list.length, MAX_RECENT);
  assert.equal(list[0]?.path, `/n/${MAX_RECENT + 2}`);
  // Opening an older one again moves it to the front instead of listing it twice.
  list = pushRecent(list, entry("/n/5", "2026-12-24T00:00:00.000Z"));
  assert.equal(list[0]?.path, "/n/5");
  assert.equal(list[0]?.at, "2026-12-24T00:00:00.000Z");
  assert.equal(list.filter((r) => r.path === "/n/5").length, 1);
  assert.equal(list.length, MAX_RECENT);
});

test("a notebook that is gone can be dropped", () => {
  const list = [entry("/a"), entry("/b")];
  assert.deepEqual(
    dropRecent(list, "/a").map((r) => r.path),
    ["/b"],
  );
  assert.deepEqual(dropRecent(list, "/zzz"), list);
});

test("whatever is in storage is reduced to valid entries", () => {
  assert.deepEqual(readRecents(undefined), []);
  assert.deepEqual(readRecents({ list: [] }), []);
  const read = readRecents([
    entry("/a"),
    { path: "/a", title: "again" },
    { path: "", title: "empty path" },
    { path: 3 },
    null,
    "text",
    { path: "/b" },
    { path: "/c", title: "", at: 5 },
  ]);
  assert.deepEqual(
    read.map((r) => r.path),
    ["/a", "/b", "/c"],
  );
  assert.equal(read[1]?.title, "/b", "a missing title falls back to the path");
  assert.equal(read[2]?.at, "");
});
