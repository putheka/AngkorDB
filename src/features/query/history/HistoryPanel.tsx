import { useVirtualizer } from "@tanstack/react-virtual";
import {
  BookmarkIcon,
  CheckIcon,
  PencilLineIcon,
  PlusIcon,
  SearchIcon,
  TextCursorInputIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import type { HistoryEntry, HistoryFilter } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConnections } from "@/features/connections/useConnections";
import { SqlText } from "@/features/query/SqlText";
import { historyLines, rowsText } from "@/features/query/history/historyDays";
import { oneLine } from "@/features/query/history/historyText";
import { openSavedQuery } from "@/features/query/history/openSavedQuery";
import {
  useClearHistory,
  useDeleteHistoryEntry,
  useHistory,
} from "@/features/query/history/useHistory";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Props {
  connectionId: string;
  connectionName: string;
  /** Put a statement into the editor, where the cursor is. */
  onInsert: (sql: string) => void;
  /** Keep a statement as a saved query. */
  onSave: (sql: string) => void;
  onClose: () => void;
}

const DAY_HEIGHT = 32;
const ENTRY_HEIGHT = 46;
/** Coloring a script of megabytes would hold up the window; the whole text is still inserted. */
const PREVIEW_LIMIT = 20_000;

const FILTERS: { value: HistoryFilter; label: string; empty: string }[] = [
  { value: "everything", label: "Everything", empty: "Statements you run show up here." },
  { value: "changes", label: "Changes", empty: "Nothing you ran changed anything." },
  { value: "failed", label: "Failed", empty: "Nothing failed." },
];

