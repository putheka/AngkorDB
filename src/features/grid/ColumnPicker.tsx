import { ChevronDownIcon } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";

import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { findColumns } from "@/features/grid/columns";
import { cn } from "@/lib/utils";

/**
 * Pick one column by typing part of its name: a wide table has far too many to scroll through.
 * Typing on the closed button opens the list with those letters already searched for.
 */
export function ColumnPicker({
  columns,
  value,
  onChange,
  onPicked,
  className,
}: {
  columns: { name: string; typeName: string }[];
  value: string;
  onChange: (column: string) => void;
  /** Move the focus on after a pick; `false` leaves it on the button. */
  onPicked?: () => boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const picked = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const found = useMemo(() => findColumns(columns, query), [columns, query]);

  const show = (next: boolean, typed = "") => {
    setOpen(next);
    setQuery(typed);
  };

  const onTriggerKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowDown") show(true);
    else if (e.key.length === 1 && e.key !== " ") show(true, e.key);
    else return;
    e.preventDefault();
  };

  return (
    <Popover open={open} onOpenChange={(next) => show(next)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Column: ${value || "none"}`}
          title={value}
          onKeyDown={onTriggerKeyDown}
          className={cn(
            "flex h-7 items-center gap-1.5 rounded-[min(var(--radius-md),10px)] border border-input bg-transparent pr-2 pl-2.5 text-sm transition-colors outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:border-ring dark:bg-input/30 dark:hover:bg-input/50",
            className,
          )}
        >
          <span
            className={cn("min-w-0 flex-1 truncate text-left", !value && "text-muted-foreground")}
          >
            {value || "Column"}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[90vw] gap-0 p-0"
        onOpenAutoFocus={(e) => {
          // Left alone, the letter that opened the list is selected and the next one replaces it.
          e.preventDefault();
          const box = search.current;
          box?.focus();
          box?.setSelectionRange(box.value.length, box.value.length);
        }}
        onCloseAutoFocus={(e) => {
          if (picked.current && onPicked?.()) e.preventDefault();
          picked.current = false;
        }}
      >
        {/* The list is already matched, best first. */}
        <Command shouldFilter={false} defaultValue={value} label="Columns">
          <CommandInput
            ref={search}
            value={query}
            onValueChange={setQuery}
            placeholder={`Find in ${columns.length} columns`}
            spellCheck={false}
          />
          <CommandList>
            {found.length === 0 ? (
              <p className="px-2 py-5 text-center text-xs text-muted-foreground">
                No column matches “{query.trim()}”.
              </p>
            ) : (
              <CommandGroup>
                {found.map((column) => (
                  <CommandItem
                    key={column.name}
                    value={column.name}
                    data-checked={column.name === value}
                    className="data-selected:bg-accent"
                    onSelect={() => {
                      picked.current = true;
                      onChange(column.name);
                      show(false);
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate" title={column.name}>
                      {column.name}
                    </span>
                    <span className="max-w-32 shrink-0 truncate font-mono text-[10.5px] text-muted-foreground">
                      {column.typeName}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
