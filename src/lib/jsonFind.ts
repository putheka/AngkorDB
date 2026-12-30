/**
 * Looking around in a JSON document: find text in it, write the Postgres path of a value, and
 * how deep to open it. Pure (unit-tested in Node); numbers stay the text they were written as.
 */
import { childCount, type JsonNode, type JsonPath } from "./json.ts";
import { literal } from "./literal.ts";
import { quoteIdent } from "./sql.ts";

/** More matches than this are counted as "1,000+": nobody steps through them. */
export const MOST_MATCHES = 1000;

export interface JsonMatch {
  path: JsonPath;
  part: "key" | "value";
}

/** The text of a value that holds no others: a string without its quotes, a number as written. */
export function scalarText(node: JsonNode): string | null {
  switch (node.type) {
    case "string":
      return node.value;
    case "number":
      return node.raw;
    case "boolean":
      return String(node.value);
    case "null":
      return "null";
    default:
      return null;
  }
}

/** Every key and value with `query` in it, from top to bottom; `more` when there were too many. */
export function findInJson(
  root: JsonNode,
  query: string,
  most = MOST_MATCHES,
): { matches: JsonMatch[]; more: boolean } {
  const needle = query.trim().toLowerCase();
  const matches: JsonMatch[] = [];
  let more = false;
  if (needle === "") return { matches, more };
  const has = (text: string) => text.toLowerCase().includes(needle);
  const add = (path: JsonPath, part: JsonMatch["part"]) => {
    if (matches.length < most) matches.push({ path: [...path], part });
    else more = true;
  };
  // One list of steps for the whole walk; only a match takes a copy.
  const path: number[] = [];
  const walk = (node: JsonNode) => {
    if (node.type !== "object" && node.type !== "array") {
      if (has(scalarText(node) ?? "")) add(path, "value");
      return;
    }
    const count = childCount(node);
    for (let i = 0; i < count && !more; i++) {
      path.push(i);
      if (node.type === "object") {
        const entry = node.entries[i];
        if (entry) {
          if (has(entry.key)) add(path, "key");
          walk(entry.value);
        }
      } else {
        const item = node.items[i];
        if (item) walk(item);
      }
      path.pop();
    }
  };
  walk(root);
  return { matches, more };
}

/** The keys and indexes on the way to `path`: the same place in the document of another row. */
export function namesAlong(root: JsonNode, path: JsonPath): (string | number)[] {
  const names: (string | number)[] = [];
  let node: JsonNode | undefined = root;
  for (const step of path) {
    if (node?.type === "object") {
      const entry: { key: string; value: JsonNode } | undefined = node.entries[step];
      if (!entry) break;
      names.push(entry.key);
      node = entry.value;
    } else if (node?.type === "array") {
      names.push(step);
      node = node.items[step];
    } else break;
  }
  return names;
}

const nodeAt = (root: JsonNode, path: JsonPath): JsonNode | undefined => {
  let node: JsonNode | undefined = root;
  for (const step of path) {
    if (node?.type === "object") node = node.entries[step]?.value;
    else node = node?.type === "array" ? node.items[step] : undefined;
  }
  return node;
};

const step = (name: string | number) => (typeof name === "number" ? String(name) : literal(name));

/**
 * `profile->'address'->>'city'`: what to write in a query for the value at `path`. A value that
 * holds others stays JSON (`->`), any other comes out as text (`->>`).
 */
export function postgresPath(column: string, root: JsonNode, path: JsonPath): string {
  const names = namesAlong(root, path);
  const last = names.pop();
  const scalar = scalarText(nodeAt(root, path) ?? root) !== null;
  const start = quoteIdent(column);
  if (last === undefined) return scalar ? `${start}#>>'{}'` : start;
  const way = names.map((name) => `->${step(name)}`).join("");
  return `${start}${way}${scalar ? "->>" : "->"}${step(last)}`;
}

/** The rows with this same value at this place; `null` for a value that holds others. */
export function sameValueWhere(column: string, root: JsonNode, path: JsonPath): string | null {
  const node = nodeAt(root, path);
  const text = node ? scalarText(node) : null;
  if (!node || text === null) return null;
  const at = postgresPath(column, root, path);
  // As text: a number compared as a number would fail on the row that has a word there.
  return node.type === "null" ? `${at} IS NULL` : `${at} = ${literal(text)}`;
}

/**
 * How many levels to open so that the lines still fit in `room`; the first one always is.
 * `page` is how many children a level shows at first, `extra` the lines each open one adds.
 */
export function depthThatFits(root: JsonNode, room: number, page: number, extra = 0): number {
  let level: JsonNode[] = [root];
  let lines = 1;
  for (let depth = 0; ; depth++) {
    const next: JsonNode[] = [];
    let adds = 0;
    for (const node of level) {
      if (node.type !== "object" && node.type !== "array") continue;
      adds += Math.min(childCount(node), page) + extra;
      if (depth > 0 && lines + adds > room) return depth;
      const children = node.type === "object" ? node.entries.map((e) => e.value) : node.items;
      for (const child of children.slice(0, page)) if (childCount(child) > 0) next.push(child);
    }
    lines += adds;
    if (next.length === 0) return depth + 1;
    level = next;
  }
}
