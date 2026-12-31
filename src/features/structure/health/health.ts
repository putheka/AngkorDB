/** What is wrong with a table, from what Postgres counted about it. Pure (unit-tested in Node). */
import type { TableHealth, TableInfo } from "../../../bindings.ts";
import { formatBytes, formatCompact } from "../../../lib/format.ts";
import { formatAgo } from "../../query/history/historyText.ts";

export interface HealthProblem {
  id: string;
  text: string;
  /** The one thing that helps. `null`: someone else has to do it. */
  fix: { kind: "analyze" } | { kind: "vacuum" } | { kind: "dropIndex"; index: string } | null;
}

const DAY = 86_400_000;
/** Shorter than this, an index may simply not have had its turn: a report runs once a week. */
const LONG_ENOUGH = 7 * DAY;
/** An unused index smaller than this is not worth a word. */
const BIG_INDEX = 1024 * 1024;
/** A table that is hardly read says nothing about its indexes. */
const ENOUGH_READS = 100;
const MANY_CHANGES = 1000;
const MANY_DEAD = 10_000;
const LARGE_PART = 0.2;
/** Indexes that get a line of their own. */
const TOLD = 3;

export const dayOf = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

/** `since Dec 3, 2026`; the counters of a server that never reset them have no date. */
export const countedSince = ({ countingSince }: Pick<TableHealth, "countingSince">) =>
  countingSince === null ? "since PostgreSQL started counting" : `since ${dayOf(countingSince)}`;

export function findHealthProblems(
  health: TableHealth,
  indexes: readonly { name: string; sizeBytes: number | null; valid: boolean }[],
  now: number,
): HealthProblem[] {
  const problems: HealthProblem[] = [];
  const analyze = (id: string, text: string) =>
    problems.push(
      health.canAnalyze
        ? { id, text, fix: { kind: "analyze" } }
        : { id, text: `${text} Only its owner can run ANALYZE.`, fix: null },
    );
  // A decimal of Rust may be null in the types; these never are.
  const liveRows = health.liveRows ?? 0;
  const deadRows = health.deadRows ?? 0;
  const changed = health.changedSinceAnalyze ?? 0;
  if (health.neverAnalyzed && liveRows + changed > 0) {
    analyze("never-analyzed", "Never analyzed, so PostgreSQL guesses how to read it.");
  } else if (changed >= MANY_CHANGES && changed > liveRows * LARGE_PART) {
    const when = health.analyzedAt === null ? "" : ` (${formatAgo(health.analyzedAt, now)})`;
    analyze("stale", `${formatCompact(changed)} rows changed since the last ANALYZE${when}.`);
  }
  if (deadRows >= MANY_DEAD && deadRows > (liveRows + deadRows) * LARGE_PART) {
    problems.push({
      id: "dead",
      text: `${formatCompact(deadRows)} dead rows take up space next to ${formatCompact(liveRows)} live ones.`,
      fix: { kind: "vacuum" },
    });
  }

  const longEnough = health.countingSince === null || now - health.countingSince >= LONG_ENOUGH;
  if (longEnough && (health.reads ?? 0) >= ENOUGH_READS) {
    const sizes = new Map(indexes.filter((i) => i.valid).map((i) => [i.name, i.sizeBytes]));
    const unused = health.indexes
      .filter((i) => !i.needed && i.scans === 0 && (sizes.get(i.name) ?? 0) >= BIG_INDEX)
      .sort((a, b) => (sizes.get(b.name) ?? 0) - (sizes.get(a.name) ?? 0));
    for (const { name } of unused.slice(0, TOLD)) {
      problems.push({
        id: `unused:${name}`,
        text: `${name} takes ${formatBytes(sizes.get(name) ?? 0)} and was not used ${countedSince(health)}.`,
        fix: { kind: "dropIndex", index: name },
      });
    }
    const more = unused.length - TOLD;
    if (more > 0) {
      problems.push({
        id: "unused-more",
        text: `${more} more large ${more === 1 ? "index was" : "indexes were"} not used.`,
        fix: null,
      });
    }
  }
  return problems;
}

export interface SizePart {
  name: string;
  bytes: number;
  /** Of the whole, 0 to 1. */
  share: number;
}

/** The parts of a table on disk. Together they are its total size. */
export function sizeParts(
  info: Pick<TableInfo, "tableBytes" | "toastBytes" | "indexBytes">,
): SizePart[] {
  const parts = [
    { name: "Table", bytes: Math.max(0, (info.tableBytes ?? 0) - (info.toastBytes ?? 0)) },
    { name: "Indexes", bytes: info.indexBytes ?? 0 },
    { name: "Long values (TOAST)", bytes: info.toastBytes ?? 0 },
  ].filter((p) => p.bytes > 0);
  const total = parts.reduce((sum, p) => sum + p.bytes, 0);
  return parts.map((p) => ({ ...p, share: p.bytes / total }));
}
