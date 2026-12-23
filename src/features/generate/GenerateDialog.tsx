import { useQuery } from "@tanstack/react-query";
import { CopyIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";

import type { GeneratorPlan, PlanColumn } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  DEFAULT_ROWS,
  MAX_ROWS,
  PREVIEW_ROWS,
  defaultForm,
  defaultSpec,
  fkKey,
  insertSql,
  kindsFor,
  newSeed,
  preview,
  resolve,
  warnings,
  type ColumnEdit,
  type GenerateForm,
  type Warning,
} from "@/features/generate/generateForm";
import { KIND_LABELS, type GeneratorKind } from "@/features/generate/generators";
import { guessPlan } from "@/features/generate/guess";
import type { ColumnChoice, ParentChoice } from "@/features/generate/rowGenerator";
import { NumField, SpecOptions } from "@/features/generate/SpecOptions";
import { errorDetails, errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { qualifiedName, quoteIdent } from "@/lib/sql";
import { cn } from "@/lib/utils";
import type { GenerateSeed } from "@/stores/generateDialog";

const SELECT = "h-7 w-44 rounded-md border bg-background px-1.5 text-xs";

interface Props {
  connectionId: string;
  seed: GenerateSeed;
  onClose: () => void;
}

/** Say how many rows, how each column is filled, and see the rows and the INSERT before anything is written. */
export function GenerateDialog({ connectionId, seed, onClose }: Props) {
  const plan = useQuery({
    queryKey: ["generator-plan", connectionId, seed.schema, seed.table],
    queryFn: () => commands.generatorPlan(connectionId, seed.schema, seed.table),
    retry: false,
    // The parent rows it samples change as the database does.
    gcTime: 0,
    staleTime: 0,
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Generate rows for {seed.table}</DialogTitle>
          <DialogDescription>
            Test data made from the table&apos;s columns and constraints. The same seed gives the
            same rows.
          </DialogDescription>
        </DialogHeader>

        {plan.isPending && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" /> Reading the table…
          </p>
        )}
        {plan.isError && (
          <div role="alert" className="text-xs">
            <p className="font-medium text-destructive">{errorMessage(plan.error)}</p>
            {errorDetails(plan.error).map((line) => (
              <p key={line} className="text-muted-foreground">
                {line}
              </p>
            ))}
          </div>
        )}
        {plan.data && <Editor plan={plan.data} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ plan, onClose }: { plan: GeneratorPlan; onClose: () => void }) {
  const [now] = useState(() => new Date());
  const [form, setForm] = useState<GenerateForm>(() => defaultForm(newSeed()));
  const [copied, setCopied] = useState(false);

  const guess = useMemo(() => guessPlan(plan, now), [plan, now]);
  const resolved = useMemo(() => resolve(guess, form), [guess, form]);
  const shown = useMemo(() => preview(resolved.input), [resolved]);
  const problems = useMemo(() => warnings(plan, resolved, form), [plan, resolved, form]);
  const sql = useMemo(
    () =>
      shown.ok
        ? insertSql(qualifiedName(plan.schema, plan.table), shown.names, shown.rows, quoteIdent)
        : "",
    [shown, plan.schema, plan.table],
  );

  const edit = (key: string, patch: ColumnEdit) =>
    setForm((f) => ({ ...f, edits: { ...f.edits, [key]: { ...f.edits[key], ...patch } } }));
  const set = (patch: Partial<GenerateForm>) => setForm((f) => ({ ...f, ...patch }));

  const columns = new Map(plan.columns.map((c) => [c.name, c]));
  const choices = new Map(resolved.choices.map((c) => [c.column, c]));
  const parentOf = new Map(resolved.parents.flatMap((p) => p.columns.map((c) => [c, p] as const)));
  const shownParents = new Set<string>();
  const forColumn = (name: string | null) => problems.filter((p) => p.column === name);

  function copy() {
    navigator.clipboard
      .writeText(sql)
      .then(() => setCopied(true))
      .catch(() => undefined);
  }

  const errors = problems.filter((p) => p.level === "error");
  const others = problems.filter((p) => p.level === "warning");

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <div className="flex flex-col gap-1">
          <Label>Rows</Label>
          <NumField
            label="Rows"
            value={form.rowCount}
            onCommit={(rowCount) => set({ rowCount: Math.trunc(rowCount) })}
            className="w-28"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label>Seed</Label>
          <NumField
            label="Seed"
            value={form.seed}
            onCommit={(seedValue) => set({ seed: Math.max(0, Math.trunc(seedValue)) })}
            className="w-32"
          />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => set({ seed: newSeed() })}>
          New seed
        </Button>
        <span className="pb-1.5 text-muted-foreground">
          Up to {MAX_ROWS.toLocaleString("en-US")} rows (now {DEFAULT_ROWS} to start).
        </span>
      </div>

      {problems.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs" aria-label="Warnings">
          {[...errors, ...others].map((p, i) => (
            <li
              key={`${p.level}:${p.column}:${i}`}
              className={cn(
                "flex items-start gap-1.5",
                p.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-300",
              )}
            >
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>{p.message}</span>
            </li>
          ))}
        </ul>
      )}

      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">Columns</h3>
        <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-md border">
          {plan.columns.map((column) => {
            const parent = parentOf.get(column.name);
            if (parent) {
              if (shownParents.has(parent.name)) return null;
              shownParents.add(parent.name);
              return (
                <ParentRow
                  key={parent.name}
                  parent={parent}
                  problems={forColumn(parent.columns.join(", "))}
                  onNullRate={(rate) => edit(fkKey(parent.name), { nullRate: rate })}
                />
              );
            }
            const choice = choices.get(column.name);
            const info = columns.get(column.name);
            if (!choice || !info) return null;
            return (
              <ColumnRow
                key={column.name}
                column={info}
                choice={choice}
                problems={forColumn(column.name)}
                onKind={(kind) => edit(column.name, { spec: defaultSpec(kind, info, now) })}
                onSpec={(spec) => edit(column.name, { spec })}
                onNullRate={(rate) => edit(column.name, { nullRate: rate })}
              />
            );
          })}
        </ul>
      </section>

      <section className="flex min-w-0 flex-col gap-1">
        <h3 className="text-sm font-medium">
          Preview{" "}
          <span className="font-normal text-muted-foreground">first {PREVIEW_ROWS} rows</span>
        </h3>
        {shown.ok ? (
          <div className="max-h-64 overflow-auto rounded-md border">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-muted text-left">
                <tr>
                  {shown.names.map((name) => (
                    <th key={name} className="border-b px-2 py-1 font-medium whitespace-nowrap">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.rows.map((row, r) => (
                  <tr key={r} className="odd:bg-muted/30">
                    {row.map((value, c) => (
                      <td
                        key={shown.names[c]}
                        className="max-w-64 truncate px-2 py-1 font-mono whitespace-nowrap"
                        title={value ?? "NULL"}
                      >
                        {value === null ? (
                          <span className="text-muted-foreground italic">NULL</span>
                        ) : (
                          value
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive"
          >
            {shown.message}
          </p>
        )}
      </section>

      {shown.ok && (
        <section className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">
              The first INSERT{" "}
              <span className="font-normal text-muted-foreground">
                {shown.rows.length} of {form.rowCount.toLocaleString("en-US")} rows
              </span>
            </h3>
            <Button type="button" variant="ghost" size="xs" onClick={copy}>
              <CopyIcon />
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-xs">
            {sql}
          </pre>
        </section>
      )}

      <DialogFooter className="items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          This shows what would be written. Nothing is written to the table yet.
        </p>
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
    </>
  );
}

function Flags({ problems }: { problems: Warning[] }) {
  if (problems.length === 0) return null;
  const error = problems.some((p) => p.level === "error");
  return (
    <TriangleAlertIcon
      aria-label={error ? "Error" : "Warning"}
      className={cn(
        "size-3.5 shrink-0",
        error ? "text-destructive" : "text-amber-700 dark:text-amber-300",
      )}
    />
  );
}

function NullRate({
  rate,
  onChange,
  disabled,
}: {
  rate: number;
  onChange: (rate: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex shrink-0 items-center gap-1 text-muted-foreground">
      NULL
      <span className={cn(disabled && "pointer-events-none opacity-50")}>
        <NumField
          label="Percent NULL"
          value={Math.round(rate * 100)}
          onCommit={(n) => onChange(Math.min(1, Math.max(0, n / 100)))}
          className="w-14"
        />
      </span>
      %
    </label>
  );
}

function ColumnRow({
  column,
  choice,
  problems,
  onKind,
  onSpec,
  onNullRate,
}: {
  column: PlanColumn;
  choice: ColumnChoice;
  problems: Warning[];
  onKind: (kind: GeneratorKind) => void;
  onSpec: (spec: ColumnChoice["spec"]) => void;
  onNullRate: (rate: number) => void;
}) {
  const kinds = kindsFor(column);
  const kind = choice.spec.kind;
  const id = `generate-kind-${column.name}`;
  const skipped = kind === "skip" || kind === "null";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5 text-xs">
      <div className="flex w-48 min-w-0 shrink-0 items-center gap-1.5">
        <Flags problems={problems} />
        <label htmlFor={id} className="min-w-0">
          <span className="block truncate font-mono font-medium" title={column.name}>
            {column.name}
          </span>
          <span className="block truncate text-muted-foreground" title={column.typeName}>
            {column.typeName}
            {!column.nullable && " · NOT NULL"}
          </span>
        </label>
      </div>
      <select
        id={id}
        className={SELECT}
        value={kind}
        onChange={(e) => onKind(e.target.value as GeneratorKind)}
      >
        {!kinds.includes(kind) && <option value={kind}>{KIND_LABELS[kind]}</option>}
        {kinds.map((k) => (
          <option key={k} value={k}>
            {KIND_LABELS[k]}
          </option>
        ))}
      </select>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <SpecOptions spec={choice.spec} onChange={onSpec} />
      </div>
      <NullRate rate={choice.nullRate} onChange={onNullRate} disabled={skipped} />
    </li>
  );
}

function ParentRow({
  parent,
  problems,
  onNullRate,
}: {
  parent: ParentChoice;
  problems: Warning[];
  onNullRate: (rate: number) => void;
}) {
  const label = parent.columns.join(", ");
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5 text-xs">
      <div className="flex w-48 min-w-0 shrink-0 items-center gap-1.5">
        <Flags problems={problems} />
        <div className="min-w-0">
          <span className="block truncate font-mono font-medium" title={label}>
            {label}
          </span>
          <span className="block truncate text-muted-foreground">foreign key</span>
        </div>
      </div>
      <p className="min-w-0 flex-1 text-muted-foreground">
        Points at an existing row of <span className="font-mono">{parent.table}</span> (
        {parent.keys.length.toLocaleString("en-US")} read)
      </p>
      {parent.nullable && <NullRate rate={parent.nullRate} onChange={onNullRate} />}
    </li>
  );
}
