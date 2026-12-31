import { useEffect, useRef } from "react";

import type { CellValue } from "@/features/grid/editing/changes";
import { booleanOfKey, nextBoolean } from "@/features/grid/editing/editorRules";
import { cn } from "@/lib/utils";

const YES: CellValue = { kind: "value", text: "true" };
const NO: CellValue = { kind: "value", text: "false" };
const NULL: CellValue = { kind: "null" };

const same = (a: CellValue, b: CellValue) =>
  a.kind === b.kind && (a.kind !== "value" || b.kind !== "value" || a.text === b.text);

/** True, False, and NULL where the column may be empty. Space goes to the next, Return saves. */
export function YesNo({
  name,
  value,
  nullable,
  onPoint,
  onPick,
}: {
  name: string;
  value: CellValue;
  nullable: boolean;
  onPoint: (value: CellValue) => void;
  onPick: (value: CellValue) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => group.current?.focus(), []);
  const options = [
    { value: YES, label: "True" },
    { value: NO, label: "False" },
    ...(nullable ? [{ value: NULL, label: "NULL" }] : []),
  ];
  const at = options.findIndex((o) => same(o.value, value));
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={name}
      aria-activedescendant={at === -1 ? undefined : `yes-no-${at}`}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        const typed = booleanOfKey(e.key);
        if (e.key === " ") onPoint(nextBoolean(value, nullable));
        else if (e.key === "Enter") onPick(value);
        else if (typed) onPoint(typed === "true" ? YES : NO);
        else if (step) {
          const from = at === -1 && step === -1 ? 0 : at;
          const next = options[(from + step + options.length) % options.length];
          if (next) onPoint(next.value);
        } else return;
        e.preventDefault();
      }}
      className="group/yes-no flex gap-1.5 outline-none"
    >
      {options.map((option, i) => (
        <div
          key={option.label}
          id={`yes-no-${i}`}
          role="radio"
          aria-checked={i === at}
          onClick={() => onPick(option.value)}
          className={cn(
            "flex h-8 flex-1 cursor-default items-center justify-center rounded-md border text-sm hover:bg-accent",
            i === at &&
              "border-primary bg-primary text-primary-foreground group-focus-visible/yes-no:ring-2 group-focus-visible/yes-no:ring-ring/50 hover:bg-primary",
            option.value.kind === "null" && "font-mono text-xs italic",
          )}
        >
          {option.label}
        </div>
      ))}
    </div>
  );
}
