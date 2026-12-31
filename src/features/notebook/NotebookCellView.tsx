import { EllipsisIcon, GripVerticalIcon, Loader2Icon, PlayIcon } from "lucide-react";
import { Fragment, useEffect, useRef, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cellEntries, type CellCommand } from "@/features/notebook/cellCommands";
import { MarkdownView } from "@/features/notebook/MarkdownView";
import { NotebookResultTable } from "@/features/notebook/NotebookResultTable";
import { isStale, type NotebookCell } from "@/features/notebook/notebookFile";
import type { SchemaIndex } from "@/features/query/completion/suggest";
import { FONT_CHOICES } from "@/features/query/prefs";
import { SqlEditor, type SqlEditorHandle } from "@/features/query/SqlEditor";
import { SqlText } from "@/features/query/SqlText";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { cn } from "@/lib/utils";
import { useEditorPrefs } from "@/stores/editorPrefs";

export interface CellActions {
  /** Choose the cell, to write in it or only to do something with it. */
  choose: (id: string, editing: boolean) => void;
  setText: (id: string, text: string) => void;
  /** Everything else, by the name it has in the menus. */
  act: (id: string, command: CellCommand) => void;
}

/** The height of a line of SQL, in letters: as in the editor. */
const LINE = 1.6;

const lines = (text: string) => text.split("\n").length;
const stop = (e: SyntheticEvent) => e.stopPropagation();

/** A line of text is at most about 75 characters: a "0" is wider than most letters. */
const MEASURE = "w-full max-w-[56ch] text-[15px]";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * One cell. Text is on the page itself, SQL on a quiet fill; an editor takes its place while it
 * is written in. The handle and the buttons show for the chosen cell and the one under the pointer.
 */
