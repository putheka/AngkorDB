/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_APPEARANCE } from "../appearance/prefs.ts";
import { DEFAULT_PREFS } from "../query/prefs.ts";
import { findSettings, readTarget, SECTIONS, SETTINGS } from "./catalog.ts";
import { DEFAULT_GENERAL } from "./generalPrefs.ts";

const found = (query: string) => findSettings(query).map((s) => s.label);

test("everything that is stored is in the window, once", () => {
  const stored = [
    ...Object.keys(DEFAULT_GENERAL).map((key) => `general.${key}`),
    ...Object.keys(DEFAULT_APPEARANCE).map((key) => `appearance.${key}`),
    ...Object.keys(DEFAULT_PREFS).map((key) => `editor.${key}`),
  ];
  const listed = SETTINGS.map((s) => s.id).filter((id) => id.includes("."));
  assert.deepEqual([...listed].sort(), stored.sort());
});

test("names are clear on their own, without their section", () => {
  assert.equal(new Set(SETTINGS.map((s) => s.label)).size, SETTINGS.length);
});

test("other words find a setting too", () => {
  assert.deepEqual(found("dark"), ["Appearance"]);
  assert.ok(found("theme").includes("Appearance") && found("theme").includes("SQL colors"));
  assert.deepEqual(found("row height"), ["Density"]);
  assert.deepEqual(found("  UTC "), ["Time zone"]);
  assert.deepEqual(found("pg_dump"), ["pg_dump and pg_restore"]);
  assert.deepEqual(found("docker"), ["Look for servers on this Mac"]);
  assert.deepEqual(found("grid font"), ["Grid font", "Grid font size"]);
});

test("words count from their start, and all of them have to fit", () => {
  assert.deepEqual(found("ark"), []);
  assert.deepEqual(found("dark vim"), []);
  assert.deepEqual(found(""), []);
  assert.ok(!found("light").includes("SQL colors"));
});

test("the window can be asked for a setting or a section", () => {
  assert.deepEqual(readTarget("editor.vim"), { section: "editor", id: "editor.vim" });
  assert.deepEqual(readTarget("look"), { section: "look", id: null });
  assert.equal(readTarget("nothing"), null);
  assert.equal(readTarget(null), null);
  assert.equal(SECTIONS.length, 6);
});
