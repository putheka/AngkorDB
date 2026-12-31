import { Trash2Icon, Undo2Icon, XIcon } from "lucide-react";

import { IndexSign } from "@/components/icons/signs";
import type { ConstraintInfo, TableHealth, TableStructure, TriggerInfo } from "@/bindings";
import { Button } from "@/components/ui/button";
import type {
  NewConstraint,
  NewIndex,
  StructureEdits,
} from "@/features/structure/edit/structureEdits";
import { countedSince } from "@/features/structure/health/health";
import { Badge, Table, Th } from "@/features/structure/table";
import { formatBytes, formatCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * These lists show no column names (only screen readers get them): a name, a kind, columns and a
 * definition speak for themselves, and most tables have one or two of each.
 */

/** What the lists need to let indexes and constraints be added and dropped. */
export interface ObjectsEditing {
  edits: StructureEdits;
  onToggleDropIndex: (name: string) => void;
  onToggleDropConstraint: (name: string) => void;
  onRemoveNewIndex: (id: number) => void;
  onRemoveNewConstraint: (id: number) => void;
  onAddIndex: () => void;
  onAddConstraint: () => void;
}

/** A new index in words, like the existing ones show their definition. */
function describeIndex(i: NewIndex): string {
  const columns = i.columns
    .map((c) => `${c.isExpression ? `(${c.text})` : c.text}${c.descending ? " DESC" : ""}`)
    .join(", ");
  return `${i.unique ? "UNIQUE " : ""}${i.method} (${columns})${i.whereClause.trim() ? ` WHERE ${i.whereClause.trim()}` : ""}${i.concurrently ? " · CONCURRENTLY" : ""}`;
}

function describeConstraint(c: NewConstraint): string {
  switch (c.kind) {
    case "primaryKey":
      return `PRIMARY KEY (${c.columns.join(", ")})`;
    case "unique":
      return `UNIQUE (${c.columns.join(", ")})`;
    case "check":
      return `CHECK (${c.expression})${c.notValid ? " NOT VALID" : ""}`;
    case "foreignKey":
      return `FOREIGN KEY (${c.columns.join(", ")}) REFERENCES ${c.refSchema}.${c.refTable} (${c.refColumns.join(", ")})${c.onDelete === "noAction" ? "" : ` ON DELETE ${c.onDelete}`}${c.onUpdate === "noAction" ? "" : ` ON UPDATE ${c.onUpdate}`}${c.notValid ? " NOT VALID" : ""}`;
  }
}

const timesUsed = (scans: number | null | undefined) =>
  scans === undefined || scans === null
    ? ""
    : scans === 1
      ? "1 use"
      : `${formatCompact(scans)} uses`;

export function IndexesTable({
  structure,
  health,
  editing,
}: {
  structure: TableStructure;
  health?: TableHealth | undefined;
  editing?: ObjectsEditing;
}) {
  const added = editing?.edits.newIndexes ?? [];
  if (structure.indexes.length === 0 && added.length === 0) return null;
  const uses = new Map(health?.indexes.map((i) => [i.name, i.scans]));
  return (
    <Table label="Indexes">
      <thead className="sr-only">
        <tr>
          <Th>Name</Th>
          <Th>Method</Th>
          <Th>Columns</Th>
          <Th>Definition</Th>
          {health && <Th className="text-right">Uses</Th>}
          <Th className="text-right">Size</Th>
          {editing && <Th className="w-10" />}
        </tr>
      </thead>
      <tbody>
        {structure.indexes.map((index) => {
          const dropped = editing?.edits.droppedIndexes.includes(index.name) ?? false;
          return (
            <tr
              key={index.name}
              className={cn(
                "border-b border-border/50 align-top hover:bg-accent/30",
                dropped && "bg-destructive/10 line-through opacity-70",
              )}
            >
              <td className="w-[30%] py-1 pr-2 pl-3 font-medium whitespace-nowrap">
                <span className="mr-1.5 inline-flex align-[-2px]">
                  <IndexSign primary={index.primary} unique={index.unique} />
                </span>
                {index.name}
                <span className="ml-1.5">
                  {index.primary && <Badge>primary key</Badge>}
                  {index.unique && !index.primary && <Badge>unique</Badge>}
                  {index.partial && <Badge>partial</Badge>}
                  {!index.valid && <Badge tone="warn">invalid</Badge>}
                </span>
              </td>
              <td className="w-[12%] px-2 py-1 whitespace-nowrap">{index.method}</td>
              <td className="w-[20%] px-2 py-1 font-mono">{index.columns.join(", ")}</td>
              <td
                className="w-[38%] max-w-0 truncate px-2 py-1 font-mono text-muted-foreground"
                title={index.definition}
              >
                {index.definition}
                {index.comment && <div className="font-sans">{index.comment}</div>}
              </td>
              {health && (
                <td
                  className="px-2 py-1 text-right whitespace-nowrap text-muted-foreground tabular-nums"
                  title={`Used by queries ${countedSince(health)}`}
                >
                  {timesUsed(uses.get(index.name))}
                </td>
              )}
              <td className="px-2 py-1 text-right whitespace-nowrap tabular-nums">
                {formatBytes(index.sizeBytes)}
              </td>
              {editing && (
                <td className="px-2 py-1">
                  {/* An index that backs a constraint goes with the constraint. */}
                  {index.constraint === null && (
                    <Button
                      size="icon-xs"
                      className="-my-1"
                      variant="ghost"
                      aria-label={dropped ? `Keep index ${index.name}` : `Drop index ${index.name}`}
                      onClick={() => editing.onToggleDropIndex(index.name)}
                    >
                      {dropped ? <Undo2Icon /> : <Trash2Icon />}
                    </Button>
                  )}
                </td>
              )}
            </tr>
          );
        })}
        {added.map((index) => (
          <tr key={index.id} className="border-b border-border/50 bg-success-solid/10 align-top">
            <td className="w-[30%] py-1 pr-2 pl-3 font-medium whitespace-nowrap">
              <span className="mr-1.5 inline-flex align-[-2px]">
                <IndexSign primary={false} unique={index.unique} />
              </span>
              {index.name.trim() || (
                <span className="text-muted-foreground">named by the server</span>
              )}
              <span className="ml-1.5">
                <Badge>new</Badge>
              </span>
            </td>
            <td className="w-[12%] px-2 py-1 whitespace-nowrap">{index.method}</td>
            <td className="px-2 py-1 font-mono">
              {index.columns.map((c) => (c.isExpression ? `(${c.text})` : c.text)).join(", ")}
            </td>
            <td
              className="w-[38%] max-w-0 truncate px-2 py-1 font-mono text-muted-foreground"
              title={describeIndex(index)}
            >
              {describeIndex(index)}
            </td>
            {health && <td className="px-2 py-1" />}
            <td className="px-2 py-1" />
            {editing && (
              <td className="px-2 py-1">
                <Button
                  size="icon-xs"
                  className="-my-1"
                  variant="ghost"
                  aria-label="Remove the new index"
                  onClick={() => editing.onRemoveNewIndex(index.id)}
                >
                  <XIcon />
                </Button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

const KIND_LABELS: Record<ConstraintInfo["kind"], string> = {
  primaryKey: "Primary key",
  foreignKey: "Foreign key",
  unique: "Unique",
  check: "Check",
  exclusion: "Exclusion",
};

export function ConstraintsTable({
  structure,
  editing,
}: {
  structure: TableStructure;
  editing?: ObjectsEditing;
}) {
  const added = editing?.edits.newConstraints ?? [];
  if (structure.constraints.length === 0 && added.length === 0) return null;
  return (
    <Table label="Constraints">
      <thead className="sr-only">
        <tr>
          <Th>Name</Th>
          <Th>Type</Th>
          <Th>Columns</Th>
          <Th>Definition</Th>
          {editing && <Th className="w-10" />}
        </tr>
      </thead>
      <tbody>
        {structure.constraints.map((c) => {
          const dropped = editing?.edits.droppedConstraints.includes(c.name) ?? false;
          return (
            <tr
              key={c.name}
              className={cn(
                "border-b border-border/50 align-top hover:bg-accent/30",
                dropped && "bg-destructive/10 line-through opacity-70",
              )}
            >
              <td className="w-[30%] py-1 pr-2 pl-3 font-medium whitespace-nowrap">
                {c.name}
                <span className="ml-1.5">
                  {c.deferrable && (
                    <Badge>{c.initiallyDeferred ? "deferrable, deferred" : "deferrable"}</Badge>
                  )}
                  {!c.validated && <Badge tone="warn">not validated</Badge>}
                </span>
              </td>
              <td className="w-[12%] px-2 py-1 whitespace-nowrap">{KIND_LABELS[c.kind]}</td>
              <td className="w-[20%] px-2 py-1 font-mono">{c.columns.join(", ")}</td>
              <td
                className="w-[38%] max-w-0 truncate px-2 py-1 font-mono text-muted-foreground"
                title={c.definition}
              >
                {c.definition}
                {c.comment && <div className="font-sans">{c.comment}</div>}
              </td>
              {editing && (
                <td className="px-2 py-1">
                  <Button
                    size="icon-xs"
                    className="-my-1"
                    variant="ghost"
                    aria-label={dropped ? `Keep constraint ${c.name}` : `Drop constraint ${c.name}`}
                    onClick={() => editing.onToggleDropConstraint(c.name)}
                  >
                    {dropped ? <Undo2Icon /> : <Trash2Icon />}
                  </Button>
                </td>
              )}
            </tr>
          );
        })}
        {added.map((c) => (
          <tr key={c.id} className="border-b border-border/50 bg-success-solid/10 align-top">
            <td className="w-[30%] py-1 pr-2 pl-3 font-medium whitespace-nowrap">
              {c.name.trim() || <span className="text-muted-foreground">named by the server</span>}
              <span className="ml-1.5">
                <Badge>new</Badge>
              </span>
            </td>
            <td className="px-2 py-1">
              {
                KIND_LABELS[
                  c.kind === "check"
                    ? "check"
                    : c.kind === "foreignKey"
                      ? "foreignKey"
                      : c.kind === "unique"
                        ? "unique"
                        : "primaryKey"
                ]
              }
            </td>
            <td className="px-2 py-1 font-mono">
              {c.kind === "check" ? "" : c.columns.join(", ")}
            </td>
            <td
              className="w-[38%] max-w-0 truncate px-2 py-1 font-mono text-muted-foreground"
              title={describeConstraint(c)}
            >
              {describeConstraint(c)}
            </td>
            {editing && (
              <td className="px-2 py-1">
                <Button
                  size="icon-xs"
                  className="-my-1"
                  variant="ghost"
                  aria-label="Remove the new constraint"
                  onClick={() => editing.onRemoveNewConstraint(c.id)}
                >
                  <XIcon />
                </Button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

const STATE_LABELS: Record<TriggerInfo["state"], string | null> = {
  enabled: null,
  disabled: "disabled",
  replica: "replica only",
  always: "always",
};

export function TriggersTable({ structure }: { structure: TableStructure }) {
  if (structure.triggers.length === 0) return null;
  return (
    <Table label="Triggers">
      <thead className="sr-only">
        <tr>
          <Th>Name</Th>
          <Th>When</Th>
          <Th>Function</Th>
          <Th>Definition</Th>
        </tr>
      </thead>
      <tbody>
        {structure.triggers.map((t) => {
          const state = STATE_LABELS[t.state];
          return (
            <tr key={t.name} className="border-b border-border/50 align-top hover:bg-accent/30">
              <td className="w-[30%] py-1 pr-2 pl-3 font-medium whitespace-nowrap">
                {t.name}
                {state && (
                  <span className="ml-1.5">
                    <Badge tone={t.state === "disabled" ? "warn" : undefined}>{state}</Badge>
                  </span>
                )}
              </td>
              <td className="w-[20%] px-2 py-1 whitespace-nowrap">
                {t.timing} {t.events.join(" OR ")}{" "}
                <span className="text-muted-foreground">
                  {t.perRow ? "for each row" : "for each statement"}
                </span>
              </td>
              <td className="w-[20%] px-2 py-1 font-mono">{t.function}()</td>
              <td
                className="w-[38%] max-w-0 truncate px-2 py-1 font-mono text-muted-foreground"
                title={t.definition}
              >
                {t.definition}
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
