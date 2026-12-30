import { useQuery } from "@tanstack/react-query";
import {
  BanIcon,
  CornerDownRightIcon,
  OctagonXIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { create } from "zustand";

import type { Backend } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  type ActivityFilter,
  describeBlocker,
  describeWait,
  formatSeconds,
  isBlocked,
  isInTransaction,
  lockTree,
  oneLine,
  orphanWaiters,
} from "@/features/admin/activity";
import { arrange, type Entry } from "@/features/admin/arrange";
import { type Reading, readingOf, withReading } from "@/features/admin/history";
import { ServerNumbers } from "@/features/admin/ServerNumbers";
import { StopDialog, type StopAction } from "@/features/admin/StopDialog";
import { SqlText } from "@/features/query/SqlText";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

const REFRESH_MS = 2000;
const NO_ROWS: Backend[] = [];
const NO_HISTORY: Reading[] = [];

interface Prefs {
  hideIdle: boolean;
  onlyLocks: boolean;
  auto: boolean;
  text: string;
  /** The last five minutes of every server that was looked at. */
  history: Record<string, Reading[]>;
  set: (patch: Partial<Omit<Prefs, "history" | "set">>) => void;
}

/** Kept while another tab is in front: the view itself is dropped then, and polling stops. */
const usePrefs = create<Prefs>()((set) => ({
  hideIdle: true,
  onlyLocks: false,
  auto: true,
  text: "",
  history: {},
  set: (patch) => set(patch),
}));

async function readActivity(connectionId: string) {
  const activity = await commands.listActivity(connectionId);
  const reading = readingOf(activity, Date.now());
  usePrefs.setState(({ history }) => ({
    history: {
      ...history,
      [connectionId]: withReading(history[connectionId] ?? NO_HISTORY, reading),
    },
  }));
  return activity;
}

interface Stopping {
  backend: Backend;
  action: StopAction;
}

/** The rows in the order they are drawn, which outlives a refresh (see `arrange`). */
function useEntries(rows: Backend[], filter: ActivityFilter, held: boolean, sorts: number) {
  const key = JSON.stringify([filter.hideIdle, filter.onlyLocks, filter.text, sorts]);
  const [drawn, setDrawn] = useState<{
    rows: Backend[];
    key: string;
    held: boolean;
    entries: Entry[];
  }>({ rows: NO_ROWS, key, held, entries: [] });
  if (drawn.rows === rows && drawn.key === key && drawn.held === held) return drawn.entries;
  // Another filter, or Refresh: sorted afresh, whatever the pointer is on.
  const same = drawn.key === key;
  const entries = arrange(rows, filter, same ? drawn.entries : [], same && held);
  setDrawn({ rows, key, held, entries });
  return entries;
}

/** The process list of the open connection's server, and who holds up whom. */
export function ActivityView({ connectionId }: { connectionId: string }) {
  const { hideIdle, onlyLocks, auto, text, set } = usePrefs();
  const history = usePrefs((s) => s.history[connectionId]) ?? NO_HISTORY;
  const [selected, setSelected] = useState<number | null>(null);
  const [stopping, setStopping] = useState<Stopping | null>(null);
  const [held, setHeld] = useState(false);
  const [sorts, setSorts] = useState(0);

  // Not read while the window is hidden (the default), and at once when it is back.
  const activity = useQuery({
    queryKey: ["activity", connectionId],
    queryFn: () => readActivity(connectionId),
    refetchInterval: auto ? REFRESH_MS : false,
    refetchOnWindowFocus: auto,
    retry: false,
  });
  const rows = activity.data?.backends ?? NO_ROWS;
  const entries = useEntries(rows, { hideIdle, onlyLocks, text }, held, sorts);
  const waiting = rows.filter(isBlocked).length;

  const stop = (backend: Backend, action: StopAction) => setStopping({ backend, action });

  return (
    <div className="@container/activity flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-3 border-b px-3 text-xs whitespace-nowrap">
        <label className="flex items-center gap-1.5 rounded-md border px-2 py-1 focus-within:ring-2 focus-within:ring-ring/50">
          <SearchIcon className="size-3.5 text-muted-foreground" />
          <input
            aria-label="Filter processes"
            value={text}
            onChange={(e) => set({ text: e.target.value })}
            placeholder="Filter"
            className="w-40 bg-transparent outline-none"
          />
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={hideIdle}
            onChange={(e) => set({ hideIdle: e.target.checked })}
          />
          Hide idle
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={onlyLocks}
            onChange={(e) => set({ onlyLocks: e.target.checked })}
          />
          Only locks
          {waiting > 0 && (
            <span
              title={`${waiting} waiting`}
              className="rounded-full bg-warning-solid/20 px-1.5 text-warning tabular-nums"
            >
              {waiting}
            </span>
          )}
        </label>

        <div className="ml-auto flex items-center gap-3">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => set({ auto: e.target.checked })}
            />
            Refresh every 2 s
          </label>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh and sort again"
            title="Refresh and sort again"
            onClick={() => {
              setSorts((n) => n + 1);
              void activity.refetch();
            }}
          >
            <RefreshCwIcon />
          </Button>
        </div>
      </div>

      <ServerNumbers history={history} />
      <FirstToLookAt
        rows={rows}
        loading={activity.isPending}
        error={activity.error}
        onStop={stop}
      />

      <div className="min-h-0 flex-1 overflow-auto">
        <ProcessTable
          entries={entries}
          loading={activity.isPending}
          selected={selected}
          onSelect={(pid) => setSelected((p) => (p === pid ? null : pid))}
          onStop={stop}
          onHold={setHeld}
          empty={
            onlyLocks
              ? "Nothing is waiting for a lock."
              : hideIdle
                ? "Nothing is running. Untick “Hide idle” to see the idle connections."
                : "No connections match."
          }
        />
      </div>

      {stopping && (
        <StopDialog
          connectionId={connectionId}
          backend={stopping.backend}
          action={stopping.action}
          onClose={() => setStopping(null)}
          onDone={({ gone }) => {
            notify(
              gone
                ? `Process ${stopping.backend.pid} had already finished`
                : stopping.action === "terminate"
                  ? `Closed the connection of process ${stopping.backend.pid}`
                  : `Cancelled the query of process ${stopping.backend.pid}`,
            );
            void activity.refetch();
          }}
        />
      )}
    </div>
  );
}

