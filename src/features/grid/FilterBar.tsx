import { PlusIcon, XIcon } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ConditionEditor, type FilterColumn } from "@/features/grid/ConditionEditor";
import { typeKind } from "@/features/grid/columnHeader";
import {
  appliedCount,
  clearAll,
  conditionText,
  describeCondition,
  removeCondition,
  replaceCondition,
  toText,
  withCondition,
  withRawWhere,
  type FilterState,
} from "@/features/grid/filters";

export interface FilterBarProps {
  connectionId: string;
  columns: FilterColumn[];
  state: FilterState;
  /** The conditions changed: the rows should be fetched again. */
  onApply: (state: FilterState) => void;
  onClose: () => void;
  /** Ask for a new condition from outside (⇧⌘F, "Filter by this column"). */
  adding: { column: string | null } | null;
  onAdding: (adding: { column: string | null } | null) => void;
}

const CHIP = "flex h-6 min-w-0 max-w-full items-center rounded-md border bg-background text-xs";
const CHIP_TEXT =
  "flex h-full min-w-0 items-center gap-1 rounded-l-md pl-2 pr-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The conditions in force as chips: `status is active` and `total is at least 10`. Click one to
 * change it, × to take it away. A `WHERE` of your own is one more chip. All of them must match.
 */
export function FilterBar({
  connectionId,
  columns,
  state,
  onApply,
  onClose,
  adding,
  onAdding,
}: FilterBarProps) {
  const kindOf = (name: string) => {
    const column = columns.find((c) => c.name === name);
    return typeKind(column?.typeName ?? "", column?.typeOid);
  };
  const { rawWhere } = state.applied;
  const count = appliedCount(state);

  const chips: { key: string; node: ReactNode }[] = state.drafts.map((draft) => {
    const { column, words, value } = describeCondition(draft, kindOf(draft.column));
    return {
      key: draft.id,
      node: (
        <Chip
          name={conditionText(draft, kindOf(draft.column))}
          onRemove={() => onApply(removeCondition(state, draft.id))}
          editor={(close) => (
            <ConditionEditor
              connectionId={connectionId}
              columns={columns}
              start={toText(draft)}
              verb="Change"
              onDone={(condition) => {
                close();
                onApply(replaceCondition(state, draft.id, condition));
              }}
            />
          )}
        >
          <span className="truncate font-medium">{column}</span>
          <span className="shrink-0 text-muted-foreground">{words}</span>
          {value && <span className="truncate">{value}</span>}
        </Chip>
      ),
    };
  });
  if (rawWhere) {
    chips.push({
      key: "where",
      node: (
        <Chip
          name={`WHERE ${rawWhere}`}
          onRemove={() => onApply(withRawWhere(state, ""))}
          editor={(close) => (
            <WhereEditor
              start={rawWhere}
              onDone={(text) => {
                close();
                onApply(withRawWhere(state, text));
              }}
            />
          )}
        >
          <span className="shrink-0 font-mono text-muted-foreground">WHERE</span>
          <span className="truncate font-mono">{rawWhere}</span>
        </Chip>
      ),
    });
  }

  return (
    <div
      role="search"
      aria-label="Filter rows"
      className="flex shrink-0 items-start gap-2 border-b bg-muted/30 px-2 py-1.5 text-xs"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {chips.map(({ key, node }, i) => (
          <Fragment key={key}>
            {i > 0 && <span className="text-muted-foreground">and</span>}
            {node}
          </Fragment>
        ))}
        <Popover
          open={adding !== null}
          onOpenChange={(open) => onAdding(open ? { column: null } : null)}
        >
          <PopoverTrigger asChild>
            <Button size="xs" variant="ghost">
              <PlusIcon />
              {count > 0 ? "And" : "Add a filter"}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80">
            <NewFilter
              // Asked for another column while it is open: start over with that one.
              key={adding?.column ?? ""}
              connectionId={connectionId}
              columns={columns}
              column={adding?.column ?? columns[0]?.name ?? ""}
              rawWhere={rawWhere}
              onDone={(next) => {
                onAdding(null);
                onApply(next(state));
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {count > 1 && (
          <Button size="xs" variant="ghost" onClick={() => onApply(clearAll(state))}>
            Clear all
          </Button>
        )}
        <Button size="icon-xs" variant="ghost" aria-label="Hide filter" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
    </div>
  );
}

function Chip({
  name,
  children,
  editor,
  onRemove,
}: {
  name: string;
  children: ReactNode;
  editor: (close: () => void) => ReactNode;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={CHIP}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Change filter: ${name}`}
            title={name}
            className={CHIP_TEXT}
          >
            {children}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          {editor(() => setOpen(false))}
        </PopoverContent>
      </Popover>
      <button
        type="button"
        aria-label={`Remove filter: ${name}`}
        onClick={onRemove}
        className="flex h-full w-5 shrink-0 items-center justify-center rounded-r-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <XIcon aria-hidden className="size-3" />
      </button>
    </div>
  );
}

function NewFilter({
  connectionId,
  columns,
  column,
  rawWhere,
  onDone,
}: {
  connectionId: string;
  columns: FilterColumn[];
  column: string;
  rawWhere: string | null;
  onDone: (next: (state: FilterState) => FilterState) => void;
}) {
  const [asSql, setAsSql] = useState(false);
  return (
    <>
      {asSql ? (
        <WhereEditor
          start={rawWhere ?? ""}
          onDone={(text) => onDone((state) => withRawWhere(state, text))}
        />
      ) : (
        <ConditionEditor
          connectionId={connectionId}
          columns={columns}
          start={{ column, op: "eq", boxes: [""] }}
          verb="Add"
          onDone={({ column: name, op, values }) =>
            onDone((state) => withCondition(state, name, op, values))
          }
        />
      )}
      <button
        type="button"
        onClick={() => setAsSql(!asSql)}
        className="self-start rounded text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {asSql ? "Pick a column instead" : "Write a WHERE instead"}
      </button>
    </>
  );
}

function WhereEditor({ start, onDone }: { start: string; onDone: (text: string) => void }) {
  const [text, setText] = useState(start);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onDone(text);
      }}
      className="flex flex-col gap-2"
    >
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="status = 'active' OR balance > 100"
        aria-label="WHERE condition"
        spellCheck={false}
        autoComplete="off"
        autoFocus
        className="h-7 px-2 py-0 font-mono text-xs md:text-xs"
      />
      <Button type="submit" size="sm" disabled={text.trim() === "" && start === ""}>
        {start === "" ? "Add filter" : "Change filter"}
      </Button>
    </form>
  );
}
