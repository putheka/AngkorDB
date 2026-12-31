import { useQuery } from "@tanstack/react-query";
import {
  CheckIcon,
  CopyIcon,
  Loader2Icon,
  SaveIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo, useState } from "react";

import type { DataCompareStatus } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { n, type Ends } from "@/features/compare/compareModel";
import { SyncDirection } from "@/features/compare/SyncDirection";
import type { CompareSpec } from "@/features/compare/compareSetup";
import {
  DEFAULT_KINDS,
  buildSync,
  type Direction,
  type SyncKind,
} from "@/features/compare/syncScript";
import { useConnections } from "@/features/connections/useConnections";
import { failureText } from "@/features/diagram/edit/applySupport";
import { refreshData } from "@/features/grid/useTableData";
import { openQueryWith } from "@/features/palette/openObject";
import { useWriteApproval } from "@/features/safety/approval";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { pickSavePath } from "@/lib/pickFile";
import { useSessionStore } from "@/stores/session";

/** Script lines shown in the preview; Copy, Save and Run use all of it. */
const PREVIEW_LINES = 200;

const KINDS: readonly SyncKind[] = ["insert", "update", "delete"];

const kindText = (kind: SyncKind, from: string, to: string): string =>
  ({
    insert: `Insert rows that are only in ${from}`,
    update: "Update rows that changed",
    delete: `Delete rows that are only in ${to}`,
  })[kind];

/**
 * "Sync…": turn the differences of a finished compare into a script that makes one table like
 * the other. The script can be copied, saved, opened in a query tab, or run in one transaction
 * after the connection's safe mode has been asked (ANG-116). Nothing runs unless Run is pressed.
 */
