import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { BusyLabel } from "@/components/BusyLabel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SqlText } from "@/features/query/SqlText";
import {
  describePending,
  summarize,
  toTableChanges,
  type ChangeSet,
} from "@/features/grid/editing/changes";
import type { Problem } from "@/features/grid/editing/problems";
import { reviewRows, takeBackField, takeBackRow } from "@/features/grid/editing/review";
import { ReviewList } from "@/features/grid/editing/ReviewList";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { Shortcut } from "@/features/shortcuts/Shortcut";

type View = "changes" | "sql";
const VIEWS: { id: View; label: string }[] = [
  { id: "changes", label: "Changes" },
  { id: "sql", label: "SQL" },
];

/** Lines of the list of problems; a paste can bring thousands. */
const SHOWN = 50;

interface ReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionId: string;
  schema: string;
  table: string;
  changes: ChangeSet;
  /** Something was taken back. */
  onChange: (update: (changes: ChangeSet) => ChangeSet) => void;
  /** What will not be saved the way it is. */
  problems: readonly Problem[];
  onGoTo: (problem: Problem) => void;
  committing: boolean;
  onCommit: () => void;
}

/**
 * What Save would write, to look over before it: row by row as before and after, or as the SQL
 * with the values written in so it can be read. What actually runs binds the values as
 * parameters; that text is only for looking at.
 */
export function ReviewDialog({
  open,
  onOpenChange,
  connectionId,
  schema,
  table,
  changes,
  onChange,
  problems,
  onGoTo,
  committing,
  onCommit,
}: ReviewDialogProps) {
  const [view, setView] = useState<View>("changes");
  const rows = useMemo(
    () => (open && view === "changes" ? reviewRows(changes, problems) : []),
    [open, view, changes, problems],
  );
  const sure = problems.filter((p) => p.sure).length;
  const preview = useQuery({
    queryKey: ["preview", connectionId, schema, table, changes],
    queryFn: () => commands.previewChanges(connectionId, schema, table, toTableChanges(changes)),
    enabled: open && view === "sql",
    gcTime: 0,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-3xl"
        onCloseAutoFocus={(e) => {
          // Back to the grid, so the keyboard keeps working where the user left off.
          const grid = document.querySelector<HTMLElement>(
            'canvas[data-testid="data-grid-canvas"]',
          );
          if (grid) {
            e.preventDefault();
            grid.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Review changes</DialogTitle>
          <DialogDescription>
            {describePending(summarize(changes))}. All of it is saved, or nothing if one fails.
          </DialogDescription>
        </DialogHeader>
        <div
          role="tablist"
          aria-label="Show as"
          className="flex w-fit items-center rounded-md bg-muted/60 p-0.5"
        >
          {VIEWS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id)}
              className={cn(
                "rounded px-2.5 py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view === id
                  ? "bg-background font-medium shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {problems.length > 0 && (
          <section
            aria-label="Values to look at"
            className="rounded-md border border-danger-solid/30 bg-danger-solid/10 p-2 text-sm"
          >
            <h3 className="px-2 pb-1 font-medium">
              {sure > 0
                ? sure === problems.length
                  ? `PostgreSQL will refuse ${sure === 1 ? "this value" : `these ${sure} values`}`
                  : `PostgreSQL will refuse ${sure} of these values`
                : "PostgreSQL may refuse this"}
            </h3>
            {/* Among the changes each one is said at its field, and those rows come first. */}
            <ul className={cn("max-h-40 overflow-y-auto", view === "changes" && "hidden")}>
              {problems.slice(0, SHOWN).map((problem) => (
                <li key={`${problem.rowName}:${problem.column}`}>
                  <button
                    type="button"
                    onClick={() => onGoTo(problem)}
                    className="flex w-full items-baseline gap-2 rounded-sm px-2 py-1 text-left outline-none hover:bg-danger-solid/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="shrink-0 text-muted-foreground">{problem.rowName}</span>
                    <span className="shrink-0 font-medium">{problem.column}</span>
                    <span className="min-w-0">{problem.message}</span>
                  </button>
                </li>
              ))}
            </ul>
            {view === "sql" && problems.length > SHOWN && (
              <p className="px-2 pt-1 text-xs text-muted-foreground">
                And {problems.length - SHOWN} more.
              </p>
            )}
          </section>
        )}
        {view === "changes" ? (
          <ReviewList
            rows={rows}
            disabled={committing}
            onGoTo={onGoTo}
            onTakeBackField={({ row }, column) => onChange((c) => takeBackField(c, row, column))}
            onTakeBackRow={(row) => onChange((c) => takeBackRow(c, row))}
          />
        ) : preview.isPending ? (
          <p className="h-[50vh] py-6 text-center text-muted-foreground">Preparing…</p>
        ) : preview.isError ? (
          <p role="alert" className="text-destructive">
            {errorMessage(preview.error)}
          </p>
        ) : (
          <pre
            aria-label="Generated SQL"
            className="h-[50vh] overflow-auto rounded-md border bg-muted/30 p-3 text-xs leading-relaxed break-all whitespace-pre-wrap select-text"
          >
            <SqlText code={preview.data} />
          </pre>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button disabled={committing} onClick={onCommit}>
            <BusyLabel busy={committing} working="Saving…">
              {sure > 0 ? "Save anyway" : "Save"}
            </BusyLabel>
            <kbd className="ml-1 text-[10px] opacity-70">
              <Shortcut id="table.save" />
            </kbd>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
