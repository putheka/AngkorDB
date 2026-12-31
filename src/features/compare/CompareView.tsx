import { useQuery } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Loader2Icon,
  PlayIcon,
  RefreshCwIcon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";

import type { ColorTag, DataCompareStatus, Difference, DifferenceKind } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  LISTED_CHIPS,
  counts,
  endsOf,
  keyCondition,
  kindLabel,
  n,
  notes,
  progressText,
  sentence,
  toRequest,
  visible,
  type Ends,
} from "@/features/compare/compareModel";
import { CompareSides } from "@/features/compare/CompareSides";
import { SyncDirection } from "@/features/compare/SyncDirection";
import { runOf, useCompareRuns } from "@/features/compare/compareRuns";
import type { CompareSpec } from "@/features/compare/compareSetup";
import { EnvTag } from "@/features/connections/EnvTag";
import { useConnections } from "@/features/connections/useConnections";
import { track } from "@/features/jobs/jobs";
import { openTableWhere } from "@/features/grid/fkNavigation";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/session";

const SyncDialog = lazy(() =>
  import("@/features/compare/SyncDialog").then((m) => ({ default: m.SyncDialog })),
);

/** Ask about a comparison twice a second while it runs, in the background too. */
function useCompareStatus(id: string | null) {
  return useQuery({
    queryKey: ["dataCompare", id],
    queryFn: () => commands.dataCompareStatus(id ?? ""),
    enabled: id !== null,
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      query.state.data?.state === "running" || !query.state.data ? 500 : false,
    retry: false,
  });
}

/**
 * The Compare tab: runs the comparison of two tables, shows how far it is, how many rows are only
 * in the source, only in the target, changed or the same, and the differences side by side with
 * the cells that changed highlighted (ANG-115). Each side is called by its own name.
 */
