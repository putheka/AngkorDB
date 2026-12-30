import { useQuery } from "@tanstack/react-query";
import { CalendarIcon, CheckIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import type { FilterOp } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ColumnPicker } from "@/features/grid/ColumnPicker";
import { typeKind } from "@/features/grid/columnHeader";
import { editorKindOf } from "@/features/grid/editing/editorKind";
import {
  arityOf,
  changeOperator,
  formatList,
  fromText,
  operatorLabel,
  OPERATORS,
  parseList,
  type ConditionText,
  type FilterDraft,
} from "@/features/grid/filters";
import { commands } from "@/lib/ipc";
import { cn } from "@/lib/utils";

export interface FilterColumn {
  name: string;
  typeName: string;
  typeOid: number;
}

interface ConditionEditorProps {
  connectionId: string;
  columns: FilterColumn[];
  start: ConditionText;
  /** "Add" for a new condition, "Change" for one that is there. */
  verb: string;
  onDone: (condition: Omit<FilterDraft, "id">) => void;
}

/** ↑ and ↓ go from one value of the list to the next. */
function moveInList(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const all = [...e.currentTarget.querySelectorAll("button")];
  const at = all.findIndex((b) => b === document.activeElement);
  if (at < 0) return;
  e.preventDefault();
  all.at((at + (e.key === "ArrowDown" ? 1 : -1)) % all.length)?.focus();
}

/** Column, "is", and a value in a box that suits its type. Return applies it. */
export function ConditionEditor({
  connectionId,
  columns,
  start,
  verb,
  onDone,
}: ConditionEditorProps) {
  const [text, setText] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const column = columns.find((c) => c.name === text.column);
  const editor = editorKindOf({ typeOid: column?.typeOid ?? 0 });
  const kind = typeKind(column?.typeName ?? "", column?.typeOid);
  const arity = arityOf(text.op);

  // A type of their own is an enum when the catalog has values for it.
  const labels = useQuery({
    queryKey: ["schema", connectionId, "enum", column?.typeOid],
    queryFn: () => commands.listEnumValues(connectionId, column?.typeOid ?? 0),
    enabled: editor === "userType",
    staleTime: 60_000,
  });
  const choices = editor === "bool" ? ["true", "false"] : (labels.data ?? []);

  const change = (next: ConditionText) => {
    setError(null);
    setText(next);
  };
  const setBox = (index: number, value: string) => {
    const boxes = [...text.boxes];
    boxes[index] = value;
    change({ ...text, boxes });
  };
  const finish = (next: ConditionText) => {
    const condition = fromText(next);
    if (typeof condition === "string") setError(condition);
    else onDone(condition);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Return in a menu that belongs to this editor picks there.
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    if (!root.current?.contains(e.target)) return;
    e.preventDefault();
    finish(text);
  };

  const box = (index: number, label: string) => (
    <ValueBox
      label={label}
      value={text.boxes[index] ?? ""}
      picker={editor === "date" ? "date" : editor.startsWith("timestamp") ? "datetime-local" : null}
      numeric={editor === "integer" || editor === "decimal"}
      placeholder={arity === "list" ? 'a, b, "c, d"' : "value"}
      autoFocus={index === 0}
      onChange={(value) => setBox(index, value)}
    />
  );

  let value;
  if (arity === 0) value = null;
  else if (choices.length > 0 && (arity === 1 || arity === "list")) {
    const chosen = arity === "list" ? parseList(text.boxes[0] ?? "") : [text.boxes[0] ?? ""];
    value = (
      <div
        role={arity === "list" ? "group" : "radiogroup"}
        aria-label="Value"
        onKeyDown={moveInList}
        className="flex max-h-48 flex-col overflow-y-auto"
      >
        {choices.map((choice, i) => {
          const on = chosen.includes(choice);
          return (
            <button
              key={choice}
              type="button"
              role={arity === "list" ? "checkbox" : "radio"}
              aria-checked={on}
              autoFocus={chosen.some((c) => choices.includes(c)) ? choice === chosen[0] : i === 0}
              onClick={() => {
                if (arity !== "list") return finish({ ...text, boxes: [choice] });
                const next = on ? chosen.filter((c) => c !== choice) : [...chosen, choice];
                setBox(0, formatList(next));
              }}
              className="flex h-7 shrink-0 items-center gap-2 rounded-md px-2 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CheckIcon aria-hidden className={cn("size-3.5", !on && "invisible")} />
              <span className="truncate">{choice}</span>
            </button>
          );
        })}
      </div>
    );
  } else if (arity === 2) {
    value = (
      <div className="flex flex-col gap-1.5">
        {box(0, "From")}
        {box(1, "To")}
      </div>
    );
  } else value = box(0, "Value");

  // One click on a value of the list is the whole answer: no button needed.
  const picksAtOnce = choices.length > 0 && arity === 1;
  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex flex-col gap-2">
      <div className="flex gap-1.5">
        <ColumnPicker
          columns={columns}
          value={text.column}
          // Another column holds other values.
          onChange={(name) => change({ ...text, column: name, boxes: text.boxes.map(() => "") })}
          onPicked={() => {
            const first = root.current?.querySelector("input");
            first?.focus();
            return Boolean(first);
          }}
          className="h-7 min-w-0 flex-1 rounded-md px-2 py-0 text-xs"
        />
        <Select
          value={text.op}
          onValueChange={(op) => change(changeOperator(text, op as FilterOp))}
        >
          <SelectTrigger
            size="sm"
            aria-label="Comparison"
            className="min-w-0 flex-1 px-2 text-xs data-[size=sm]:h-7 [&_svg]:size-3.5!"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {OPERATORS.map(({ op }) => (
              <SelectItem key={op} value={op}>
                {operatorLabel(op, kind)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {value}
      {(text.op === "like" || text.op === "iLike") && (
        <p className="text-xs text-muted-foreground">% stands for any text: %son finds Johnson.</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {!picksAtOnce && (
        <Button size="sm" onClick={() => finish(text)}>
          {verb} filter
        </Button>
      )}
    </div>
  );
}

function ValueBox({
  label,
  value,
  picker,
  numeric,
  placeholder,
  autoFocus,
  onChange,
}: {
  label: string;
  value: string;
  /** A calendar beside the box: a date can be typed or picked. */
  picker: "date" | "datetime-local" | null;
  numeric: boolean;
  placeholder: string;
  autoFocus: boolean;
  onChange: (value: string) => void;
}) {
  const calendar = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={picker === null ? placeholder : "2026-01-31"}
        aria-label={label}
        inputMode={numeric ? "decimal" : undefined}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        className={cn("h-7 px-2 py-0 text-xs md:text-xs", picker && "pr-8")}
      />
      {picker && (
        <>
          <input
            ref={calendar}
            type={picker}
            tabIndex={-1}
            aria-hidden
            onChange={(e) => onChange(e.target.value.replace("T", " "))}
            className="pointer-events-none absolute right-0 bottom-0 size-7 opacity-0"
          />
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Pick ${label.toLowerCase()} from a calendar`}
            className="absolute top-0.5 right-0.5 text-muted-foreground"
            onClick={() => calendar.current?.showPicker()}
          >
            <CalendarIcon />
          </Button>
        </>
      )}
    </div>
  );
}
