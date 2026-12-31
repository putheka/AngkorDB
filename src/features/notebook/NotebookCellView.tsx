import {
  ArrowDownIcon,
  ArrowUpIcon,
  GripVerticalIcon,
  ListVideoIcon,
  Loader2Icon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { MarkdownView } from "@/features/notebook/MarkdownView";
import { NotebookResultTable } from "@/features/notebook/NotebookResultTable";
import { isStale, type NotebookCell } from "@/features/notebook/notebookFile";
import type { SchemaIndex } from "@/features/query/completion/suggest";
import { SqlEditor, type SqlEditorHandle } from "@/features/query/SqlEditor";
import { SqlText } from "@/features/query/SqlText";
import { cn } from "@/lib/utils";

export interface CellActions {
  activate: (id: string | null) => void;
  setText: (id: string, text: string) => void;
  setKind: (id: string, kind: NotebookCell["kind"]) => void;
  run: (id: string) => void;
  /** This cell and every SQL cell after it. */
  runFrom: (id: string) => void;
  move: (id: string, direction: 1 | -1) => void;
  remove: (id: string) => void;
}

const KINDS: { value: NotebookCell["kind"]; label: string }[] = [
  { value: "sql", label: "SQL" },
  { value: "markdown", label: "Text" },
];

const lines = (text: string) => text.split("\n").length;

/** One cell: its toolbar, its text (an editor while it is the active one) and its result. */
export function NotebookCellView({
  cell,
  index,
  count,
  active,
  running,
  busy,
  completion,
  actions,
}: {
  cell: NotebookCell;
  index: number;
  count: number;
  active: boolean;
  /** This cell is the one running. */
  running: boolean;
  /** Some cell is running: no second run starts. */
  busy: boolean;
  completion: SchemaIndex | null;
  actions: CellActions;
}) {
  const editor = useRef<SqlEditorHandle>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!active) return;
    // After the click that made the cell active has finished moving the focus.
    const frame = requestAnimationFrame(() => {
      editor.current?.focus();
      area.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  const height = Math.min(Math.max(lines(cell.text) * 21 + 20, 64), 360);

  return (
    <section
      data-cell={cell.id}
      aria-label={`${cell.kind === "sql" ? "SQL" : "Text"} cell ${index + 1}`}
      className={cn(
        "group/cell flex flex-col gap-2 rounded-lg border bg-card p-2",
        active ? "border-ring ring-1 ring-ring/40" : "border-border",
      )}
    >
      <div
        data-sort-handle
        title="Drag to move the cell"
        className="flex items-center gap-1 select-none"
      >
        <GripVerticalIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" />
        <Segmented
          role="choice"
          label="Kind of cell"
          options={KINDS}
          value={cell.kind}
          onChange={(kind) => actions.setKind(cell.id, kind)}
        />
        <div className="ml-auto flex items-center gap-0.5">
          {cell.kind === "sql" && (
            <>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy || cell.text.trim() === ""}
                onClick={() => actions.run(cell.id)}
                title="Run the cell (⌘↵)"
              >
                {running ? <Loader2Icon className="animate-spin" /> : <PlayIcon />} Run
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                onClick={() => actions.runFrom(cell.id)}
                aria-label="Run from this cell"
                title="Run this cell and every SQL cell after it"
              >
                <ListVideoIcon />
              </Button>
            </>
          )}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={index === 0}
            onClick={() => actions.move(cell.id, -1)}
            aria-label="Move the cell up"
            title="Move up"
          >
            <ArrowUpIcon />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={index === count - 1}
            onClick={() => actions.move(cell.id, 1)}
            aria-label="Move the cell down"
            title="Move down"
          >
            <ArrowDownIcon />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={() => actions.remove(cell.id)}
            aria-label="Delete the cell"
            title="Delete the cell"
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>

      {cell.kind === "sql" ? (
        active ? (
          <div style={{ height }} className="overflow-hidden rounded-md border">
            <SqlEditor
              key={cell.id}
              ref={editor}
              initialText={cell.text}
              initialSelection={{ anchor: cell.text.length, head: cell.text.length }}
              onTextChange={(text) => actions.setText(cell.id, text)}
              onSelectionChange={() => undefined}
              onRun={() => actions.run(cell.id)}
              completion={completion}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => actions.activate(cell.id)}
            className="max-h-90 min-h-10 overflow-auto rounded-md border bg-background px-3 py-2 text-left text-[13px] leading-[1.6] whitespace-pre"
            aria-label="Edit the SQL"
          >
            {cell.text === "" ? (
              <span className="text-muted-foreground">Click to write SQL</span>
            ) : (
              <SqlText code={cell.text} />
            )}
          </button>
        )
      ) : active ? (
        <textarea
          ref={area}
          value={cell.text}
          rows={Math.max(3, lines(cell.text))}
          onChange={(e) => actions.setText(cell.id, e.target.value)}
          onBlur={() => actions.activate(null)}
          onKeyDown={(e) => e.key === "Escape" && actions.activate(null)}
          aria-label="Text of the cell, in Markdown"
          className="w-full resize-y rounded-md border bg-background p-2 font-mono text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <button
          type="button"
          onClick={() => actions.activate(cell.id)}
          className="rounded-md px-1 py-0.5 text-left hover:bg-accent/30"
          aria-label="Edit the text"
        >
          {cell.text.trim() === "" ? (
            <span className="text-sm text-muted-foreground">Click to write text (Markdown)</span>
          ) : (
            <MarkdownView source={cell.text} />
          )}
        </button>
      )}

      {cell.kind === "sql" && cell.result !== null && (
        <NotebookResultTable result={cell.result} stale={isStale(cell)} />
      )}
    </section>
  );
}
