/** What the process list shows: which rows, in what order, and who blocks whom. */
import type { Backend } from "@/bindings";
import { formatDuration } from "../../lib/format.ts";
import { cutText } from "../../lib/cutText.ts";

export interface ActivityFilter {
  /** Hide connections that are doing nothing (`idle`). One waiting inside a transaction stays. */
  hideIdle: boolean;
  /** Only connections that wait for a lock or hold others up. */
  onlyLocks?: boolean;
  text: string;
}

export const isIdle = (b: Backend) => b.state === "idle";
export const isInTransaction = (b: Backend) => (b.state ?? "").startsWith("idle in transaction");
export const isBlocked = (b: Backend) => b.blockedBy.length > 0;

const rank = (b: Backend) => (b.state === "active" ? 0 : isInTransaction(b) ? 1 : 2);

/** What is running first, the longest first; then open transactions; then the rest. */
export const compareBackends = (a: Backend, b: Backend) =>
  rank(a) - rank(b) || (b.stateSecs ?? 0) - (a.stateSecs ?? 0) || a.pid - b.pid;

/** The rows to draw: this app's own list connection left out, the longest waiters first. */
export function visibleBackends(rows: readonly Backend[], filter: ActivityFilter): Backend[] {
  const needle = filter.text.trim().toLowerCase();
  const blockers = new Set(rows.flatMap((b) => b.blockedBy));
  return (
    rows
      .filter((b) => !b.isSelf)
      // An idle connection can still hold others up, with an advisory lock.
      .filter((b) => !(filter.hideIdle && isIdle(b) && !blockers.has(b.pid)))
      .filter((b) => !filter.onlyLocks || isBlocked(b) || blockers.has(b.pid))
      .filter(
        (b) =>
          needle === "" ||
          [String(b.pid), b.user, b.application, b.database, b.client, b.state, b.query].some((v) =>
            v?.toLowerCase().includes(needle),
          ),
      )
      .sort(compareBackends)
  );
}

/** `850 ms`, `12 s`, `3 min 5 s`; `—` when the server did not say. */
export function formatSeconds(secs: number | null): string {
  return secs === null ? "—" : formatDuration(Math.max(0, secs) * 1000);
}

/** `Lock: ShareLock on public.orders`, `IO: DataFileRead`, or nothing. */
export function describeWait(b: Backend): string {
  if (b.lockWait) return `waits for ${b.lockWait}`;
  if (b.waitEventType && b.waitEvent) return `${b.waitEventType}: ${b.waitEvent}`;
  return "";
}

/** A connection that holds others up, and the ones queued behind it (which may hold up more). */
export interface LockNode {
  backend: Backend;
  /** Shown under this one: each waiting connection appears once, under the one it queues behind. */
  waiters: LockNode[];
  /** Every connection held up by it, directly or through others. */
  waiting: number;
}

/**
 * Who blocks whom. The roots are the connections that block someone and wait for nobody: ending
 * those frees the rest, so the one that frees the most comes first. A connection that waits for several is drawn once, under the one it
 * queues directly behind (the latest to start waiting); `waiting` counts it for all of them.
 */
export function lockTree(rows: readonly Backend[]): LockNode[] {
  const byPid = new Map(rows.map((b) => [b.pid, b]));
  const visible = (b: Backend) => b.blockedBy.filter((p) => byPid.has(p));
  const waitersOf = new Map<number, Backend[]>();
  const children = new Map<number, Backend[]>();
  for (const b of rows) {
    const blockers = visible(b);
    for (const blocker of blockers) {
      waitersOf.set(blocker, [...(waitersOf.get(blocker) ?? []), b]);
    }
    // Under a blocker that is itself waiting (it is in front of us in the queue), if there is one.
    const queued = blockers
      .map((p) => byPid.get(p))
      .filter((p): p is Backend => !!p && visible(p).length > 0)
      .sort((x, y) => (x.stateSecs ?? 0) - (y.stateSecs ?? 0) || x.pid - y.pid);
    const parent = queued[0]?.pid ?? blockers[0];
    if (parent !== undefined) children.set(parent, [...(children.get(parent) ?? []), b]);
  }

  const held = (pid: number): number => {
    const seen = new Set<number>([pid]);
    const walk = (p: number) => {
      for (const w of waitersOf.get(p) ?? []) {
        if (seen.has(w.pid)) continue;
        seen.add(w.pid);
        walk(w.pid);
      }
    };
    walk(pid);
    return seen.size - 1;
  };
  const build = (b: Backend, path: ReadonlySet<number>): LockNode => ({
    backend: b,
    waiting: held(b.pid),
    waiters: (children.get(b.pid) ?? [])
      .filter((w) => !path.has(w.pid)) // a deadlock is a loop: don't follow it round
      .sort((x, y) => (y.stateSecs ?? 0) - (x.stateSecs ?? 0) || x.pid - y.pid)
      .map((w) => build(w, new Set([...path, b.pid]))),
  });
  return rows
    .filter((b) => waitersOf.has(b.pid) && visible(b).length === 0)
    .map((b) => build(b, new Set()))
    .sort(
      (a, b) =>
        b.waiting - a.waiting ||
        (b.backend.transactionSecs ?? 0) - (a.backend.transactionSecs ?? 0) ||
        a.backend.pid - b.backend.pid,
    );
}

/** Connections that wait for something that is not in the list (a blocker the list can't show). */
export function orphanWaiters(rows: readonly Backend[]): Backend[] {
  const pids = new Set(rows.map((b) => b.pid));
  return rows.filter((b) => b.blockedBy.length > 0 && b.blockedBy.every((p) => !pids.has(p)));
}

/** `45 s`, `10 min`, `3 h 5 min`: as one would say it. */
export function roughly(secs: number): string {
  if (secs < 60) return `${Math.max(1, Math.floor(secs))} s`;
  const minutes = Math.floor(secs / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 > 0 ? ` ${minutes % 60} min` : ""}`;
}

/** What a connection that holds others up is doing, in one sentence. */
export function describeBlocker({ backend: b, waiting }: LockNode): string {
  const who = [b.user, b.application].filter(Boolean).join(", ");
  const time = b.stateSecs === null ? "" : ` for ${roughly(b.stateSecs)}`;
  const doing = isInTransaction(b)
    ? `has been idle in a transaction${time} and `
    : b.state === "active"
      ? `has been running a query${time} and `
      : b.state === "idle"
        ? `has been idle${time} and `
        : "";
  return `${b.pid}${who && ` (${who})`} ${doing}blocks ${waiting} ${waiting === 1 ? "other" : "others"}`;
}

/** The query on one line, cut to `max` characters, for a table cell. */
export function oneLine(query: string, max = 160): string {
  const flat = query.replace(/\s+/g, " ").trim();
  return cutText(flat, max, max - 1);
}
