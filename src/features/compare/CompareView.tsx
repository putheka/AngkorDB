import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightIcon,
  ExternalLinkIcon,
  Loader2Icon,
  PlayIcon,
  RefreshCwIcon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";

import type { DataCompareStatus, Difference, DifferenceKind } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  KIND_LABEL,
  LISTED_CHIPS,
  cellText,
  changedCells,
  counts,
  keyCondition,
  n,
  notes,
  progressText,
  sidesOf,
  toRequest,
  visible,
} from "@/features/compare/compareModel";
import { runOf, useCompareRuns } from "@/features/compare/compareRuns";
import type { CompareSpec } from "@/features/compare/compareSetup";
import { useConnections } from "@/features/connections/useConnections";
import { track } from "@/features/jobs/jobs";
import { openTableWhere } from "@/features/grid/fkNavigation";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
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

const TINT: Record<DifferenceKind, string> = {
  onlySource: "bg-destructive/10",
  onlyTarget: "bg-success-solid/10",
  changed: "",
};

/**
 * The Compare tab: runs the comparison of two tables, shows how far it is, how many rows are only
 * in the source, only in the target, changed or the same, and the differences side by side with
 * the cells that changed highlighted (ANG-115).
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
  const sourceName = connections.find((c) => c.id === connectionId)?.name ?? connectionId;
  const targetName =
    connections.find((c) => c.id === spec.target.connectionId)?.name ?? spec.target.connectionName;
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
  const listed = status ? visible(status.differences, chip) : [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b p-3 text-sm">
        <Side
          name={sourceName}
          schema={spec.source.schema}
          table={spec.source.table}
          label="Source"
        />
        <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
        <Side
          name={targetName}
          schema={spec.target.schema}
          table={spec.target.table}
          label="Target"
        />
        <div className="ml-auto flex items-center gap-2">
          {status?.state === "done" && status.differences.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={() => setSyncing(true)}>
              <RefreshCwIcon /> Sync…
            </Button>
          )}
          {running ? (
            <Button type="button" size="sm" variant="outline" onClick={() => void stop()}>
              <SquareIcon /> Stop
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={!targetOpen} onClick={() => void start()}>
              <PlayIcon /> {compareId === null ? "Compare" : "Compare again"}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1 border-b px-3 py-2 text-xs" aria-live="polite">
        <p className="text-muted-foreground">
          Matched by <span className="font-mono">{spec.key.join(", ")}</span>
          {spec.columns.length > 0 ? (
            <>
              {" "}
              · comparing <span className="font-mono">{spec.columns.join(", ")}</span>
            </>
          ) : (
            " · only whether a row is there"
          )}
          {spec.where !== "" && (
            <>
              {" "}
              · where <span className="font-mono">{spec.where}</span>
            </>
          )}
        </p>
        {!targetOpen && (
          <p role="alert" className="flex items-center gap-1.5 text-warning">
            <TriangleAlertIcon className="size-3.5" />
            {targetName} is not open: open it to run this comparison.
          </p>
        )}
        {status && (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            {running && <Loader2Icon className="size-3.5 animate-spin" />}
            {progressText(status)}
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
            onClose={() => setSyncing(false)}
            onRan={() => void start()}
          />
        </Suspense>
      )}

      {status && <Chips status={status} chip={chip} tabId={tabId} />}

      <div className="min-h-0 flex-1 overflow-auto">
        {compareId === null && targetOpen && (
          <p className="p-4 text-sm text-muted-foreground">
            Press Compare to read both tables and list the rows that differ. Nothing is changed.
          </p>
        )}
        {status && listed.length === 0 && status.state !== "running" && (
          <p className="p-4 text-sm text-muted-foreground">
            {status.state === "done" && status.differences.length === 0
              ? "No differences: every row is in both tables with the same values."
              : "No rows in this group."}
          </p>
        )}
        {status && listed.length > 0 && (
          <Differences
            status={status}
            listed={listed}
            keyColumns={spec.key}
            columns={spec.columns}
            canOpenTarget={sameConnection}
            targetName={targetName}
            onOpen={(side, d) => void open(side, d)}
          />
        )}
      </div>
    </div>
  );
}

function Chips({
  status,
  chip,
  tabId,
}: {
  status: DataCompareStatus;
  chip: DifferenceKind | null;
  tabId: string;
}) {
  const all = counts(status);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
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
            {KIND_LABEL[kind]} <span className="font-medium">{n(all[kind])}</span>
          </button>
        );
      })}
      <span
        className="rounded-full border border-dashed px-2.5 py-1 text-muted-foreground tabular-nums"
        title="Rows that are the same are counted, not listed"
      >
        Same <span className="font-medium">{n(all.same)}</span>
      </span>
    </div>
  );
}

function Differences({
  status,
  listed,
  keyColumns,
  columns,
  canOpenTarget,
  targetName,
  onOpen,
}: {
  status: DataCompareStatus;
  listed: Difference[];
  keyColumns: string[];
  columns: string[];
  canOpenTarget: boolean;
  targetName: string;
  onOpen: (side: "source" | "target", difference: Difference) => void;
}) {
  const head = "border-b bg-background px-2 py-1 text-left font-medium";
  return (
    <table className="w-max min-w-full border-collapse text-xs">
      <thead className="sticky top-0 z-10">
        <tr>
          <th rowSpan={2} className={head}>
            Row
          </th>
          {keyColumns.map((c) => (
            <th key={c} rowSpan={2} className={cn(head, "font-mono")}>
              {c}
            </th>
          ))}
          {columns.map((c) => (
            <th key={c} colSpan={2} className={cn(head, "border-l text-center font-mono")}>
              {c}
            </th>
          ))}
          <th rowSpan={2} className={head}>
            <span className="sr-only">Open</span>
          </th>
        </tr>
        {columns.length > 0 && (
          <tr>
            {columns.map((c) => (
              <HeadPair key={c} />
            ))}
          </tr>
        )}
      </thead>
      <tbody>
        {listed.map((d) => {
          const marks = changedCells(d, columns.length);
          const sides = sidesOf(d.kind);
          return (
            <tr key={`${d.kind}:${d.key.join("\u0001")}`} className={cn("border-b", TINT[d.kind])}>
              <td className="px-2 py-1 whitespace-nowrap">{KIND_LABEL[d.kind]}</td>
              {keyColumns.map((c, i) => (
                <td key={c} className="px-2 py-1 font-mono">
                  {d.key[i]}
                </td>
              ))}
              {columns.map((c, i) => (
                <ValuePair
                  key={c}
                  source={d.source ? (d.source[i] ?? null) : undefined}
                  target={d.target ? (d.target[i] ?? null) : undefined}
                  changed={marks[i] === true}
                  loading={status.state === "running"}
                />
              ))}
              <td className="px-2 py-1 whitespace-nowrap">
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={!sides.source}
                    onClick={() => onOpen("source", d)}
                  >
                    <ExternalLinkIcon /> Source
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={!sides.target || !canOpenTarget}
                    title={
                      canOpenTarget ? undefined : `Switch to ${targetName} to open this row there`
                    }
                    onClick={() => onOpen("target", d)}
                  >
                    <ExternalLinkIcon /> Target
                  </Button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function HeadPair() {
  const cls = "border-b bg-background px-2 py-1 text-left font-normal text-muted-foreground";
  return (
    <>
      <th className={cn(cls, "border-l")}>Source</th>
      <th className={cls}>Target</th>
    </>
  );
}

function ValuePair({
  source,
  target,
  changed,
  loading,
}: {
  /** `undefined`: that side has no such row. */
  source: string | null | undefined;
  target: string | null | undefined;
  changed: boolean;
  loading: boolean;
}) {
  return (
    <>
      <Value value={source} changed={changed} loading={loading} first />
      <Value value={target} changed={changed} loading={loading} />
    </>
  );
}

function Value({
  value,
  changed,
  loading,
  first,
}: {
  value: string | null | undefined;
  changed: boolean;
  loading: boolean;
  first?: boolean;
}) {
  const base = cn("max-w-64 truncate px-2 py-1 font-mono", first && "border-l");
  if (value === undefined)
    return <td className={cn(base, "text-muted-foreground")}>{loading ? "…" : "—"}</td>;
  const { text, empty } = cellText(value);
  return (
    <td
      title={text}
      className={cn(
        base,
        empty && "text-muted-foreground italic",
        changed && "bg-warning-solid/20 font-medium",
      )}
    >
      {text}
    </td>
  );
}

function Side({
  name,
  schema,
  table,
  label,
}: {
  name: string;
  schema: string;
  table: string;
  label: string;
}) {
  return (
    <div className="rounded-md border px-3 py-1.5">
      <div className="text-[11px] text-muted-foreground uppercase">{label}</div>
      <div className="font-mono">
        {schema}.{table}
      </div>
      <div className="text-xs text-muted-foreground">{name}</div>
    </div>
  );
}
