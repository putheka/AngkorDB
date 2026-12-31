/// <reference types="node" />
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const here = new URL("./", import.meta.url);
const read = (folder: URL, end: string) => readdirSync(folder).filter((f) => f.endsWith(end));

test("every control in components/ui is in the gallery", () => {
  const page = read(here, ".tsx")
    .map((file) => readFileSync(new URL(file, here), "utf8"))
    .join("\n");
  const missing = read(new URL("../../components/ui/", import.meta.url), ".tsx")
    .map((file) => file.replace(/\.tsx$/, ""))
    .filter((name) => !page.includes(`"@/components/ui/${name}"`));
  assert.deepEqual(missing, []);
});
