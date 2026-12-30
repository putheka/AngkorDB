/**
 * The order of the process list (ANG-218): waiting connections under the one that blocks them, and
 * every other row where it was, so that the numbers can refresh without the rows moving.
 */
import type { Backend } from "@/bindings";
import {
  type ActivityFilter,
  compareBackends,
  lockTree,
  type LockNode,
  visibleBackends,
} from "./activity.ts";

export interface Entry {
  backend: Backend;
  /** How deep under the connections that block it. */
  depth: number;
  /** How many connections it holds up, directly or through others. */
  blocks: number;
  /** It is not there any more; its row stays while the pointer is on the list. */
  gone: boolean;
}

function flatten(nodes: readonly LockNode[], depth: number, wanted: ReadonlySet<number>): Entry[] {
  return nodes.flatMap(({ backend, waiting, waiters }) => {
    const shown = wanted.has(backend.pid);
    return [
      ...(shown ? [{ backend, depth, blocks: waiting, gone: false }] : []),
      ...flatten(waiters, shown ? depth + 1 : depth, wanted),
    ];
  });
}

/**
 * The rows to draw. `held` (the pointer is on the list): nothing moves. What is finished keeps its
 * row, what is new goes to the end, and a row stays even if the filter would now leave it out.
 */
export function arrange(
  rows: readonly Backend[],
  filter: ActivityFilter,
  before: readonly Entry[],
  held: boolean,
): Entry[] {
  const wanted = new Set(visibleBackends(rows, filter).map((b) => b.pid));
  const tree = flatten(lockTree(rows), 0, wanted);
  const inTree = new Set(tree.map((e) => e.backend.pid));
  const place = new Map(before.filter((e) => !e.gone).map((e, i) => [e.backend.pid, i]));
  const rest = rows
    .filter((b) => wanted.has(b.pid) && !inTree.has(b.pid))
    .sort(
      (a, b) =>
        (place.get(a.pid) ?? before.length) - (place.get(b.pid) ?? before.length) ||
        compareBackends(a, b),
    )
    .map((backend) => ({ backend, depth: 0, blocks: 0, gone: false }));
  const sorted = [...tree, ...rest];
  if (!held) return sorted;

  const now = new Map(rows.map((b) => [b.pid, b]));
  const blocks = new Map(tree.map((e) => [e.backend.pid, e.blocks]));
  const kept = before.map((entry): Entry => {
    const backend = now.get(entry.backend.pid);
    if (!backend) return { ...entry, blocks: 0, gone: true };
    return { backend, depth: entry.depth, blocks: blocks.get(backend.pid) ?? 0, gone: false };
  });
  const known = new Set(before.map((e) => e.backend.pid));
  const added = sorted.filter((e) => !known.has(e.backend.pid)).map((e) => ({ ...e, depth: 0 }));
  return [...kept, ...added];
}
