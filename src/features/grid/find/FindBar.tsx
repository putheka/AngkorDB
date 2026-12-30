import { ChevronDownIcon, ChevronUpIcon, ListFilterIcon, SearchIcon, XIcon } from "lucide-react";
import type { RefObject } from "react";

import { Button } from "@/components/ui/button";
import type { Found } from "@/features/grid/find/search";
import { useShortcutLabel } from "@/features/shortcuts/labels";

const number = new Intl.NumberFormat("en-US");
/** Hidden columns that are named; the others are counted. */
const NAMED = 2;

/** "2 more in hidden notes, meta" */
function hiddenText(hidden: Found["hidden"], some: boolean): string {
  const count = hidden.reduce((sum, h) => sum + h.count, 0);
  const names = hidden.slice(0, NAMED).map((h) => h.column);
  const rest = hidden.length - names.length;
  const where = `${names.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
  return `${number.format(count)}${some ? " more" : ""} in hidden ${where}`;
}

interface FindBarProps {
  input: RefObject<HTMLInputElement | null>;
  query: string;
  onQuery: (query: string) => void;
  /** How many rows are looked through. */
  loaded: number;
  /** `null` until something was looked for. */
  found: Found | null;
  /** Which match is selected, from 0; -1 for none. */
  at: number;
  onStep: (by: 1 | -1) => void;
  onShowHidden: () => void;
  /** Ask the server for every row like this. */
  filter: { column: string; apply: () => void } | null;
  onSearchEverywhere: (() => void) | null;
  onClose: () => void;
}

/** Find in the rows on screen. A bar above them, so it never lies over what was found. */
export function FindBar({
  input,
  query,
  onQuery,
  loaded,
  found,
  at,
  onStep,
  onShowHidden,
  filter,
  onSearchEverywhere,
  onClose,
}: FindBarProps) {
  const nextKey = useShortcutLabel("grid.findNext");
  const previousKey = useShortcutLabel("grid.findPrevious");
  const rows = `${number.format(loaded)} loaded ${loaded === 1 ? "row" : "rows"}`;
  const count = found?.matches.length ?? 0;
  const hidden = found?.hidden ?? [];
  const status = !found
    ? `Looks in the ${rows}`
    : count === 0
      ? `Not in the ${rows}`
      : at === -1
        ? `${number.format(count)} in the ${rows}`
        : `${number.format(at + 1)} of ${number.format(count)} in the ${rows}`;

  return (
    <div
      role="search"
      aria-label="Find in the loaded rows"
      className="flex h-10 shrink-0 items-center gap-2 border-b px-2 text-xs"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <span className="relative w-56 min-w-28 shrink">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref={input}
          autoFocus
          value={query}
          placeholder="Find"
          aria-label="Find in the loaded rows"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
          }}
          className="h-7 w-full rounded-md border bg-background pr-2 pl-7 text-[13px] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
        />
      </span>
      <span className="flex shrink-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={count === 0}
          aria-label="Previous match"
          title={`Previous match ${previousKey}`}
          onClick={() => onStep(-1)}
        >
          <ChevronUpIcon />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={count === 0}
          aria-label="Next match"
          title={`Next match ${nextKey}`}
          onClick={() => onStep(1)}
        >
          <ChevronDownIcon />
        </Button>
      </span>
      <span role="status" className="shrink-0 text-muted-foreground tabular-nums">
        {status}
      </span>
      {hidden.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          title="Show these columns"
          onClick={onShowHidden}
          className="min-w-0 shrink text-muted-foreground"
        >
          <span className="truncate">{hiddenText(hidden, count > 0)}</span>
        </Button>
      )}
      <span className="ml-auto flex min-w-0 shrink items-center gap-1">
        {filter && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            title={`Show every row of the table that has this in ${filter.column}`}
            onClick={filter.apply}
            className="min-w-0 shrink"
          >
            <ListFilterIcon />
            <span className="truncate">Filter by {filter.column}</span>
          </Button>
        )}
        {onSearchEverywhere && (
          <Button type="button" variant="ghost" size="xs" onClick={onSearchEverywhere}>
            <SearchIcon />
            Search everywhere
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Close find"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </span>
    </div>
  );
}