/**
 * The connection that holds up the most others, or that nothing is wrong. Always one line high:
 * the list under it must not move when this changes.
 */
function FirstToLookAt({
  rows,
  loading,
  error,
  onStop,
}: {
  rows: Backend[];
  loading: boolean;
  error: Error | null;
  onStop: (backend: Backend, action: StopAction) => void;
}) {
  const first = lockTree(rows)[0];
  const waiting = rows.filter(isBlocked).length;
  const orphans = orphanWaiters(rows).length;
  const line = "flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs";
  if (error) {
    const message = errorMessage(error);
    return (
      <p role="alert" title={message} className={cn(line, "font-medium text-destructive")}>
        <span className="truncate">{message}</span>
      </p>
    );
  }
  if (!first) {
    return (
      <p className={cn(line, "text-muted-foreground")}>
        {loading
          ? "Reading the process list…"
          : orphans > 0
            ? `${orphans} waiting for something that is not in this list, such as a prepared transaction.`
            : waiting > 0
              ? `${waiting} waiting for each other. PostgreSQL stops one of them by itself.`
              : "Nothing is waiting for a lock."}
      </p>
    );
  }
  const sentence = describeBlocker(first);
  return (
    <div className={cn(line, "bg-warning-solid/10")}>
      <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" />
      <p className="min-w-0 truncate font-medium" title={sentence}>
        {sentence}
      </p>
      <Button
        variant="outline"
        size="xs"
        className="ml-auto"
        onClick={() => onStop(first.backend, "terminate")}
      >
        Close connection…
      </Button>
    </div>
  );
}

function StateBadge({ backend }: { backend: Backend }) {
  const state = backend.state ?? "—";
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 whitespace-nowrap",
        backend.state === "active" && "bg-success-solid/15 text-success",
        isInTransaction(backend) && "bg-warning-solid/15 text-warning",
        backend.state === "idle" && "text-muted-foreground",
      )}
    >
      {state}
    </span>
  );
}

function StopButtons({
  backend,
  gone,
  onStop,
}: {
  backend: Backend;
  gone: boolean;
  onStop: (backend: Backend, action: StopAction) => void;
}) {
  return (
    <span className="inline-flex gap-0.5">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Cancel the query of ${backend.pid}`}
        title="Cancel query"
        disabled={gone || backend.state !== "active"}
        onClick={(e) => {
          e.stopPropagation();
          onStop(backend, "cancel");
        }}
      >
        <BanIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Close connection ${backend.pid}`}
        title="Close connection"
        disabled={gone}
        onClick={(e) => {
          e.stopPropagation();
          onStop(backend, "terminate");
        }}
      >
        <OctagonXIcon className="text-destructive" />
      </Button>
    </span>
  );
}

/** Left out of a narrow window; the row's details still show them. */
const WIDE_ONLY = "@max-[64rem]/activity:hidden";
/** The stop buttons stay at the right edge when the table is wider than the window. */
const PINNED = "sticky right-0 bg-background";

