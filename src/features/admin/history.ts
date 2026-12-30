/** The numbers above the process list, now and over the last five minutes. */
import type { Activity } from "@/bindings";

export const HISTORY_MS = 5 * 60_000;
/** A longer pause than this (the tab or window was away) is a gap in the line, not a slope. */
const GAP_MS = 10_000;

export interface Reading {
  at: number;
  connections: number;
  maxConnections: number;
  /** Seconds the longest running query has taken, `null` when nothing runs. */
  longest: number | null;
  /** Since the statistics of the server were reset, see `Activity`. */
  hit: number;
  read: number;
}

export interface Point {
  at: number;
  value: number | null;
}

export function readingOf(activity: Activity, at: number): Reading {
  const running = activity.backends
    .filter((b) => !b.isSelf && b.state === "active" && b.stateSecs !== null)
    .map((b) => b.stateSecs ?? 0);
  return {
    at,
    connections: activity.backends.length,
    maxConnections: activity.maxConnections,
    longest: running.length > 0 ? Math.max(0, ...running) : null,
    hit: activity.blocksHit ?? 0,
    read: activity.blocksRead ?? 0,
  };
}

export function withReading(history: readonly Reading[], next: Reading): Reading[] {
  return [...history.filter((r) => r.at < next.at && r.at >= next.at - HISTORY_MS), next];
}

/** The blocks between two readings; nothing when the statistics were reset in between. */
function between(a: Reading, b: Reading): { hit: number; all: number } {
  const hit = b.hit - a.hit;
  const read = b.read - a.read;
  return hit < 0 || read < 0 ? { hit: 0, all: 0 } : { hit, all: hit + read };
}

/** The share of blocks found in the cache (0 to 1) from one reading to the next. */
export function cacheHits(history: readonly Reading[]): Point[] {
  return history.slice(1).map((reading, i) => {
    const { hit, all } = between(history[i] as Reading, reading);
    return { at: reading.at, value: all > 0 ? hit / all : null };
  });
}

/** The same over everything remembered; with one reading only, since the server's last reset. */
export function overallCacheHits(history: readonly Reading[]): number | null {
  let hit = 0;
  let all = 0;
  history.slice(1).forEach((reading, i) => {
    const step = between(history[i] as Reading, reading);
    hit += step.hit;
    all += step.all;
  });
  if (all > 0) return hit / all;
  const last = history.at(-1);
  const total = last ? last.hit + last.read : 0;
  return last && total > 0 ? last.hit / total : null;
}

/** Where a point is drawn, both in percent: the right edge is now, the bottom is 0. */
export function spot(point: { at: number; value: number }, now: number, max: number) {
  return {
    x: 100 - ((now - point.at) / HISTORY_MS) * 100,
    y: 100 - (max > 0 ? Math.min(1, point.value / max) : 0) * 100,
  };
}

/** The lines to draw, as `points` of a polyline: a new one starts after every gap. */
export function linesOf(points: readonly Point[], now: number, max: number): string[] {
  const lines: string[][] = [];
  let last: number | null = null;
  for (const { at, value } of points) {
    if (value === null) {
      last = null;
      continue;
    }
    if (last === null || at - last > GAP_MS) lines.push([]);
    const { x, y } = spot({ at, value }, now, max);
    lines.at(-1)?.push(`${x.toFixed(2)},${y.toFixed(2)}`);
    last = at;
  }
  return lines.map((line) => line.join(" "));
}
