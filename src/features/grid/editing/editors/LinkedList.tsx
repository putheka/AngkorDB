import { useEffect, useRef } from "react";

import type { LinkedChoice } from "@/features/grid/editing/editors/useLinkedRows";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** The rows a foreign key could point at, each with its key and its name. */
export function LinkedList({
  id,
  table,
  rows,
  error,
  fresh,
  at,
  current,
  onPoint,
  onPick,
}: {
  id: string;
  table: string;
  rows: readonly LinkedChoice[] | undefined;
  error: unknown;
  fresh: boolean;
  at: number;
  current: string | null;
  onPoint: (at: number) => void;
  onPick: (choice: LinkedChoice) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at, rows]);

  if (error) {
    return (
      <p role="alert" className="px-1 text-xs text-danger">
        {table} can't be searched: {errorMessage(error)}
      </p>
    );
  }
  return (
    <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label={`Rows of ${table}`}
      aria-busy={!fresh}
      // As tall as its longest: it doesn't jump while the list changes.
      className="h-44 overflow-y-auto text-xs"
    >
      {rows?.map((row, i) => (
        <li
          key={JSON.stringify(row.values)}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === at}
          onMouseMove={() => i !== at && onPoint(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(row)}
          className={cn(
            "flex cursor-default items-baseline gap-2 rounded-md px-1.5 py-1",
            i === at && "bg-accent",
          )}
        >
          <span className="max-w-32 shrink-0 truncate font-mono font-medium">{row.label}</span>
          <span dir="auto" className="min-w-0 flex-1 truncate text-muted-foreground">
            {row.name}
          </span>
          {current === row.key && <span className="text-[11px] text-muted-foreground">now</span>}
        </li>
      ))}
      {rows?.length === 0 && fresh && (
        <li className="px-1.5 py-1 text-muted-foreground">No row of {table} like that.</li>
      )}
      {!rows && <li className="px-1.5 py-1 text-muted-foreground">Searching…</li>}
    </ul>
  );
}