const HEADERS = [
  "PID",
  "User",
  "Database",
  "Application",
  "Client",
  "State",
  "Wait",
  "Duration",
  "Query",
  "",
];

function ProcessTable({
  entries,
  loading,
  selected,
  empty,
  onSelect,
  onStop,
  onHold,
}: {
  entries: Entry[];
  loading: boolean;
  selected: number | null;
  empty: string;
  onSelect: (pid: number) => void;
  onStop: (backend: Backend, action: StopAction) => void;
  /** The pointer came to the rows, or left them. */
  onHold: (held: boolean) => void;
}) {
  if (loading) return null;
  if (entries.length === 0) {
    return <p className="px-4 py-10 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <table className="w-full border-separate border-spacing-0 text-xs">
      <thead className="sticky top-0 z-10 bg-background">
        <tr>
          {HEADERS.map((h, i) => (
            <th
              key={i}
              scope="col"
              className={cn(
                "border-b px-2 py-1.5 text-left font-medium text-muted-foreground",
                (h === "Database" || h === "Client") && WIDE_ONLY,
                h === "" && PINNED,
              )}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody onPointerEnter={() => onHold(true)} onPointerLeave={() => onHold(false)}>
        {entries.map(({ backend: b, depth, blocks, gone }) => (
          <Fragment key={b.pid}>
            <tr
              aria-selected={selected === b.pid}
              onClick={() => onSelect(b.pid)}
              className={cn(
                "cursor-default align-top whitespace-nowrap hover:bg-muted/40",
                selected === b.pid && "bg-muted/60",
                gone && "text-muted-foreground opacity-60",
              )}
            >
              <td className="px-2 py-1 font-mono">
                <span className="flex items-center gap-1" style={{ paddingLeft: depth * 14 }}>
                  {depth > 0 && (
                    <CornerDownRightIcon
                      aria-label="waits for the one above"
                      className="size-3 shrink-0 text-muted-foreground"
                    />
                  )}
                  {b.pid}
                </span>
              </td>
              <td className="px-2 py-1">{b.user ?? "—"}</td>
              <td className={cn("px-2 py-1", WIDE_ONLY)}>{b.database ?? "—"}</td>
              <td className="max-w-32 truncate px-2 py-1" title={b.application}>
                {b.application || "—"}
              </td>
              <td className={cn("px-2 py-1 font-mono", WIDE_ONLY)}>{b.client ?? "local"}</td>
              <td className="px-2 py-1">
                {gone ? <span className="px-1.5">finished</span> : <StateBadge backend={b} />}
              </td>
              <td
                className="max-w-48 truncate px-2 py-1 text-muted-foreground"
                title={describeWait(b)}
              >
                {gone ? null : <Wait backend={b} blocks={blocks} />}
              </td>
              <td className="px-2 py-1 tabular-nums">{gone ? "" : formatSeconds(b.stateSecs)}</td>
              <td className="w-full max-w-0 min-w-24 truncate px-2 py-1 font-mono" title={b.query}>
                {oneLine(b.query)}
              </td>
              <td className={cn("px-2 py-1 text-right", PINNED)}>
                <StopButtons backend={b} gone={gone} onStop={onStop} />
              </td>
            </tr>
            {selected === b.pid && <Details backend={b} />}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

function Wait({ backend, blocks }: { backend: Backend; blocks: number }) {
  if (!isBlocked(backend) && blocks === 0) return describeWait(backend);
  return (
    <span className="text-warning">
      {[
        isBlocked(backend) && `blocked by ${backend.blockedBy.join(", ")}`,
        blocks > 0 && `blocks ${blocks}`,
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

/** What does not fit in the row. Always as high, whatever it holds, so the rows below stay. */
function Details({ backend: b }: { backend: Backend }) {
  const facts: [string, string][] = [
    ["Database", b.database ?? "—"],
    ["Client", b.client ?? "local"],
    ["Transaction open", formatSeconds(b.transactionSecs)],
    ["Waits for", b.lockWait ?? "—"],
    ["Wait event", b.waitEventType ? `${b.waitEventType}: ${b.waitEvent ?? "—"}` : "—"],
  ];
  return (
    <tr className="bg-muted/30">
      <td colSpan={HEADERS.length} className="px-3 py-2">
        <dl className="mb-2 grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-5 gap-y-1">
          {facts.map(([name, value]) => (
            <div key={name} className="flex gap-1.5">
              <dt className="shrink-0 text-muted-foreground">{name}</dt>
              <dd className="truncate" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <pre className="h-24 overflow-auto text-xs leading-relaxed whitespace-pre-wrap select-text">
          {b.query ? <SqlText code={b.query} /> : "No query to show."}
        </pre>
      </td>
    </tr>
  );
}
