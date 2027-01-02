/** What is said about a query that takes long (ANG-206). Pure (unit-tested in Node). */
import type { Blocker, QueryRun, QueryWait } from "@/bindings";
import { formatDuration } from "../../lib/format.ts";
import { roughly } from "../admin/activity.ts";
import { summarize } from "./summarize.ts";

/** A query this long is worth calling someone back for. */
const LONG_MS = 10_000;

/** Whether the end of a run is news: it took long, and nobody is looking at the app. */
export const isNews = (startedAt: number, now: number, looking: boolean): boolean =>
  !looking && now - startedAt >= LONG_MS;

/** The notification. Others may see the screen: no SQL, no data, no names. */
export const newsOf = (failed: boolean, ms: number) => ({
  title: failed ? "Query failed" : "Query finished",
  body: `It ran for ${roughly(ms / 1000)}.`,
});

/** What VoiceOver says when a run is over: `3 rows, 12 ms`, or why it failed. */
export function spokenRun({ statements, durationMs }: QueryRun): string {
  const last = statements[statements.length - 1]?.outcome;
  if (!last) return "";
  if (last.kind === "error") return `Failed: ${last.error.message}`;
  const what = statements.length === 1 ? summarize(last) : `${statements.length} statements`;
  return `${what}, ${formatDuration(durationMs)}`;
}

const who = ({ pid, user, application, transactionSecs }: Blocker): string => {
  if (pid === 0) return "a prepared transaction";
  const names = [user, application].filter(Boolean).join(", ");
  const open =
    transactionSecs === null ? "" : `, with a transaction open for ${roughly(transactionSecs)}`;
  return `process ${pid}${names && ` (${names})`}${open}`;
};

/**
 * `Waiting for process 3902 (app, psql), with a transaction open for 10 min.` `titleOf` names a
 * tab of this window, for what is held by the person's own query.
 */
export function describeQueryWait(
  { blockers, lock }: QueryWait,
  titleOf: (tabId: string) => string | undefined,
): string {
  const [first, ...rest] = blockers;
  if (!first) return "";
  const title = first.tabId === null ? undefined : titleOf(first.tabId);
  const open =
    first.transactionSecs === null
      ? ""
      : `, with a transaction open for ${roughly(first.transactionSecs)}`;
  const holder = title === undefined ? who(first) : `your tab “${title}”${open}`;
  const more =
    rest.length === 0 ? "" : ` and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
  return `Waiting for ${holder}${more}.${lock === null ? "" : ` It needs ${lock}.`}`;
}
