/** One column of the row as two words: its name and what it holds. Click the value to edit it. */
import { ArrowRightIcon } from "lucide-react";

import type { ColumnInfo } from "@/bindings";
import { columnFacts } from "@/features/grid/columnHeader";
import type { CellValue } from "@/features/grid/editing/changes";
import { cn } from "@/lib/utils";
import { cutText } from "@/lib/cutText";

/** `bytea` is shown by its size, not its hex. */
const BYTEA_OID = 17;

/** Three lines are shown; a long text is not put into the page whole. */
const LONGEST = 1000;

function shownText(column: ColumnInfo, text: string): string {
  if (column.typeOid !== BYTEA_OID) {
    return cutText(text, LONGEST);
  }
  const bytes = Math.max(0, Math.floor((text.length - 2) / 2));
  return `${bytes.toLocaleString("en-US")} ${bytes === 1 ? "byte" : "bytes"}`;
}

export function ReadField({
  column,
  value,
  edited,
  onOpen,
  follow,
}: {
  column: ColumnInfo;
  value: CellValue;
  edited: boolean;
  /** Edit it. Without this the value is only read. */
  onOpen?: (() => void) | undefined;
  /** A foreign key with somewhere to go. */
  follow?: { table: string; go: () => void } | undefined;
}) {
  const Value = onOpen ? "button" : "div";
  return (
    <div
      data-field={column.name}
      className="group grid shrink-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-2 rounded-md px-2 py-1 text-xs hover:bg-muted/60"
    >
      <span
        className="my-0 truncate py-0.5 leading-normal text-muted-foreground"
        title={[column.name, ...columnFacts(column.typeName, column)].join("\n")}
      >
        {column.name}
        {edited && (
          <span
            role="img"
            aria-label="Edited"
            className="ml-1.5 inline-block size-1.5 rounded-full bg-warning-solid align-middle"
          />
        )}
      </span>
      <span className="flex min-w-0 items-start gap-1">
        <Value
          data-value
          aria-label={`${column.name}: ${value.kind === "value" ? shownText(column, value.text) : value.kind}`}
          {...(onOpen
            ? {
                type: "button" as const,
                onClick: () => {
                  // Dragging over the text to copy it is not a request to edit.
                  if (window.getSelection()?.toString()) return;
                  onOpen();
                },
              }
            : {})}
          className="min-w-0 flex-1 cursor-text rounded px-1 py-0.5 text-left select-text focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span
            dir="auto"
            className={cn(
              "line-clamp-3 text-start leading-normal break-all",
              value.kind !== "value" && "text-muted-foreground italic",
            )}
          >
            {value.kind === "value"
              ? shownText(column, value.text) || "\u00a0"
              : value.kind === "null"
                ? "NULL"
                : "DEFAULT"}
          </span>
        </Value>
        {follow && (
          <button
            type="button"
            aria-label={`Open ${follow.table}`}
            title={`Open ${follow.table}`}
            onClick={follow.go}
            className="shrink-0 rounded p-0.5 text-primary hover:bg-accent"
          >
            <ArrowRightIcon className="size-3.5" />
          </button>
        )}
      </span>
    </div>
  );
}
