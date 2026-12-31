import { useQuery } from "@tanstack/react-query";
import { Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  buildSpec,
  checkCompare,
  checkFilter,
  checkPick,
  defaultColumns,
} from "@/features/compare/compareSetup";
import { useCompareRuns } from "@/features/compare/compareRuns";
import { useConnections } from "@/features/connections/useConnections";
import { schemaKey } from "@/features/sidebar/useSchema";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";
import type { CompareSeed } from "@/stores/compareDialog";

/**
 * "Compare data…": pick the table to compare with (in this connection or another open one),
 * check the two can be matched by primary key, choose the columns and a filter, and open a
 * Compare tab for it (ANG-113).
 */
export function CompareDialog({
  connectionId,
  seed,
  onClose,
}: {
  connectionId: string;
  seed: CompareSeed;
  onClose: () => void;
}) {
  const openIds = useSessionStore((s) => s.openIds);
  const connections = useConnections().data ?? [];
  const nameOf = (id: string) => connections.find((c) => c.id === id)?.name ?? id;
  const databaseOf = useCurrentDatabase((s) => s.byConnection);

  const [targetConnection, setTargetConnection] = useState(connectionId);
  const [schemaPick, setSchemaPick] = useState(seed.schema);
  const [tablePick, setTablePick] = useState(seed.table);
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [where, setWhere] = useState("");
  const [error, setError] = useState<string | null>(null);

  const schemas = useQuery({
    queryKey: [...schemaKey(targetConnection), "schemas"],
    queryFn: () => commands.listSchemas(targetConnection, false),
  });
  // The pick if it exists on the chosen connection, else the same name as the source's, else the first.
  const schemaNames = schemas.data?.map((s) => s.name) ?? [];
  const schema = schemaNames.includes(schemaPick)
    ? schemaPick
    : (schemaNames.find((n) => n === seed.schema) ?? schemaNames[0] ?? null);

  const objects = useQuery({
    queryKey: [...schemaKey(targetConnection), "objects", schema],
    queryFn: () => commands.listObjects(targetConnection, schema ?? "public"),
    enabled: schema !== null,
  });
  const tables = (objects.data ?? []).filter(
    (o) => o.kind === "table" || o.kind === "partitionedTable",
  );
  const table = tables.some((t) => t.name === tablePick)
    ? tablePick
    : (tables.find((t) => t.name === seed.table)?.name ?? tables[0]?.name ?? null);

  const source = { connectionId, schema: seed.schema, table: seed.table };
  const target = schema && table ? { connectionId: targetConnection, schema, table } : null;
  const pickProblem = checkPick(source, target);

  const sourceStructure = useQuery({
    queryKey: [...schemaKey(connectionId), "structure", seed.schema, seed.table],
    queryFn: () => commands.tableStructure(connectionId, seed.schema, seed.table),
  });
  const targetStructure = useQuery({
    queryKey: [...schemaKey(targetConnection), "structure", schema, table],
    queryFn: () => commands.tableStructure(targetConnection, schema ?? "", table ?? ""),
    enabled: target !== null,
  });

  const check = useMemo(
    () =>
      sourceStructure.data && targetStructure.data && target
        ? checkCompare(sourceStructure.data, targetStructure.data)
        : null,
    // The target is derived from the same values as the structure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sourceStructure.data, targetStructure.data],
  );
  const columns = check ? defaultColumns(check).filter((c) => !unchecked.has(c)) : [];
  const filterProblem = checkFilter(where);
  const differing = check?.shared.filter((c) => c.differs) ?? [];

  const reading = targetStructure.isFetching || sourceStructure.isFetching;
  const readError = sourceStructure.error ?? targetStructure.error;
  const canStart =
    target !== null &&
    pickProblem === null &&
    check !== null &&
    check.problems.length === 0 &&
    filterProblem === null &&
    !reading;

  const start = () => {
    if (!check || !target) return;
    const spec = buildSpec(check, {
      source: {
        schema: seed.schema,
        table: seed.table,
        connectionName: nameOf(connectionId),
      },
      target: {
        connectionId: target.connectionId,
        connectionName: nameOf(target.connectionId),
        schema: target.schema,
        table: target.table,
      },
      columns,
      where,
    });
    if ("error" in spec) {
      setError(spec.error);
      return;
    }
    const tabId = useTabsStore.getState().openCompare(spec);
    // The tab starts the comparison by itself, once.
    useCompareRuns.getState().update(tabId, { connectionId, autoStart: true });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Compare data</DialogTitle>
          <DialogDescription>
            Rows of{" "}
            <span className="font-mono">
              {seed.schema}.{seed.table}
            </span>{" "}
            in {nameOf(connectionId)} against another table, matched by primary key. Nothing is
            changed.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Connection">
            <Select
              value={targetConnection}
              onValueChange={(v) => {
                setTargetConnection(v);
                setError(null);
              }}
            >
              <SelectTrigger size="sm" aria-label="Connection to compare with" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {openIds.map((id) => (
                  <SelectItem key={id} value={id}>
                    {nameOf(id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Database">
            <Input
              readOnly
              aria-label="Database"
              value={databaseOf[targetConnection] ?? "the connection's database"}
              className="h-8 text-xs"
              title="Another database on the same server: open it as its own connection first"
            />
          </Field>
          <Field label="Schema">
            <Select value={schema ?? ""} onValueChange={setSchemaPick}>
              <SelectTrigger size="sm" aria-label="Schema to compare with" className="w-full">
                <SelectValue placeholder="Schema" />
              </SelectTrigger>
              <SelectContent>
                {schemaNames.map((n) => (
                  <SelectItem key={n} value={n}>
                    {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Table">
            <Select value={table ?? ""} onValueChange={setTablePick}>
              <SelectTrigger size="sm" aria-label="Table to compare with" className="w-full">
                <SelectValue placeholder="Table" />
              </SelectTrigger>
              <SelectContent>
                {tables.map((t) => (
                  <SelectItem key={t.name} value={t.name}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <p className="-mt-1 text-[11px] text-muted-foreground">
          Another database on the same server? Open it as its own connection, then pick it here.
        </p>

        <div aria-live="polite" className="flex flex-col gap-2 text-xs">
          {reading && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" /> Reading both tables…
            </p>
          )}
          {readError != null && <p className="text-destructive">{errorMessage(readError)}</p>}
          {pickProblem !== null && table !== null && (
            <p className="text-destructive">{pickProblem}</p>
          )}
          {pickProblem === null &&
            check?.problems.map((p) => (
              <p key={p} role="alert" className="flex items-start gap-1.5 text-destructive">
                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                {p}
              </p>
            ))}
          {pickProblem === null && check && check.problems.length === 0 && (
            <>
              <p>
                Matched by primary key: <span className="font-mono">{check.key.join(", ")}</span>
              </p>
              {check.onlySource.length > 0 && (
                <Note>
                  Only in the source, not compared:{" "}
                  <span className="font-mono">{check.onlySource.join(", ")}</span>
                </Note>
              )}
              {check.onlyTarget.length > 0 && (
                <Note>
                  Only in the target, not compared:{" "}
                  <span className="font-mono">{check.onlyTarget.join(", ")}</span>
                </Note>
              )}
              {differing.length > 0 && (
                <Note>
                  Different types, compared as text:{" "}
                  <span className="font-mono">
                    {differing
                      .map((c) => `${c.name} (${c.sourceType} / ${c.targetType})`)
                      .join(", ")}
                  </span>
                </Note>
              )}

              <fieldset className="mt-1 flex flex-col gap-1.5">
                <legend className="mb-1 font-medium">Columns to compare</legend>
                <div className="flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
                  {defaultColumns(check).map((name) => (
                    <label key={name} className="flex items-center gap-1.5 font-mono">
                      <input
                        type="checkbox"
                        checked={!unchecked.has(name)}
                        onChange={(e) => {
                          const next = new Set(unchecked);
                          if (e.target.checked) next.delete(name);
                          else next.add(name);
                          setUnchecked(next);
                        }}
                      />
                      {name}
                    </label>
                  ))}
                  {defaultColumns(check).length === 0 && (
                    <span className="text-muted-foreground">
                      Only the key is shared: rows are told apart as present or missing.
                    </span>
                  )}
                </div>
              </fieldset>
            </>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="compare-where" className="text-xs">
            Only rows where (optional, applied to both tables)
          </Label>
          <Input
            id="compare-where"
            value={where}
            onChange={(e) => {
              setWhere(e.target.value);
              setError(null);
            }}
            placeholder="created_at >= '2024-01-01'"
            className="font-mono text-xs"
            aria-invalid={filterProblem !== null}
          />
          {filterProblem !== null && (
            <p role="alert" className="text-xs text-destructive">
              {filterProblem}
            </p>
          )}
        </div>
        {error !== null && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!canStart} onClick={start}>
            Compare
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}
