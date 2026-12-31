import { BusyLabel } from "@/components/BusyLabel";
import {
  CheckIcon,
  CopyIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  SquareTerminalIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { describeChange } from "@/features/diagram/edit/diagramEdits";
import type { DiagramEdit } from "@/features/diagram/edit/useDiagramEdit";
import type { DiagramApply } from "@/features/diagram/edit/useApplyDiagram";
import { openQueryWith } from "@/features/palette/openObject";
import { cn } from "@/lib/utils";

/** The Edit switch and, while it is on, "Add table". */
export function EditToolbar({
  edit,
  readOnlyReason,
  placing,
  onPlacing,
}: {
  edit: DiagramEdit;
  /** Why editing is not allowed on this connection, or `null`. */
  readOnlyReason: string | null;
  placing: boolean;
  onPlacing: (placing: boolean) => void;
}) {
  return (
    <>
      {edit.on && (
        <Button
          variant={placing ? "default" : "outline"}
          size="sm"
          className="h-7 text-xs"
          aria-pressed={placing}
          title="Click, then click on the canvas where the table goes"
          onClick={() => onPlacing(!placing)}
        >
          <PlusIcon />
          {placing ? "Click on the canvas…" : "Add table"}
        </Button>
      )}
      <Button
        variant={edit.on ? "default" : "outline"}
        size="sm"
        className="h-7 text-xs"
        aria-pressed={edit.on}
        disabled={readOnlyReason !== null}
        title={readOnlyReason ?? (edit.on ? "Stop editing" : "Change tables on the diagram")}
        onClick={() => {
          onPlacing(false);
          edit.setOn(!edit.on);
        }}
      >
        <PencilIcon />
        Edit
      </Button>
    </>
  );
}

/** What is pending: how many changes, each one with Undo, and why they can't run yet if so. */
export function PendingBar({ edit, apply }: { edit: DiagramEdit; apply: DiagramApply }) {
  const count = edit.list.items.length;
  const [copied, setCopied] = useState(false);
  if (count === 0 && edit.notice === null) return null;
  return (
    <div
      data-area="bar"
      className={cn(
        "flex w-max max-w-[min(34rem,100%)] flex-wrap items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs shadow-md",
      )}
    >
      {edit.notice !== null && (
        <span role="alert" className="flex items-center gap-1 text-destructive">
          {edit.notice}
          <button
            type="button"
            aria-label="Dismiss"
            className="rounded p-0.5 hover:bg-accent"
            onClick={edit.clearNotice}
          >
            <XIcon className="size-3" />
          </button>
        </span>
      )}
      {apply.failure !== null && (
        <span role="alert" className="basis-full text-destructive">
          {apply.failure.message}
        </span>
      )}
      {count > 0 && (
        <>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs">
                {count} pending change{count === 1 ? "" : "s"}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="center" side="top" className="w-96 p-2 text-xs">
              <ol
                aria-label="Pending changes"
                className="flex max-h-64 flex-col gap-0.5 overflow-auto"
              >
                {edit.list.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-accent"
                  >
                    <span className="min-w-0 flex-1 truncate" title={describeChange(item.change)}>
                      {describeChange(item.change)}
                    </span>
                    <button
                      type="button"
                      aria-label={`Take back: ${describeChange(item.change)}`}
                      title="Take back this change"
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                      onClick={() => edit.undo(item.id)}
                    >
                      <Undo2Icon className="size-3" />
                    </button>
                  </li>
                ))}
              </ol>
              {edit.built.problems.length > 0 && (
                <ul role="alert" className="mt-2 flex flex-col gap-0.5 text-destructive">
                  {edit.built.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              {edit.built.ok && edit.built.statements.length > 0 && (
                <div className="mt-2">
                  <div className="mb-1 flex items-center gap-1">
                    <span className="flex-1 text-muted-foreground">
                      SQL: exactly what Apply runs, in one transaction
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-6"
                      aria-label="Copy the SQL"
                      title="Copy the SQL"
                      onClick={() => {
                        void navigator.clipboard.writeText(edit.built.sql).then(() => {
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1500);
                        });
                      }}
                    >
                      {copied ? <CheckIcon /> : <CopyIcon />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-6"
                      aria-label="Open the SQL in a query tab"
                      title="Open in a query tab"
                      onClick={() => openQueryWith(edit.built.sql)}
                    >
                      <SquareTerminalIcon />
                    </Button>
                  </div>
                  <div
                    aria-label="SQL of the pending changes"
                    className="flex max-h-40 flex-col gap-1 overflow-auto rounded bg-muted p-2"
                  >
                    {edit.built.statements.map((s, i) => (
                      <pre
                        key={i}
                        data-failed={apply.failure?.index === i || undefined}
                        className="font-mono text-[11px] whitespace-pre-wrap data-[failed]:rounded data-[failed]:bg-destructive/15 data-[failed]:ring-1 data-[failed]:ring-destructive"
                      >
                        {s.sql}
                      </pre>
                    ))}
                  </div>
                </div>
              )}
              {edit.built.warnings.length > 0 && (
                <ul className="mt-2 flex flex-col gap-0.5 text-warning">
                  {edit.built.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
            </PopoverContent>
          </Popover>
          {edit.built.problems.length > 0 && (
            <span className="text-destructive">{edit.built.problems.length} to fix</span>
          )}
          <span className="text-muted-foreground">Not run yet</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={apply.applying}
            onClick={edit.discard}
          >
            Discard all
          </Button>
          <Button
            size="sm"
            className="h-6 px-2.5 text-xs"
            disabled={apply.applying || !edit.built.ok}
            title={
              edit.built.ok ? "Run the changes in one transaction" : "Fix what is marked first"
            }
            onClick={() => void apply.run()}
          >
            {apply.applying && <Loader2Icon className="animate-spin" />}
            <BusyLabel busy={apply.applying} working="Applying…">
              Apply
            </BusyLabel>
          </Button>
        </>
      )}
    </div>
  );
}
