import { BusyLabel } from "@/components/BusyLabel";
import { useQuery } from "@tanstack/react-query";

import type { TableChanges } from "@/bindings";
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
import type { Problem } from "@/features/grid/editing/problems";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { Shortcut } from "@/features/shortcuts/Shortcut";

/** Lines of the list of problems; a paste can bring thousands. */
const SHOWN = 50;

interface PreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionId: string;
  schema: string;
  table: string;
  changes: TableChanges;
  /** What will not be saved the way it is. */
  problems: readonly Problem[];
  onGoTo: (problem: Problem) => void;
  committing: boolean;
  onCommit: () => void;
}

/**
 * The SQL that Commit would run, values written in so it can be read. What actually runs
 * binds the values as parameters; this text is only for looking at.
 */
export function PreviewDialog({
  open,
  onOpenChange,
  connectionId,
  schema,
  table,
  changes,
  problems,
  onGoTo,
  committing,
  onCommit,
}: PreviewDialogProps) {
  const sure = problems.filter((p) => p.sure).length;
  const preview = useQuery({
    queryKey: ["preview", connectionId, schema, table, changes],
    queryFn: () => commands.previewChanges(connectionId, schema, table, changes),
    enabled: open,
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
          <DialogTitle>Preview SQL</DialogTitle>
          <DialogDescription>
            Runs as one transaction: if any statement fails, nothing is saved.
          </DialogDescription>
        </DialogHeader>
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
            <ul className="max-h-40 overflow-y-auto">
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
            {problems.length > SHOWN && (
              <p className="px-2 pt-1 text-xs text-muted-foreground">
                And {problems.length - SHOWN} more.
              </p>
            )}
          </section>
        )}
        {preview.isPending ? (
          <p className="py-6 text-center text-muted-foreground">Preparing…</p>
        ) : preview.isError ? (
          <p role="alert" className="text-destructive">
            {errorMessage(preview.error)}
          </p>
        ) : (
          <pre
            aria-label="Generated SQL"
            className="max-h-[50vh] overflow-auto rounded-md border bg-muted/30 p-3 text-xs leading-relaxed break-all whitespace-pre-wrap select-text"
          >
            <SqlText code={preview.data} />
          </pre>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button disabled={!preview.data || committing} onClick={onCommit}>
            <BusyLabel busy={committing} working="Saving…">
              {sure > 0 ? "Save anyway" : "Commit"}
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