export function SyncDialog({
  connectionId,
  spec,
  status,
  ends,
  direction,
  onDirection,
  onClose,
  onRan,
}: {
  connectionId: string;
  spec: CompareSpec;
  status: DataCompareStatus;
  /** What the two sides are called in the tab. */
  ends: Ends;
  direction: Direction;
  onDirection: (direction: Direction) => void;
  onClose: () => void;
  /** After a run that changed something: compare again. */
  onRan: () => void;
}) {
  const connections = useConnections().data ?? [];
  const openIds = useSessionStore((s) => s.openIds);
  const frontId = useSessionStore((s) => s.activeConnectionId);
  const nameOf = (id: string) => connections.find((c) => c.id === id)?.name ?? id;

  const [kinds, setKinds] = useState(DEFAULT_KINDS);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toTarget = direction === "toTarget";
  const sourceSide = { connectionId, schema: spec.source.schema, table: spec.source.table };
  const targetSide = {
    connectionId: spec.target.connectionId,
    schema: spec.target.schema,
    table: spec.target.table,
  };
  const from = toTarget ? sourceSide : targetSide;
  const to = toTarget ? targetSide : sourceSide;
  const fromName = toTarget ? ends.source : ends.target;
  const toName = toTarget ? ends.target : ends.source;
  const label = (side: typeof from) =>
    `${side.schema}.${side.table} in ${nameOf(side.connectionId)}`;
  const { approve } = useWriteApproval(to.connectionId);
  const destMode = connections.find((c) => c.id === to.connectionId)?.safeMode ?? "off";

  const structure = useQuery({
    queryKey: ["syncDest", to.connectionId, to.schema, to.table],
    queryFn: () => commands.tableStructure(to.connectionId, to.schema, to.table),
    enabled: openIds.includes(to.connectionId),
  });

  const plan = useMemo(() => {
    if (!structure.data) return null;
    return buildSync({
      differences: status.differences,
      keyColumns: status.keyColumns,
      columns: status.columns,
      direction,
      kinds,
      dest: {
        schema: to.schema,
        table: to.table,
        columns: structure.data.columns.map((c) => ({
          name: c.name,
          generated: c.generated !== null,
          identityAlways: c.identity === "always",
        })),
      },
      fromLabel: label(from),
      toLabel: label(to),
      stoppedAt: status.stoppedAt,
      moreDifferences: status.moreDifferences,
    });
    // `from`, `to` and `label` are derived from the direction and the spec.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure.data, status, direction, kinds, spec]);

  /** How many rows a kind that is off would touch, so that "off" doesn't read as "none". */
  const found = (kind: SyncKind) => {
    const missing = toTarget ? "onlySource" : "onlyTarget";
    const extra = toTarget ? "onlyTarget" : "onlySource";
    const wanted = kind === "update" ? "changed" : kind === "insert" ? missing : extra;
    return status.differences.filter((d) => d.kind === wanted).length;
  };

  const destOpen = openIds.includes(to.connectionId);
  const readOnly = destMode === "read-only";
  const total = plan ? plan.counts.insert + plan.counts.update + plan.counts.delete : 0;
  const canRun = plan !== null && total > 0 && destOpen && !readOnly && !running;
  const canOpenInQuery = to.connectionId === frontId;
  const lines = plan?.script.split("\n") ?? [];
  const shown = lines.slice(0, PREVIEW_LINES).join("\n");

  async function copy() {
    if (!plan) return;
    await navigator.clipboard.writeText(plan.script);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function save() {
    if (!plan) return;
    setProblem(null);
    try {
      const path = await pickSavePath("Save the sync script", `sync-${to.table}.sql`, "sql");
      if (!path) return;
      await commands.saveSyncScript(path, plan.script);
      setNotice(`Saved to ${path}.`);
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }

  async function run() {
    if (!plan || !canRun) return;
    setProblem(null);
    setNotice(null);
    const { insert, update, delete: del } = plan.counts;
    const parts = [
      insert > 0 ? `insert ${n(insert)}` : null,
      update > 0 ? `update ${n(update)}` : null,
      del > 0 ? `delete ${n(del)}` : null,
    ].filter((p) => p !== null);
    try {
      const approved = await approve({
        title: `Change the rows of ${to.schema}.${to.table} in ${nameOf(to.connectionId)}?`,
        lines: [
          `${parts.join(", ")} row${total === 1 ? "" : "s"} to make it like ${label(from)}`,
          `${n(total)} statement${total === 1 ? "" : "s"}, run in one transaction: if one fails, nothing changes`,
          ...(del > 0 ? ["Deleted rows are gone for good"] : []),
        ],
        confirm: `Write to ${toName}`,
        reason: `change the rows of ${to.schema}.${to.table}`,
      });
      if (!approved) return;
      setRunning(true);
      const statements = plan.statements.map((s) => s.sql);
      const result = await commands.applyDataSync(to.connectionId, statements);
      if (result.failed) {
        setProblem(
          failureText(result.failed.index, statements.length, errorMessage(result.failed.error)),
        );
        return;
      }
      await refreshData(to.connectionId);
      // Compare again: what the run left, if anything, is what is shown next.
      onRan();
      onClose();
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !running && onClose()}>
      <DialogContent className="max-h-[calc(100vh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Sync to {toName}</DialogTitle>
          <DialogDescription>
            Makes {label(to)} like {label(from)}, from the {n(status.differences.length)}{" "}
            differences listed. Nothing runs until you press Run.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3 text-sm">
          <span className={toTarget ? "text-muted-foreground" : "font-medium"}>{ends.source}</span>
          <SyncDirection
            ends={ends}
            direction={direction}
            disabled={running}
            onChange={(next) => {
              onDirection(next);
              setProblem(null);
              setNotice(null);
            }}
          />
          <span className={toTarget ? "font-medium" : "text-muted-foreground"}>{ends.target}</span>
          <span className="text-xs text-muted-foreground">{toName} is written to</span>
        </div>

        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1 font-medium">What to do</legend>
          {KINDS.map((kind) => (
            <label key={kind} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={kinds[kind]}
                onChange={(e) => setKinds({ ...kinds, [kind]: e.target.checked })}
              />
              {kindText(kind, fromName, toName)}
              {plan && (
                <span className="text-muted-foreground tabular-nums">
                  ({n(kinds[kind] ? plan.counts[kind] : found(kind))})
                </span>
              )}
            </label>
          ))}
        </fieldset>

        <div className="flex flex-col gap-1.5 text-xs" aria-live="polite">
          {structure.isFetching && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" /> Reading {to.schema}.{to.table}…
            </p>
          )}
          {structure.error != null && (
            <p className="text-destructive">{errorMessage(structure.error)}</p>
          )}
          {!destOpen && (
            <p role="alert" className="text-warning">
              {nameOf(to.connectionId)} is not open: open it to run the script. You can still copy
              or save it.
            </p>
          )}
          {readOnly && (
            <p role="alert" className="text-warning">
              {nameOf(to.connectionId)} is read-only (safe mode), so the script can't run there.
            </p>
          )}
          {plan?.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-warning">
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
              {w}
            </p>
          ))}
          {plan && plan.skipped.length > 0 && (
            <p className="flex items-start gap-1.5 text-warning">
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
              {n(plan.skipped.length)} row{plan.skipped.length === 1 ? "" : "s"} left out, such as
              key {plan.skipped[0]?.key.join(", ")}: {plan.skipped[0]?.reason}.
            </p>
          )}
        </div>

        {plan && (
          <div className="flex flex-col gap-1">
            <pre
              aria-label="The script"
              className="max-h-64 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed whitespace-pre"
            >
              {shown}
            </pre>
            {lines.length > PREVIEW_LINES && (
              <p className="text-[11px] text-muted-foreground">
                Showing the first {PREVIEW_LINES} of {n(lines.length)} lines; Copy, Save and Run use
                all of it.
              </p>
            )}
          </div>
        )}

        {problem !== null && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        {notice !== null && <p className="text-xs text-muted-foreground">{notice}</p>}

        <DialogFooter className="sm:flex-wrap sm:justify-between">
          <div className="flex gap-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!plan}
              onClick={() => void copy()}
            >
              {copied ? <CheckIcon /> : <CopyIcon />} Copy
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!plan}
              onClick={() => void save()}
            >
              <SaveIcon /> Save as .sql
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!plan || !canOpenInQuery}
              title={
                canOpenInQuery
                  ? "Open the script in a query tab"
                  : `A query tab runs on ${nameOf(frontId ?? "")}, not on ${nameOf(to.connectionId)}: copy or save the script instead`
              }
              onClick={() => plan && openQueryWith(plan.script)}
            >
              <SquareTerminalIcon /> Open in query tab
            </Button>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" disabled={running} onClick={onClose}>
              Close
            </Button>
            <Button type="button" disabled={!canRun} onClick={() => void run()}>
              {running && <Loader2Icon className="animate-spin" />}
              Run {total > 0 ? `${n(total)} statement${total === 1 ? "" : "s"} ` : ""}on {toName}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