export function CompareView({
  connectionId,
  tabId,
  spec,
}: {
  connectionId: string;
  tabId: string;
  spec: CompareSpec;
}) {
  const run = useCompareRuns((s) => s.byTab[tabId]);
  const compareId = run?.compareId ?? null;
  const chip = run?.chip ?? null;
  const connections = useConnections().data ?? [];
  const openIds = useSessionStore((s) => s.openIds);
  const source = connections.find((c) => c.id === connectionId);
  const target = connections.find((c) => c.id === spec.target.connectionId);
  const sourceName = source?.name ?? spec.source.connectionName ?? connectionId;
  const targetName = target?.name ?? spec.target.connectionName;
  const ends = endsOf(spec, sourceName, targetName);
  const direction = run?.direction ?? "toTarget";
  const written = direction === "toTarget" ? ends.target : ends.source;
  const targetOpen = openIds.includes(spec.target.connectionId);
  const sameConnection = spec.target.connectionId === connectionId;

  const query = useCompareStatus(compareId);
  const status = query.data;
  const running =
    compareId !== null && (status === undefined ? !query.isError : status.state === "running");
  const [problem, setProblem] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  async function stop() {
    const now = runOf(tabId);
    if (now?.compareId)
      await commands.cancelDataCompare(connectionId, now.compareId).catch(() => false);
  }

  async function start() {
    if (!targetOpen) return;
    setProblem(null);
    // One comparison at a time in a tab: the one before is stopped, and its results go.
    await stop();
    try {
      const id = await commands.startDataCompare(connectionId, toRequest(spec));
      track({
        id,
        kind: "compare",
        what: `${spec.source.table} with ${spec.target.table}`,
        connectionId,
        otherConnectionId: spec.target.connectionId,
        tabId,
      });
      useCompareRuns.getState().update(tabId, { connectionId, compareId: id, chip: null });
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }

  // Opened from the dialog: start once. The flag is taken from the store (not from this render),
  // so a second run of the effect can't start it again.
  const autoStart = run?.autoStart ?? false;
  useEffect(() => {
    if (!autoStart || !runOf(tabId)?.autoStart) return;
    useCompareRuns.getState().update(tabId, { autoStart: false });
    // Not in the effect itself: starting sets state, and an effect may only do that later.
    setTimeout(() => void start(), 0);
    // `start` reads this render's spec, which is the one `autoStart` came with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  async function open(side: "source" | "target", difference: Difference) {
    const conditions = keyCondition(spec.key, difference);
    if (!conditions) return;
    const where = side === "source" ? spec.source : spec.target;
    try {
      await openTableWhere(connectionId, where.schema, where.table, conditions);
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }

  const failed = status?.state === "failed" ? status.error : null;
  const shownError = problem ?? (failed ? failed.message : null);
  const listed = useMemo(() => (status ? visible(status.differences, chip) : []), [status, chip]);

  // Which row is gone to. Another group of rows starts at its first.
  const [place, setPlace] = useState({ chip, at: 0 });
  if (place.chip !== chip) setPlace({ chip, at: 0 });
  const goTo = useCallback((at: number) => setPlace((now) => ({ ...now, at })), []);
  const at = Math.min(place.at, Math.max(0, listed.length - 1));

  const done = status?.state === "done";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b px-3 py-2.5">
        <div className="min-w-0 flex-1 basis-64" aria-live="polite">
          <h2 className="text-sm font-medium">
            {status && !running
              ? sentence(status, ends)
              : running
                ? "Comparing…"
                : `Compare ${ends.source} with ${ends.target}`}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {status && `${progressText(status, ends)}. `}
            Matched by <span className="font-mono">{spec.key.join(", ")}</span>
            {spec.columns.length === 0 && ", only whether a row is there"}
            {spec.where !== "" && (
              <>
                , where <span className="font-mono">{spec.where}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {running ? (
            <Button type="button" size="sm" variant="outline" onClick={() => void stop()}>
              <SquareIcon /> Stop
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant={compareId === null ? "default" : "outline"}
              disabled={!targetOpen}
              onClick={() => void start()}
            >
              <PlayIcon /> {compareId === null ? "Compare" : "Compare again"}
            </Button>
          )}
          {done && status.differences.length > 0 && (
            <Button type="button" size="sm" onClick={() => setSyncing(true)}>
              <RefreshCwIcon /> Sync to {written}…
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1 px-3 text-xs not-empty:border-b not-empty:py-2">
        {!targetOpen && (
          <p role="alert" className="flex items-center gap-1.5 text-warning">
            <TriangleAlertIcon className="size-3.5" />
            {targetName} is not open: open it to run this comparison.
          </p>
        )}
        {shownError !== null && (
          <p role="alert" className="text-destructive">
            {shownError}
          </p>
        )}
        {status &&
          notes(status, status.differences.length).map((note) => (
            <p key={note} className="flex items-start gap-1.5 text-warning">
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
              {note}
            </p>
          ))}
      </div>

      {syncing && status && (
        <Suspense fallback={null}>
          <SyncDialog
            connectionId={connectionId}
            spec={spec}
            status={status}
            ends={ends}
            direction={direction}
            onDirection={(next) => useCompareRuns.getState().update(tabId, { direction: next })}
            onClose={() => setSyncing(false)}
            onRan={() => void start()}
          />
        </Suspense>
      )}

      {status && (
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs">
          <Chips status={status} chip={chip} tabId={tabId} ends={ends} />
          {listed.length > 0 && (
            <div className="ml-auto flex items-center gap-1 text-muted-foreground">
              <span className="tabular-nums">
                {n(at + 1)} of {n(listed.length)}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Previous difference"
                title={`Previous difference (${shortcutLabel("compare.previous")})`}
                disabled={at === 0}
                onClick={() => goTo(at - 1)}
              >
                <ChevronUpIcon />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Next difference"
                title={`Next difference (${shortcutLabel("compare.next")})`}
                disabled={at >= listed.length - 1}
                onClick={() => goTo(at + 1)}
              >
                <ChevronDownIcon />
              </Button>
            </div>
          )}
        </div>
      )}

      {compareId === null && targetOpen && (
        <p className="p-4 text-sm text-muted-foreground">
          Press Compare to read both tables and list the rows that differ. Nothing is changed.
        </p>
      )}
      {status && listed.length === 0 && (
        <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          {running && <Loader2Icon className="size-4 animate-spin" />}
          {running
            ? "No differences so far."
            : done && status.differences.length === 0
              ? "Every row is in both tables with the same values."
              : "No rows in this group."}
        </p>
      )}
      {status && listed.length > 0 && (
        <CompareSides
          // From the top for another group and another run.
          key={`${compareId}:${chip}`}
          listed={listed}
          keyColumns={spec.key}
          columns={spec.columns}
          ends={ends}
          sides={{
            source: {
              color: source?.color ?? "none",
              head: <End name={sourceName} at={spec.source} connection={source} />,
              closed: null,
            },
            target: {
              color: target?.color ?? "none",
              head: <End name={targetName} at={spec.target} connection={target} />,
              closed: sameConnection ? null : `Switch to ${targetName} to open this row there`,
            },
          }}
          middle={
            <SyncDirection
              ends={ends}
              direction={direction}
              onChange={(next) => useCompareRuns.getState().update(tabId, { direction: next })}
            />
          }
          loading={running}
          at={at}
          onAt={goTo}
          onOpen={(side, d) => void open(side, d)}
        />
      )}
    </div>
  );
}

/** The name of a side, over its columns. */
function End({
  name,
  at,
  connection,
}: {
  name: string;
  at: { schema: string; table: string };
  connection: { group: string | null; color: ColorTag } | undefined;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 px-2.5 py-2 text-xs">
      <span className="truncate text-sm font-medium">{name}</span>
      {connection && <EnvTag connection={connection} />}
      <span className="ml-auto truncate font-mono text-muted-foreground">
        {at.schema}.{at.table}
      </span>
    </div>
  );
}

function Chips({
  status,
  chip,
  tabId,
  ends,
}: {
  status: DataCompareStatus;
  chip: DifferenceKind | null;
  tabId: string;
  ends: Ends;
}) {
  const all = counts(status);
  return (
    <>
      {LISTED_CHIPS.map((kind) => {
        const active = chip === kind;
        return (
          <button
            key={kind}
            type="button"
            aria-pressed={active}
            disabled={all[kind] === 0}
            onClick={() => useCompareRuns.getState().update(tabId, { chip: active ? null : kind })}
            className={cn(
              "rounded-full border px-2.5 py-1 tabular-nums disabled:opacity-50",
              active ? "border-foreground bg-accent" : "hover:bg-accent",
            )}
          >
            {kindLabel(kind, ends)} <span className="font-medium">{n(all[kind])}</span>
          </button>
        );
      })}
      <span
        className="px-1 text-muted-foreground tabular-nums"
        title="Rows that are the same are counted, not listed"
      >
        {n(all.same)} the same
      </span>
    </>
  );
}