export function NotebookCellView({
  cell,
  index,
  count,
  chosen,
  editing,
  running,
  busy,
  completion,
  actions,
}: {
  cell: NotebookCell;
  index: number;
  count: number;
  chosen: boolean;
  editing: boolean;
  /** This cell is the one running. */
  running: boolean;
  /** Some cell is running: no second run starts. */
  busy: boolean;
  completion: SchemaIndex | null;
  actions: CellActions;
}) {
  const editor = useRef<SqlEditorHandle>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const shown = useRef<HTMLButtonElement>(null);
  const font = {
    size: useEditorPrefs((s) => s.fontSize),
    family: FONT_CHOICES[useEditorPrefs((s) => s.fontFamily)].css,
  };
  useEffect(() => {
    if (!editing) return;
    // After the click that chose the cell has finished moving the focus.
    const frame = requestAnimationFrame(() => {
      editor.current?.focus();
      const text = area.current;
      text?.focus();
      text?.setSelectionRange(text.value.length, text.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [editing]);

  // As high as the same text when it is only shown, so that nothing moves on a click.
  const height = Math.min(lines(cell.text) * font.size * LINE + 16, 360);
  const groups = cellEntries(cell, index, count, busy);
  const act = (command: CellCommand) => actions.act(cell.id, command);
  const near = cn(
    "opacity-0 transition-opacity duration-100 group-focus-within/cell:opacity-100 group-hover/cell:opacity-100",
    (chosen || running) && "opacity-100",
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <section
          data-cell={cell.id}
          aria-label={`${cell.kind === "sql" ? "SQL" : "Text"} cell ${index + 1}`}
          className="group/cell relative flex flex-col gap-2 rounded-lg"
          onContextMenu={() => actions.choose(cell.id, editing)}
        >
          <div
            aria-hidden
            data-sort-handle
            title="Drag to move"
            className={cn(
              "absolute top-0 -left-7 flex h-7 w-6 cursor-grab items-center justify-center rounded text-muted-foreground select-none hover:bg-accent",
              near,
            )}
          >
            <GripVerticalIcon className="size-4" />
          </div>
          <div
            data-cell-controls
            className={cn(
              "absolute -top-3.5 right-2 z-10 flex items-center rounded-md border bg-popover shadow-sm",
              near,
            )}
          >
            {cell.kind === "sql" && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy || cell.text.trim() === ""}
                onClick={() => act("notebook.runCell")}
                title={`Run (${shortcutLabel("notebook.runCell")})`}
              >
                {running ? <Loader2Icon className="animate-spin" /> : <PlayIcon />} Run
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="More for this cell"
                  title="More"
                >
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
                {groups.map((group, i) => (
                  <Fragment key={i}>
                    {i > 0 && <DropdownMenuSeparator />}
                    {group.map((entry) => (
                      <DropdownMenuItem
                        key={entry.id}
                        disabled={entry.disabled}
                        variant={entry.id === "notebook.deleteCell" ? "destructive" : "default"}
                        onSelect={() => act(entry.id)}
                      >
                        {entry.label}
                        <DropdownMenuShortcut>{shortcutLabel(entry.id)}</DropdownMenuShortcut>
                      </DropdownMenuItem>
                    ))}
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {cell.kind === "sql" ? (
            editing ? (
              // The editor has the menu for text (Paste, Look up), so its right click is its own.
              <div
                style={{ height }}
                onContextMenu={stop}
                className="overflow-hidden rounded-lg ring-1 ring-ring/60 [--background:var(--cell)] [&_.cm-content]:px-1! [&_.cm-gutters]:hidden!"
              >
                <SqlEditor
                  key={cell.id}
                  ref={editor}
                  initialText={cell.text}
                  initialSelection={{ anchor: cell.text.length, head: cell.text.length }}
                  onTextChange={(text) => actions.setText(cell.id, text)}
                  onSelectionChange={() => undefined}
                  onRun={() => act("notebook.runCell")}
                  completion={completion}
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => actions.choose(cell.id, true)}
                className={cn(
                  "max-h-90 overflow-auto rounded-lg bg-(--cell) px-2.5 py-2 text-left whitespace-pre [&_code]:[font-family:inherit]",
                  FOCUS,
                )}
                style={{ fontSize: font.size, lineHeight: LINE, fontFamily: font.family }}
                aria-label="Edit the SQL"
              >
                {cell.text === "" ? (
                  <span className="text-muted-foreground">Write SQL</span>
                ) : (
                  <SqlText code={cell.text} />
                )}
              </button>
            )
          ) : editing ? (
            <textarea
              ref={area}
              value={cell.text}
              rows={Math.max(2, lines(cell.text))}
              onContextMenu={stop}
              onChange={(e) => actions.setText(cell.id, e.target.value)}
              onBlur={() => actions.choose(cell.id, false)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.preventDefault();
                actions.choose(cell.id, false);
                // The keys go on from the text itself.
                requestAnimationFrame(() => shown.current?.focus());
              }}
              aria-label="Text of the cell, in Markdown"
              placeholder="Write text, in Markdown"
              className={cn(
                MEASURE,
                "field-sizing-content resize-none rounded-md bg-transparent leading-relaxed outline-none",
              )}
            />
          ) : (
            <button
              ref={shown}
              type="button"
              onClick={() => actions.choose(cell.id, true)}
              className={cn(MEASURE, "cursor-text rounded-md text-left", FOCUS)}
              aria-label="Edit the text"
            >
              {cell.text.trim() === "" ? (
                <span className="leading-relaxed text-muted-foreground">Write text</span>
              ) : (
                <MarkdownView source={cell.text} />
              )}
            </button>
          )}

          {cell.kind === "sql" && cell.result !== null && (
            <NotebookResultTable result={cell.result} stale={isStale(cell)} />
          )}
        </section>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
        {groups.map((group, i) => (
          <Fragment key={i}>
            {i > 0 && <ContextMenuSeparator />}
            {group.map((entry) => (
              <ContextMenuItem
                key={entry.id}
                disabled={entry.disabled}
                variant={entry.id === "notebook.deleteCell" ? "destructive" : "default"}
                onSelect={() => act(entry.id)}
              >
                {entry.label}
                <ContextMenuShortcut>{shortcutLabel(entry.id)}</ContextMenuShortcut>
              </ContextMenuItem>
            ))}
          </Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