const timeOf = (entry: HistoryEntry) =>
  new Date(entry.ranAt ?? 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Every statement that was run, by day: search it, look at one, and use it again (ANG-201). */
export function HistoryPanel({ connectionId, connectionName, onInsert, onSave, onClose }: Props) {
  const [search, setSearch] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>("everything");
  const [confirmClear, setConfirmClear] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const history = useHistory(search, everywhere ? null : connectionId, filter);
  const connections = useConnections();
  const remove = useDeleteHistoryEntry();
  const clear = useClearHistory();
  const scroller = useRef<HTMLDivElement>(null);

  // The headings move on when midnight passes with the panel open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // "Clear" asks again; the question goes away if nothing is done about it.
  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const entries = useMemo(() => history.data?.pages.flat() ?? [], [history.data]);
  const lines = useMemo(() => historyLines(entries, now), [entries, now]);
  const at = entries.findIndex((entry) => entry.id === selectedId);
  const selected = entries[at];

  // The compiler can't memoize this hook's functions; it just skips this component.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => (lines[index]?.kind === "day" ? DAY_HEIGHT : ENTRY_HEIGHT),
    getItemKey: (index) => lines[index]?.key ?? index,
    overscan: 8,
  });
  const items = virtualizer.getVirtualItems();
  const lastSeen = items.at(-1)?.index ?? 0;

  // The next page is there before the end of this one is reached.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = history;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && lastSeen > lines.length - 40) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, lastSeen, lines.length]);

  const select = (index: number) => {
    const entry = entries[Math.max(0, Math.min(index, entries.length - 1))];
    if (!entry) return;
    setSelectedId(entry.id);
    const line = lines.findIndex((l) => l.kind === "entry" && l.entry.id === entry.id);
    // The first of a day comes with its heading.
    virtualizer.scrollToIndex(lines[line - 1]?.kind === "day" ? line - 1 : line);
    if (lines[line - 1]?.kind === "day") virtualizer.scrollToIndex(line);
  };
  const forget = (entry: HistoryEntry) => {
    // The one below takes its place, so a few in a row can be removed with one key.
    setSelectedId((entries[at + 1] ?? entries[at - 1])?.id ?? null);
    remove.mutate(entry.id);
  };

  const onListKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowDown") select(at + 1);
    else if (e.key === "ArrowUp") select(at === -1 ? 0 : at - 1);
    else if (e.key === "Home") select(0);
    else if (e.key === "End") select(entries.length - 1);
    else if (e.key === "Enter" && selected) onInsert(selected.sql);
    else if ((e.key === "Backspace" || e.key === "Delete") && selected) forget(selected);
    else return;
    e.preventDefault();
  };

  const nameOf = (id: string) =>
    connections.data?.find((c) => c.id === id)?.name ?? "A removed connection";
  const choice = (label: string, on: boolean, choose: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={choose}
      className={cn(
        "min-w-0 truncate rounded-md border px-2 py-0.5",
        on
          ? "border-ring bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/50",
      )}
    >
      {label}
    </button>
  );

  return (
    <section
      aria-label="Query history"
      className="flex min-h-0 w-96 max-w-full shrink-0 flex-col panel"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b pr-2 pl-3.5">
        <h2 className="flex-1 text-sm font-semibold">History</h2>
        {confirmClear ? (
          <Button
            size="xs"
            variant="destructive"
            onClick={() => {
              clear.mutate(everywhere ? null : connectionId);
              setConfirmClear(false);
            }}
          >
            <CheckIcon /> Clear all of {everywhere ? "every connection" : "this connection"}?
          </Button>
        ) : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Clear history"
            onClick={() => setConfirmClear(true)}
          >
            <Trash2Icon />
          </Button>
        )}
        <Button size="icon-xs" variant="ghost" aria-label="Close history" onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      <div className="flex shrink-0 flex-col gap-1.5 border-b p-2 text-xs">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search history"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" || entries.length === 0) return;
              e.preventDefault();
              scroller.current?.focus();
              select(Math.max(at, 0));
            }}
            placeholder="Search a table or any text"
            className="h-7 pl-7 text-xs"
          />
        </div>
        <div className="flex gap-1" role="group" aria-label="Which statements">
          {FILTERS.map((f) => choice(f.label, filter === f.value, () => setFilter(f.value)))}
        </div>
        <div className="flex gap-1" role="group" aria-label="Connections">
          {choice(connectionName, !everywhere, () => setEverywhere(false))}
          {choice("All connections", everywhere, () => setEverywhere(true))}
        </div>
      </div>

      <div
        ref={scroller}
        role="listbox"
        aria-label="Statements"
        aria-activedescendant={selected ? `history-${selected.id}` : undefined}
        tabIndex={0}
        onKeyDown={onListKey}
        className="group/list min-h-0 flex-1 overflow-y-auto outline-none"
      >
        {entries.length === 0 && !history.isPending && (
          <p className="p-4 text-center text-xs text-muted-foreground">
            {search.trim() ? "Nothing matches." : FILTERS.find((f) => f.value === filter)?.empty}
          </p>
        )}
        <div style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
          {items.map((item) => {
            const line = lines[item.index];
            if (!line) return null;
            const place = {
              height: item.size,
              transform: `translateY(${item.start}px)`,
            };
            return line.kind === "day" ? (
              <div
                key={line.key}
                role="presentation"
                style={place}
                className="absolute inset-x-0 top-0 flex items-end px-3.5 pb-1 text-xs font-medium text-muted-foreground"
              >
                {line.label}
              </div>
            ) : (
              <div
                key={line.key}
                id={`history-${line.entry.id}`}
                role="option"
                aria-selected={line.entry.id === selectedId}
                style={place}
                onClick={() => setSelectedId(line.entry.id)}
                onDoubleClick={() => onInsert(line.entry.sql)}
                className="absolute inset-x-0 top-0 px-1.5 py-px"
              >
                <HistoryRow
                  entry={line.entry}
                  selected={line.entry.id === selectedId}
                  connection={everywhere ? nameOf(line.entry.connectionId) : null}
                />
              </div>
            );
          })}
        </div>
      </div>

      {selected && (
        <div className="flex max-h-[45%] shrink-0 flex-col border-t">
          <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
            <Button size="xs" onClick={() => onInsert(selected.sql)}>
              <TextCursorInputIcon /> Insert
            </Button>
            <Button size="xs" variant="outline" onClick={() => openSavedQuery(selected.sql)}>
              <PlusIcon /> New tab
            </Button>
            <Button size="xs" variant="outline" onClick={() => onSave(selected.sql)}>
              <BookmarkIcon /> Save…
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              className="ml-auto"
              aria-label="Remove from history"
              title="Remove from history"
              onClick={() => forget(selected)}
            >
              <Trash2Icon />
            </Button>
          </div>
          {selected.connectionId !== connectionId && (
            <p className="shrink-0 px-3.5 pt-2 text-xs text-warning">
              This ran on {nameOf(selected.connectionId)}, not on {connectionName}.
            </p>
          )}
          <pre
            // Long statements scroll with the keys too.
            tabIndex={0}
            aria-label="The whole statement"
            className="min-h-0 overflow-auto px-3.5 py-2.5 text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <SqlText code={selected.sql.slice(0, PREVIEW_LIMIT)} />
            {selected.sql.length > PREVIEW_LIMIT && "…"}
          </pre>
        </div>
      )}
    </section>
  );
}

function HistoryRow({
  entry,
  selected,
  connection,
}: {
  entry: HistoryEntry;
  selected: boolean;
  /** Named when the list is of more than one. */
  connection: string | null;
}) {
  const rows = rowsText(entry);
  return (
    <div
      className={cn(
        "flex h-full flex-col justify-center gap-0.5 rounded-md px-2",
        selected
          ? "bg-accent group-focus-visible/list:ring-2 group-focus-visible/list:ring-ring group-focus-visible/list:ring-inset"
          : "hover:bg-accent/50",
      )}
    >
      <span className="truncate text-xs">
        <SqlText code={oneLine(entry.sql, 120)} />
      </span>
      <span className="flex items-center gap-2.5 overflow-hidden text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
        {timeOf(entry)}
        {!entry.ok && (
          <span className="flex items-center gap-1 text-danger">
            <XIcon className="size-3" /> Failed
          </span>
        )}
        {entry.ok && entry.changes && (
          <span className="flex items-center gap-1 text-warning">
            <PencilLineIcon className="size-3" /> {rows || "Changed"}
          </span>
        )}
        {entry.ok && !entry.changes && rows && <span>{rows}</span>}
        <span>{formatDuration(entry.durationMs)}</span>
        {entry.times > 1 && <span>{entry.times.toLocaleString("en-US")} times</span>}
        {connection !== null && <span className="ml-auto min-w-0 truncate">{connection}</span>}
      </span>
    </div>
  );
}
