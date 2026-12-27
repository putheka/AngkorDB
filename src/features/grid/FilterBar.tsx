import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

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
import {
  OPERATORS,
  addDraftAfter,
  apply,
  arityOf,
  changeOperator,
  clearAll,
  isDirty,
  removeDraft,
  updateDraft,
  type FilterDraft,
  type FilterState,
} from "@/features/grid/filters";
import { cn } from "@/lib/utils";

export interface FilterColumn {
  name: string;
  typeName: string;
}

export interface FilterBarProps {
  columns: FilterColumn[];
  state: FilterState;
  /** The user typed or picked something; nothing is applied yet. */
  onChange: (state: FilterState) => void;
  /** The user pressed Apply or Enter; the rows should be fetched again. */
  onApply: (state: FilterState) => void;
  onClose: () => void;
  /** Bumped by the parent to put the cursor in the first box (⌘F). */
  focusToken: number;
}

/** Column, operator and value are one size, as high as the buttons beside them. */
const BOX = "h-6 min-w-0 max-w-44 flex-1 rounded-md px-2 py-0 text-xs md:text-xs";

/** A hint for what to type, from the column's type. */
function placeholderFor(typeName: string): string {
  if (typeName === "boolean") return "true or false";
  if (/^(timestamp|date)/.test(typeName)) return "2026-01-31 or 2026-01-31 08:00";
  if (/^(uuid)/.test(typeName)) return "uuid";
  return "value";
}

/**
 * One line: Conditions or SQL, the first condition, Apply. More conditions line up below the first.
 * Conditions combined with AND, or one raw `WHERE`. Nothing reaches the server until Apply (or
 * Enter), so a half-typed row never costs a query. Values are text, cast by the server to the
 * column's type.
 */
