import { CalendarIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import type { QueryField } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fromPicker, nowFor } from "@/features/grid/editing/moments";
import {
  choicesOf,
  isMissing,
  kindOf,
  problemOf,
  takesEmpty,
  valueOf,
  type FieldValues,
} from "@/features/query/fields/fields";
import { keyText } from "@/features/shortcuts/keys";
import { cn } from "@/lib/utils";

interface Props {
  fields: readonly QueryField[];
  values: FieldValues;
  /** A run needs this one first. Another object each time, to go there again. */
  asked: { name: string } | null;
  /** The server refused the value it has now. */
  refused: string | null;
  onChange: (name: string, value: string | null) => void;
  /** Return in the box of `name`. */
  onRun: (name: string) => void;
}

/** A box for each `:name` in the query, above its results (ANG-203). */
export function FieldRow({ fields, values, asked, refused, onChange, onRun }: Props) {
  const root = useRef<HTMLDivElement>(null);
  /** The request that was followed: once, and it may have to wait for its box to be there. */
  const followed = useRef<{ name: string } | null>(null);
  useEffect(() => {
    if (!asked || followed.current === asked) return;
    const box = root.current?.querySelector<HTMLElement>(
      `[data-field="${CSS.escape(asked.name)}"]`,
    );
    if (!box) return;
    followed.current = asked;
    box.focus();
  }, [asked, fields]);

  const told = fields.find((f) => problemOf(f, values) !== null);
  const wanted = asked && fields.find((f) => f.name === asked.name && isMissing(f, values));
  return (
    <div
      ref={root}
      role="group"
      aria-label="Fields of the query"
      className="max-h-32 shrink-0 overflow-y-auto border-b px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {fields.map((field) => (
          <Field
            key={field.name}
            field={field}
            values={values}
            wrong={refused === field.name || wanted === field || problemOf(field, values) !== null}
            onChange={(value) => onChange(field.name, value)}
            onRun={() => onRun(field.name)}
          />
        ))}
      </div>
      {(wanted ?? told) && (
        <p role="status" className="mt-1.5 text-xs text-danger">
          {wanted
            ? `Fill in ${wanted.name} to run this, or set it to NULL.`
            : told && `${told.name}: ${problemOf(told, values)}`}
        </p>
      )}
    </div>
  );
}

function Field({
  field,
  values,
  wrong,
  onChange,
  onRun,
}: {
  field: QueryField;
  values: FieldValues;
  wrong: boolean;
  onChange: (value: string | null) => void;
  onRun: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const value = valueOf(values, field.name);
  const kind = kindOf(field);
  const choices = choicesOf(field);
  const id = `field-${field.name}`;
  const typeName = field.fieldType?.typeName;
  const hasPicker = kind === "date" || kind === "timestamp" || kind === "timestamptz";

  // Tab goes from box to box. What the buttons beside one do can be typed in it (`now`, ⌘⌫), and
  // a click on them goes back to it.
  const set = (next: string | null) => {
    onChange(next);
    document.getElementById(id)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") {
      e.preventDefault();
      onChange(null);
    } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      // Return in a box that was never touched: an empty text is what it says.
      if (value === undefined && takesEmpty(field)) onChange("");
      onRun();
    }
  };

  return (
    <div className="group/field flex items-center gap-1.5">
      <label htmlFor={id} title={typeName} className="max-w-40 truncate text-xs font-medium">
        {field.name}
      </label>
      {choices.length > 0 ? (
        <Select value={value ?? ""} onValueChange={onChange}>
          <SelectTrigger
            id={id}
            data-field={field.name}
            size="sm"
            aria-invalid={wrong}
            // Space and the arrows open the list; Return runs, as in the other boxes.
            onKeyDown={value === undefined ? undefined : onKeyDown}
            className="min-w-28 text-xs"
          >
            <SelectValue placeholder={value === null ? "NULL" : "Choose"} />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {choices.map((choice) => (
              <SelectItem key={choice} value={choice}>
                {choice}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          id={id}
          data-field={field.name}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={value === null ? "NULL" : (typeName ?? "")}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={wrong}
          className={cn(
            "h-7 text-xs md:text-xs",
            kind === "integer" || kind === "decimal" ? "w-28 tabular-nums" : "w-44",
          )}
        />
      )}
      {(hasPicker || kind === "time") && (
        <Button size="xs" variant="ghost" tabIndex={-1} onClick={() => set(nowFor(kind))}>
          {kind === "date" ? "Today" : "Now"}
        </Button>
      )}
      {hasPicker && (
        <span className="relative">
          <Button
            size="icon-xs"
            variant="ghost"
            tabIndex={-1}
            aria-label={`Pick ${field.name} from a calendar`}
            onClick={() => picker.current?.showPicker()}
          >
            <CalendarIcon />
          </Button>
          {/* The browser's own picker; its value is turned into text when chosen. */}
          <input
            ref={picker}
            type={kind === "date" ? "date" : "datetime-local"}
            step={1}
            tabIndex={-1}
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-0 size-0 opacity-0"
            onChange={(e) => e.target.value && onChange(fromPicker(kind, e.target.value))}
          />
        </span>
      )}
      <Button
        size="xs"
        variant={value === null ? "secondary" : "quiet"}
        tabIndex={-1}
        aria-pressed={value === null}
        aria-label={`Set ${field.name} to NULL`}
        title={keyText("Set to NULL (⌘⌫)")}
        onClick={() => set(null)}
        className={cn(
          "px-1.5",
          // Only for the field at hand: one for each would be all there is to see.
          value !== null &&
            "opacity-0 group-focus-within/field:opacity-100 group-hover/field:opacity-100",
        )}
      >
        NULL
      </Button>
    </div>
  );
}
