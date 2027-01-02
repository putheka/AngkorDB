import { BusyLabel } from "@/components/BusyLabel";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRightIcon, PlusIcon, XIcon } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet } from "@/components/ui/sheet";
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
  blankColumn,
  filledIn,
  formProblems,
  presetColumn,
  PRESETS,
  renamed,
  toOperation,
  type ColumnDraft,
  type IdentityChoice,
} from "@/features/objects/createTable";
import { runObjectOperation } from "@/features/objects/runObjectOperation";
import { quotingHint, suggestColumn } from "@/features/objects/suggestColumn";
import { SqlText } from "@/features/query/SqlText";
import { useWriteApproval } from "@/features/safety/approval";
import { keyText } from "@/features/shortcuts/keys";
import { useObjects } from "@/features/sidebar/useSchema";
import { nextEditId } from "@/features/structure/edit/structureEditStore";
import { TypeField } from "@/features/structure/edit/TypeField";
import { errorDetails, errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { withMainKey } from "@/lib/platform";
import { cn } from "@/lib/utils";

interface Props {
  connectionId: string;
  schema: string;
  onClose: () => void;
}

/**
 * A new table on one sheet (ANG-226): name, columns and key, with the SQL it will run beside them.
 * Return goes to the next column, ⌘Return creates. The type follows the name of a column until one
 * is chosen, and says so; a link to another table is only offered.
 */
export function CreateTableDialog({ connectionId, schema, onClose }: Props) {
  const { name: connectionName, approve } = useWriteApproval(connectionId);
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [columns, setColumns] = useState<ColumnDraft[]>(() => [presetColumn("id", nextEditId())]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const form = useRef<HTMLFormElement>(null);
  /** The column that was added last: it takes the focus. */
  const [added, setAdded] = useState<number | null>(null);

  const known = useQuery({
    queryKey: ["schema", connectionId, "completion"],
    queryFn: () => commands.completionSchema(connectionId),
    staleTime: 5 * 60_000,
  });
  const tables = useMemo(
    () => known.data?.tables.filter((t) => /table$/i.test(t.kind)) ?? [],
    [known.data],
  );
  const enums = useMemo(() => known.data?.enums.map((e) => e.typeName) ?? [], [known.data]);
  const objects = useObjects(connectionId, schema);
  const taken = useMemo(
    () =>
      new Set(
        (objects.data ?? [])
          .filter((o) => o.kind !== "function" && o.kind !== "procedure")
          .map((o) => o.name),
      ),
    [objects.data],
  );

  const problems = useMemo(() => formProblems(name, columns, taken), [name, columns, taken]);
  const operation = useMemo(
    () => toOperation(schema, name, comment, columns),
    [schema, name, comment, columns],
  );
  const preview = useQuery({
    queryKey: ["object-preview", connectionId, JSON.stringify(operation)],
    queryFn: () => commands.previewObjectOperation(connectionId, operation),
    enabled: problems.length === 0,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const change = (id: number, patch: Partial<ColumnDraft>) =>
    setColumns((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const rename = (id: number, to: string) =>
    setColumns((list) => list.map((c) => (c.id === id ? renamed(c, to, tables, schema) : c)));

  const focusOn = (selector: string) =>
    form.current?.querySelector<HTMLInputElement>(selector)?.focus();
  const focusName = (id: number | undefined) => focusOn(`[data-column="${id}"]`);
  const add = (column: ColumnDraft, after = columns.length - 1) => {
    setColumns((list) => [...list.slice(0, after + 1), column, ...list.slice(after + 1)]);
    setAdded(column.id);
  };
  /** To the column below, or a new one. There is never more than one empty column in the way. */
  const goOn = (index: number) => {
    const next = columns[index + 1];
    if (next?.name.trim() === "") focusName(next.id);
    else if (index < 0 || columns[index]?.name.trim() !== "") add(blankColumn(nextEditId()), index);
  };
  const remove = (index: number) => {
    focusName((columns[index + 1] ?? columns[index - 1])?.id);
    setColumns((list) => list.filter((_c, i) => i !== index));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (withMainKey(e)) {
      e.preventDefault();
      void create();
      return;
    }
    // On a button Return presses it. In a field it would send the form.
    if (!(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const row = e.target.closest<HTMLElement>("[data-row]")?.dataset["row"];
    goOn(row === undefined ? columns.length - 1 : Number(row));
  };

  const create = async () => {
    if (problems.length > 0 || creating) return;
    const count = filledIn(columns).length;
    setCreating(true);
    setError(null);
    try {
      const approved = await approve({
        title: `Create ${schema}.${name.trim()} on ${connectionName}?`,
        lines: [`${count} ${count === 1 ? "column" : "columns"}`],
        confirm: `Create ${name.trim()}`,
        reason: `create the table ${name.trim()} on ${connectionName}`,
      });
      if (!approved) return;
      await runObjectOperation(connectionId, operation);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setCreating(false);
    }
  };

  const used = new Set(columns.map((c) => c.name.trim()));
  const isTaken = taken.has(name.trim());
  const twice = (c: ColumnDraft) =>
    c.name.trim() !== "" &&
    columns.some((other) => other.id !== c.id && other.name.trim() === c.name.trim());
  return (
    <Sheet onClose={onClose} wide="extra">
      <form
        ref={form}
        className="flex min-h-0 flex-col gap-4"
        onKeyDown={onKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <DialogHeader>
          <DialogTitle>New table in {schema}</DialogTitle>
          <DialogDescription>
            {keyText("Return adds the next column, ⌘Return creates the table.")}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="table-name">Name</Label>
                <Input
                  id="table-name"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="orders"
                  aria-invalid={isTaken}
                  aria-describedby="table-name-note"
                />
                <div id="table-name-note" aria-live="polite" className="text-xs empty:hidden">
                  {isTaken ? (
                    <p className="text-destructive">
                      {schema} already has something called {name.trim()}.
                    </p>
                  ) : (
                    <QuotingNote
                      name={name}
                      onUse={(plain) => {
                        // Here and below: the button goes, and the focus must not go with it.
                        focusOn("#table-name");
                        setName(plain);
                      }}
                    />
                  )}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="table-comment">Comment</Label>
                <Input
                  id="table-comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="optional"
                />
              </div>
            </div>

            <div className="overflow-x-auto rounded-md border">
              <table aria-label="Columns" className="w-full border-collapse text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="px-2 py-1 font-medium">Name</th>
                    <th className="px-2 py-1 font-medium">Type</th>
                    <th className="px-2 py-1 font-medium">Null</th>
                    <th className="px-2 py-1 font-medium">Default</th>
                    <th className="px-2 py-1 font-medium">Identity</th>
                    <th className="px-2 py-1 font-medium">Key</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {columns.map((c, i) => (
                    <tr key={c.id} data-row={i} className="border-t align-top">
                      <td className="px-1 py-1">
                        <Input
                          aria-label={`Name of column ${i + 1}`}
                          data-column={c.id}
                          autoFocus={c.id === added}
                          value={c.name}
                          onChange={(e) => rename(c.id, e.target.value)}
                          aria-invalid={twice(c)}
                          aria-describedby={`column-${c.id}-name-note`}
                          className="h-7 min-w-28 text-xs md:text-xs"
                        />
                        <div
                          id={`column-${c.id}-name-note`}
                          aria-live="polite"
                          className="max-w-44 px-1 pt-1 text-2xs empty:hidden"
                        >
                          {twice(c) ? (
                            <p className="text-destructive">Another column has this name.</p>
                          ) : (
                            <QuotingNote
                              name={c.name}
                              onUse={(to) => {
                                focusName(c.id);
                                rename(c.id, to);
                              }}
                            />
                          )}
                        </div>
                      </td>
                      <td className="px-1 py-1">
                        <TypeField
                          aria-label={`Type of column ${i + 1}`}
                          aria-describedby={`column-${c.id}-type-note`}
                          data-column-type={c.id}
                          value={c.typeName}
                          extra={enums}
                          onChange={(typeName) => change(c.id, { typeName, ownType: true })}
                          className="h-7 min-w-32 text-xs md:text-xs"
                        />
                        <div
                          id={`column-${c.id}-type-note`}
                          aria-live="polite"
                          className="flex flex-col items-start px-1 pt-1 text-2xs text-muted-foreground empty:hidden"
                        >
                          <TypeNote
                            column={c}
                            suggestion={suggestColumn(c.name, tables, schema)}
                            onLink={(references) => {
                              focusOn(`[data-column-type="${c.id}"]`);
                              change(c.id, { references });
                            }}
                          />
                        </div>
                      </td>
                      <td className="px-2 pt-2">
                        <input
                          type="checkbox"
                          aria-label={`Column ${i + 1} allows null`}
                          checked={c.nullable && !c.primaryKey}
                          disabled={c.primaryKey}
                          onChange={(e) => change(c.id, { nullable: e.target.checked })}
                        />
                      </td>
                      <td className="px-1 py-1">
                        <Input
                          aria-label={`Default of column ${i + 1}`}
                          value={c.identity === "none" ? c.defaultValue : ""}
                          disabled={c.identity !== "none"}
                          onChange={(e) => change(c.id, { defaultValue: e.target.value })}
                          placeholder="none"
                          className="h-7 min-w-24 font-mono text-xs md:text-xs"
                        />
                      </td>
                      <td className="px-1 py-1">
                        <Select
                          value={c.identity}
                          onValueChange={(v) => change(c.id, { identity: v as IdentityChoice })}
                        >
                          <SelectTrigger
                            size="sm"
                            aria-label={`Identity of column ${i + 1}`}
                            className="h-7 w-28 text-xs"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">no</SelectItem>
                            <SelectItem value="always">always</SelectItem>
                            <SelectItem value="byDefault">by default</SelectItem>
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="px-2 pt-2">
                        <input
                          type="checkbox"
                          aria-label={`Column ${i + 1} is part of the key`}
                          checked={c.primaryKey}
                          onChange={(e) => change(c.id, { primaryKey: e.target.checked })}
                        />
                      </td>
                      <td className="px-1 py-1">
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={`Remove column ${i + 1}`}
                          onClick={() => remove(i)}
                        >
                          <XIcon />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => goOn(columns.length - 1)}
              >
                <PlusIcon /> Column
              </Button>
              {PRESETS.filter((p) => !used.has(p.id)).map((p) => (
                <Button
                  key={p.id}
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => add(presetColumn(p.id, nextEditId()))}
                >
                  <PlusIcon /> {p.label}
                </Button>
              ))}
            </div>
          </div>
          <section aria-label="SQL" className="flex min-w-0 flex-col gap-2">
            <h3 className="text-sm font-medium">SQL it runs</h3>
            {preview.data && (
              <pre
                className={cn(
                  "rounded-md border bg-muted/30 p-3 text-xs leading-relaxed wrap-break-word whitespace-pre-wrap select-text",
                  problems.length > 0 && "opacity-50",
                )}
              >
                <SqlText code={preview.data.sql} />
              </pre>
            )}
            {problems.length > 0 && (
              <ul role="status" className="flex flex-col gap-1 text-xs text-muted-foreground">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            {preview.isError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {errorMessage(preview.error)}
              </p>
            )}
          </section>
        </div>
        {error !== null && (
          <div role="alert" className="text-xs">
            <p className="font-medium text-destructive">{errorMessage(error)}</p>
            {errorDetails(error).map((line) => (
              <p key={line} className="text-muted-foreground">
                {line}
              </p>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={problems.length > 0 || creating || preview.isError}>
            <BusyLabel busy={creating} working="Creating…">
              Create table
            </BusyLabel>
          </Button>
        </DialogFooter>
      </form>
    </Sheet>
  );
}

/** A name that needs quotes is allowed, but worth knowing before every query needs them. */
function QuotingNote({ name, onUse }: { name: string; onUse: (name: string) => void }) {
  const hint = quotingHint(name);
  if (!hint) return null;
  const { why, plain } = hint;
  return (
    <p className="text-warning">
      {why}{" "}
      {plain && (
        <button
          type="button"
          className="font-medium underline underline-offset-2"
          onClick={() => onUse(plain)}
        >
          Use {plain}
        </button>
      )}
    </p>
  );
}

/** Where the type comes from when nobody chose it, and the link that the name suggests. */
function TypeNote({
  column,
  suggestion,
  onLink,
}: {
  column: ColumnDraft;
  suggestion: ReturnType<typeof suggestColumn>;
  onLink: (to: ColumnDraft["references"]) => void;
}) {
  const linked = column.references;
  const target = suggestion?.target;
  return (
    <>
      {!column.ownType && suggestion && <span>Suggested by the name</span>}
      {linked ? (
        <span className="inline-flex items-center gap-1 text-foreground">
          <ArrowRightIcon className="size-3" />
          Links to {linked.table}.{linked.column}
          <button
            type="button"
            aria-label={`Remove the link to ${linked.table}`}
            className="rounded hover:bg-accent"
            onClick={() => onLink(null)}
          >
            <XIcon className="size-3" />
          </button>
        </span>
      ) : (
        target && (
          <button
            type="button"
            className="font-medium text-primary underline-offset-2 hover:underline"
            onClick={() => onLink(target)}
          >
            Link to {target.table}.{target.column}
          </button>
        )
      )}
    </>
  );
}
