import { useEffect, useRef } from "react";

import { ValueChip } from "@/features/grid/ValueChip";
import { cn } from "@/lib/utils";

/** The labels of an enum that fit what is typed. */
export function LabelList({
  id,
  name,
  labels,
  at,
  current,
  onPoint,
  onPick,
}: {
  id: string;
  name: string;
  labels: readonly string[];
  at: number;
  /** What the cell holds now. */
  current: string | null;
  onPoint: (at: number) => void;
  onPick: (label: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at, labels]);

  return (
    <ul ref={list} id={id} role="listbox" aria-label={name} className="max-h-56 overflow-y-auto">
      {labels.map((label, i) => (
        <li
          key={label}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === at}
          onMouseMove={() => i !== at && onPoint(i)}
          // The focus stays in the box: leaving it would close the editor.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(label)}
          className={cn(
            "flex cursor-default items-center justify-between gap-2 rounded-md px-1.5 py-1",
            i === at && "bg-accent",
          )}
        >
          <ValueChip value={label} />
          {current === label && <span className="text-[11px] text-muted-foreground">now</span>}
        </li>
      ))}
      {labels.length === 0 && (
        <li className="px-1.5 py-1 text-xs text-muted-foreground">No value like that.</li>
      )}
    </ul>
  );
}
