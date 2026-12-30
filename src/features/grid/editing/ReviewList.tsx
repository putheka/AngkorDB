import { useVirtualizer } from "@tanstack/react-virtual";
import { MinusIcon, PencilIcon, PlusIcon, Undo2Icon, type LucideIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";

import type { CellValue } from "@/bindings";
import { Button } from "@/components/ui/button";
import type { Problem } from "@/features/grid/editing/problems";
import {
  differenceOf,
  shortened,
  type ReviewField,
  type ReviewRow,
} from "@/features/grid/editing/review";
import { cn } from "@/lib/utils";

const KINDS: Record<ReviewRow["kind"], { icon: LucideIcon; says: string; color: string }> = {
  update: { icon: PencilIcon, says: "Edited", color: "text-warning" },
  insert: { icon: PlusIcon, says: "New", color: "text-success" },
  delete: { icon: MinusIcon, says: "To delete", color: "text-danger" },
};
const HEADING = 34;
const FIELD = 30;

/** A value in words where the text alone would say nothing. */
function Word({ children }: { children: ReactNode }) {
  return (
    <span className="rounded border bg-background px-1 font-sans text-[11px] text-muted-foreground">
      {children}
    </span>
  );
}

/** Spaces, tabs and line ends can be all that changed: seen, not guessed. */
const visible = (text: string) => text.replaceAll("\t", "⇥\t").replaceAll("\n", "↵\n");

function Value({ value }: { value: CellValue }) {
  if (value.kind === "null") return <Word>NULL</Word>;
  if (value.kind === "default") return <Word>DEFAULT</Word>;
  if (value.text === "") return <Word>empty text</Word>;
  return shortened(value.text);
}

const OLD = "bg-danger-solid/15 text-danger decoration-danger/60";
const NEW = "bg-success-solid/15 text-success no-underline";

/** What it was and what it will be; between two texts, only the letters that differ are marked. */
function BeforeAfter({ before, after }: { before: CellValue; after: CellValue }) {
  const difference =
    before.kind === "value" && after.kind === "value" && before.text !== "" && after.text !== ""
      ? differenceOf(before.text, after.text)
      : null;
  const side = (value: CellValue, changed: string | undefined, isOld: boolean) => {
    const Tag = isOld ? "del" : "ins";
    return (
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
        <span className="sr-only">{isOld ? "Before: " : "After: "}</span>
        {difference ? (
          <>
            {difference.lead}
            {changed !== "" && (
              <Tag className={cn("rounded-[2px]", isOld ? OLD : NEW)}>{visible(changed ?? "")}</Tag>
            )}
            {difference.tail}
          </>
        ) : (
          <Tag className={cn("rounded-[2px]", isOld ? OLD : NEW)}>
            <Value value={value} />
          </Tag>
        )}
      </span>
    );
  };
  return (
    <>
      {side(before, difference?.removed, true)}
      <span aria-hidden className="text-muted-foreground">
        →
      </span>
      {side(after, difference?.added, false)}
    </>
  );
}

function Field({
  field,
  rowName,
  disabled,
  onTakeBack,
  onGoTo,
}: {
  field: ReviewField;
  rowName: string;
  disabled: boolean;
  onTakeBack: () => void;
  onGoTo: (problem: Problem) => void;
}) {
  const { column, before, after, problem } = field;
  // Nothing was typed there yet, so there is nothing to take back.
  const untouched = before === undefined && after.kind === "default";
  return (
    <div className="group/field px-3 py-1.5 text-xs">
      <div className="flex items-start gap-3">
        <span className="w-36 shrink-0 truncate font-medium" title={column}>
          {column}
        </span>
        <span className="flex min-w-0 flex-1 items-start gap-2 font-mono select-text">
          {before ? (
            <BeforeAfter before={before} after={after} />
          ) : (
            <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
              <Value value={after} />
            </span>
          )}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || untouched}
          aria-label={`Take back ${column} of ${rowName}`}
          title="Take back"
          onClick={onTakeBack}
          className={cn("-my-0.5 text-muted-foreground", untouched && "invisible")}
        >
          <Undo2Icon />
        </Button>
      </div>
      {problem && (
        <button
          type="button"
          onClick={() => onGoTo(problem)}
          className={cn(
            "mt-1 ml-39 rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
            problem.sure ? "text-danger" : "text-warning",
          )}
        >
          {problem.message}
        </button>
      )}
    </div>
  );
}

/** Every row that changes, with its fields as they were and as they will be. */
export function ReviewList({
  rows,
  disabled,
  onTakeBackField,
  onTakeBackRow,
  onGoTo,
}: {
  rows: readonly ReviewRow[];
  /** While it is being saved, nothing can be taken back. */
  disabled: boolean;
  onTakeBackField: (row: ReviewRow, column: string) => void;
  onTakeBackRow: (row: ReviewRow) => void;
  onGoTo: (problem: Problem) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Hundreds of rows can be staged, and only a few of them are on screen.
  // The compiler can't memoize this hook's functions; it just skips this component.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => HEADING + 8 + (rows[index]?.fields.length ?? 0) * FIELD,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 4,
  });
  // The button that was used is gone: the keys go on working from the list.
  const keepFocus = () => scroller.current?.focus();

  return (
    <div
      ref={scroller}
      tabIndex={0}
      role="region"
      aria-label="Changes"
      className="h-[50vh] overflow-y-auto rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ul className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          if (!row) return null;
          const { icon: Icon, says, color } = KINDS[row.kind];
          return (
            <li
              key={item.key}
              ref={virtualizer.measureElement}
              data-index={item.index}
              aria-setsize={rows.length}
              aria-posinset={item.index + 1}
              className="absolute inset-x-0 top-0 border-b"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <div className="flex h-8 items-center gap-2 bg-muted/50 px-3 text-xs">
                <Icon aria-hidden className={cn("size-3.5 shrink-0", color)} />
                <h3
                  className={cn(
                    "min-w-0 truncate font-medium",
                    row.kind === "delete" && "line-through",
                  )}
                  title={row.name}
                >
                  {row.name}
                </h3>
                <span className="shrink-0 text-muted-foreground">{says}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={disabled}
                  aria-label={`Take back ${row.name}`}
                  className="ml-auto text-muted-foreground"
                  onClick={() => {
                    onTakeBackRow(row);
                    keepFocus();
                  }}
                >
                  <Undo2Icon />
                  {row.kind === "delete" ? "Keep row" : "Take back"}
                </Button>
              </div>
              {row.fields.map((field) => (
                <Field
                  key={field.column}
                  field={field}
                  rowName={row.name}
                  disabled={disabled}
                  onGoTo={onGoTo}
                  onTakeBack={() => {
                    onTakeBackField(row, field.column);
                    keepFocus();
                  }}
                />
              ))}
              {row.kind === "insert" && row.fields.length === 0 && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  Every column gets its default.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