export function FilterBar({
  columns,
  state,
  onChange,
  onApply,
  onClose,
  focusToken,
}: FilterBarProps) {
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const firstColumn = columns[0]?.name ?? "";

  useEffect(() => {
    if (focusToken === 0) return;
    // The box still waiting for a value, else the first one.
    const boxes = [...(root.current?.querySelectorAll("input") ?? [])];
    (boxes.find((box) => box.value === "") ?? boxes[0])?.focus();
  }, [focusToken]);

  const edit = (next: FilterState) => {
    setError(null);
    onChange(next);
  };

  const submit = () => {
    const result = apply(state);
    setError(result.error);
    if (!result.error) onApply(result.state);
  };

  const clear = () => {
    setError(null);
    onApply(clearAll(state, firstColumn));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Menus (the column and operator pickers) render outside the bar but their key presses
    // still bubble here: Enter picks an item and Escape closes the menu, not the bar.
    if (!(e.target instanceof Node) || !root.current?.contains(e.target)) return;
    const inInput = e.target instanceof HTMLInputElement;
    if (e.key === "Enter" && !e.shiftKey && inInput) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const dirty = isDirty(state);
  const hasAnything =
    state.applied.filters.length > 0 ||
    state.applied.rawWhere !== null ||
    state.rawText.trim() !== "" ||
    state.drafts.some((d) => d.values.some((v) => v.trim() !== ""));

  return (
    <div
      ref={root}
      role="search"
      aria-label="Filter rows"
      onKeyDown={onKeyDown}
      className="@container/filter flex shrink-0 flex-col gap-1.5 border-b bg-muted/30 px-2 py-1.5 text-xs"
    >
      {/* The mode, the conditions, the buttons. In a narrow grid the conditions get their own line. */}
      <div className="flex flex-wrap items-start gap-1.5">
        <div
          role="tablist"
          aria-label="Filter mode"
          className="flex h-6 shrink-0 rounded-md border p-0.5"
        >
          {(["conditions", "raw"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={state.mode === mode}
              onClick={() => edit({ ...state, mode })}
              className={cn(
                "flex items-center rounded px-2",
                state.mode === mode
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {mode === "conditions" ? "Conditions" : "SQL"}
            </button>
          ))}
        </div>
        <div className="order-last flex w-full min-w-0 flex-col gap-1.5 @[43rem]/filter:order-none @[43rem]/filter:w-0 @[43rem]/filter:flex-1">
          {state.mode === "raw" ? (
            <div className="flex items-center gap-2">
              <span className="font-mono text-muted-foreground">WHERE</span>
              <Input
                value={state.rawText}
                onChange={(e) => edit({ ...state, rawText: e.target.value })}
                placeholder={"status = 'active' AND balance > 100"}
                aria-label="WHERE condition"
                spellCheck={false}
                autoComplete="off"
                className={cn(BOX, "max-w-none font-mono")}
              />
            </div>
          ) : (
            state.drafts.map((draft) => (
              <ConditionRow
                key={draft.id}
                draft={draft}
                columns={columns}
                onColumn={(column) => edit(updateDraft(state, draft.id, { column }))}
                onOperator={(op) => edit(changeOperator(state, draft.id, op))}
                onValues={(values) => edit(updateDraft(state, draft.id, { values }))}
                onAdd={() => edit(addDraftAfter(state, draft.id, firstColumn))}
                onRemove={() => edit(removeDraft(state, draft.id, firstColumn))}
              />
            ))
          )}
          {state.mode === "conditions" && state.drafts.length > 1 && (
            <span className="text-muted-foreground">All of these must match.</span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button size="xs" variant={dirty ? "default" : "outline"} onClick={submit}>
            Apply
          </Button>
          <Button size="xs" variant="ghost" disabled={!hasAnything} onClick={clear}>
            Clear all
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label="Hide filter" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

interface ConditionRowProps {
  draft: FilterDraft;
  columns: FilterColumn[];
  onColumn: (column: string) => void;
  onOperator: (op: FilterDraft["op"]) => void;
  onValues: (values: string[]) => void;
  onAdd: () => void;
  onRemove: () => void;
}

function ConditionRow({
  draft,
  columns,
  onColumn,
  onOperator,
  onValues,
  onAdd,
  onRemove,
}: ConditionRowProps) {
  const root = useRef<HTMLDivElement>(null);
  const arity = arityOf(draft.op);
  const typeName = columns.find((c) => c.name === draft.column)?.typeName ?? "";
  const placeholder = placeholderFor(typeName);
  const setValue = (index: number, value: string) => {
    const values = [...draft.values];
    values[index] = value;
    onValues(values);
  };

  return (
    <div ref={root} className="flex items-center gap-1.5">
      <ColumnPicker
        columns={columns}
        value={draft.column}
        onChange={onColumn}
        // Next comes what to look for, so the cursor is already there.
        onPicked={() => {
          const box = root.current?.querySelector("input");
          box?.focus();
          return Boolean(box);
        }}
        className={BOX}
      />

      <Select value={draft.op} onValueChange={(op) => onOperator(op as FilterDraft["op"])}>
        <SelectTrigger
          size="sm"
          className={cn(BOX, "min-w-24 data-[size=sm]:h-6 [&_svg]:size-3.5!")}
          aria-label="Operator"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OPERATORS.map((o) => (
            <SelectItem key={o.op} value={o.op}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {arity === 0 ? null : arity === 2 ? (
        <>
          <Input
            value={draft.values[0] ?? ""}
            onChange={(e) => setValue(0, e.target.value)}
            placeholder={placeholder}
            aria-label="From"
            spellCheck={false}
            autoComplete="off"
            className={BOX}
          />
          <span className="text-muted-foreground">and</span>
          <Input
            value={draft.values[1] ?? ""}
            onChange={(e) => setValue(1, e.target.value)}
            placeholder={placeholder}
            aria-label="To"
            spellCheck={false}
            autoComplete="off"
            className={BOX}
          />
        </>
      ) : (
        <Input
          value={draft.values[0] ?? ""}
          onChange={(e) => setValue(0, e.target.value)}
          placeholder={arity === "list" ? 'a, b, "c, d"' : placeholder}
          aria-label="Value"
          spellCheck={false}
          autoComplete="off"
          className={BOX}
        />
      )}
      {/* No value to type: the buttons still line up with the rows around. */}
      {arity === 0 && <span className={BOX} />}

      <Button size="icon-xs" variant="ghost" aria-label="Remove condition" onClick={onRemove}>
        <MinusIcon />
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label="Add condition" onClick={onAdd}>
        <PlusIcon />
      </Button>
    </div>
  );
}
