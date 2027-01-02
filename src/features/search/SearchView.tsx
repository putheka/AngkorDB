import { useQueries, useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, Loader2Icon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import type { ObjectKind, TableMatch, ValueSearchStatus } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { openTableWhere } from "@/features/grid/fkNavigation";
import { useRowFocus } from "@/features/grid/rowFocus";
import { useTableViews } from "@/features/grid/tableViews";
import {
  RETRY_TIMEOUT_MS,
  formProblem,
  fraction,
  keyText,
  mergeResults,
  nothingText,
  openCondition,
  pieces,
  rowsText,
  skippedText,
  summary,
  toRequest,
  type SearchForm,
} from "@/features/search/searchModel";
import { forgetResults, tabState, useSearchTabs } from "@/features/search/searchTabs";
import { track } from "@/features/jobs/jobs";
import { OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { useObjects } from "@/features/sidebar/useSchema";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { tableTabId, useTabsStore } from "@/stores/tabs";

const SELECT = "h-8 rounded-lg border bg-background px-2 text-sm";
const SEARCHABLE: ObjectKind[] = ["table", "partitionedTable", "materializedView"];

/** Ask about a search every quarter of a second while it runs, in the background too. */
function useSearchStatus(id: string | null) {
  return useQuery({
    queryKey: ["valueSearch", id],
    queryFn: () => commands.valueSearchStatus(id ?? ""),
    enabled: id !== null,
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      query.state.data?.state === "running" || !query.state.data ? 250 : false,
    retry: false,
    // Still there after an hour in another tab; `forgetResults` lets go of it.
    gcTime: Infinity,
  });
}

interface Props {
  connectionId: string;
  tabId: string;
  schema: string;
}

/** Look for one value in every column of a schema that could hold it. */
export function SearchView({ connectionId, tabId, schema }: Props) {
  const saved = useSearchTabs((s) => s.byTab[tabId]);
  const state = saved ?? tabState(tabId);
  const { form, searchId, retries } = state;
  // What the results are about, while something else is typed in the box.
  const asked = state.asked ?? form;
  const setForm = (patch: Partial<SearchForm>) => useSearchTabs.getState().setForm(tabId, patch);

  const objects = useObjects(connectionId, schema);
  const status = useSearchStatus(searchId);
  const retryStatuses = useQueries({
    queries: retries.map((r) => ({
      queryKey: ["valueSearch", r.id],
      queryFn: () => commands.valueSearchStatus(r.id),
      refetchIntervalInBackground: true,
      refetchInterval: (query: { state: { data?: ValueSearchStatus } }) =>
        query.state.data?.state === "running" || !query.state.data ? 250 : (false as const),
      retry: false,
      gcTime: Infinity,
    })),
  });

  const [problem, setProblem] = useState<string | null>(null);
  const merged = mergeResults(
    status.data,
    retries.map((r, i) => ({ table: r.table, status: retryStatuses[i]?.data })),
  );
  const running =
    searchId !== null && (status.data === undefined ? !status.isError : merged.running);
  const searched = status.data;

  async function stopAll() {
    for (const id of [searchId, ...retries.map((r) => r.id)]) {
      if (id) await commands.cancelValueSearch(connectionId, id).catch(() => false);
    }
  }

  async function start(event?: FormEvent) {
    event?.preventDefault();
    const wrong = formProblem(form);
    if (wrong) {
      setProblem(wrong);
      return;
    }
    setProblem(null);
    // One search at a time in a tab: the one before is stopped, and its results go.
    await stopAll();
    try {
      const id = await commands.startValueSearch(connectionId, toRequest(schema, form));
      track({
        id,
        kind: "search",
        what: `“${form.value.trim()}” in ${schema}`,
        connectionId,
        tabId,
      });
      const before = tabState(tabId);
      useSearchTabs
        .getState()
        .update(tabId, { connectionId, asked: form, searchId: id, retries: [], at: null });
      forgetResults(before);
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }

  async function retry(table: string) {
    try {
      const id = await commands.startValueSearch(
        connectionId,
        toRequest(schema, asked, { tables: [table], tableTimeoutMs: RETRY_TIMEOUT_MS }),
      );
      track({
        id,
        kind: "search",
        what: `“${asked.value.trim()}” in ${table}`,
        connectionId,
        tabId,
      });
      useSearchTabs.getState().update(tabId, {
        connectionId,
        retries: [...tabState(tabId).retries.filter((r) => r.table !== table), { id, table }],
      });
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }

  const kindOf = (table: string): ObjectKind =>
    objects.data?.find((o) => o.name === table)?.kind ?? "table";

  /** Show a table, and when a row is given only that row, with its details. */
  async function open(match: TableMatch, index: number | null) {
    const row = index === null ? undefined : match.sample[index];
    const conditions = row ? openCondition(match, row) : null;
    useSearchTabs.getState().update(tabId, { at: hitId(match, index) });
    try {
      if (conditions) {
        await openTableWhere(connectionId, match.schema, match.table, conditions);
        const table = tableTabId(match.schema, match.table);
        useTableViews.getState().update(table, { mode: "data" });
        if (!useLayoutStore.getState().detailOpen) useLayoutStore.getState().toggleDetail();
        useRowFocus.getState().request(table);
      } else {
        useTabsStore
          .getState()
          .openTable({ schema: match.schema, name: match.table, kind: kindOf(match.table) }, true);
      }
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }

  // "Find this value everywhere" asked for a search on arrival: start it once. The flag is taken
  // from the store (not from this render), so a second run of the effect can't start it again.
  const autoStart = state.autoStart;
  useEffect(() => {
    if (!autoStart || !tabState(tabId).autoStart) return;
    useSearchTabs.getState().update(tabId, { autoStart: false });
    // Not in the effect itself: starting sets state, and an effect may only do that later.
    setTimeout(() => void start(), 0);
    // `start` reads the form of this render, which is the one `autoStart` came with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  // Back from a row that was opened here: the cursor is on that hit again.
  const list = useRef<HTMLDivElement>(null);
  const [cameBackTo] = useState(state.at);
  useEffect(() => {
    if (cameBackTo === null) return;
    list.current?.querySelector<HTMLElement>(`[data-hit="${CSS.escape(cameBackTo)}"]`)?.focus();
  }, [cameBackTo]);

  /** The arrows go through the hits, and up from the first one to the box. */
  const box = useRef<HTMLInputElement>(null);
  const onArrows = (e: KeyboardEvent<HTMLElement>) => {
    const hits = [...(list.current?.querySelectorAll<HTMLElement>("[data-hit]") ?? [])];
    const at = hits.findIndex((hit) => hit === document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: hits.length - 1 }[e.key];
    if (to === undefined || e.metaKey || e.ctrlKey || e.altKey || hits.length === 0) return;
    e.preventDefault();
    if (to < 0) box.current?.focus();
    else hits[Math.min(to, hits.length - 1)]?.focus();
  };

  const failed = searched?.state === "failed" ? searched.error : null;
  const shownError = problem ?? (failed ? failed.message : null);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form
        onSubmit={(e) => void start(e)}
        className="flex flex-wrap items-center gap-2 border-b p-3"
      >
        <div className="relative min-w-60 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={box}
            autoFocus={cameBackTo === null}
            onKeyDown={(e) => e.key === "ArrowDown" && onArrows(e)}
            value={form.value}
            onChange={(e) => {
              setProblem(null);
              setForm({ value: e.target.value });
            }}
            placeholder={`A value to look for in ${schema}: an email, an id, a name…`}
            aria-label="Value to look for"
            spellCheck={false}
            className="h-8 pl-8"
          />
        </div>
        <select
          className={SELECT}
          aria-label="How the value is compared with text"
          value={form.mode}
          onChange={(e) =>
            setForm({
              mode: e.target.value === "exact" ? "exact" : "contains",
              // JSON is only searched inside.
              includeJson: e.target.value === "exact" ? false : form.includeJson,
            })
          }
        >
          <option value="contains">Contains</option>
          <option value="exact">Is exactly</option>
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={form.caseSensitive}
            onChange={(e) => setForm({ caseSensitive: e.target.checked })}
          />
          Match case
        </label>
        <label
          className={cn(
            "flex items-center gap-1.5 text-sm",
            form.mode === "exact" && "text-muted-foreground",
          )}
          title={form.mode === "exact" ? "JSON is only searched with “Contains”" : undefined}
        >
          <input
            type="checkbox"
            disabled={form.mode === "exact"}
            checked={form.includeJson}
            onChange={(e) => setForm({ includeJson: e.target.checked })}
          />
          Look in JSON
        </label>
        <TablePicker
          tables={(objects.data ?? [])
            .filter((o) => SEARCHABLE.includes(o.kind))
            .map((o) => o.name)}
          picked={form.tables}
          onChange={(tables) => setForm({ tables })}
        />
        {running ? (
          <Button type="button" variant="outline" onClick={() => void stopAll()}>
            Stop
          </Button>
        ) : (
          <Button type="submit">Search</Button>
        )}
      </form>

      {shownError && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <TriangleAlertIcon className="size-4 shrink-0" />
          {shownError}
        </div>
      )}

      {searched && (
        <Progress
          status={searched}
          running={running}
          found={merged.matches.length}
          cancelled={searched.state === "cancelled"}
        />
      )}

      <div ref={list} onKeyDown={onArrows} className="min-h-0 flex-1 overflow-y-auto p-3">
        {searchId === null ? (
          <Hint schema={schema} />
        ) : (
          <div className="flex flex-col gap-3">
            {merged.matches.map((match) => (
              <MatchCard
                key={`${match.schema}.${match.table}`}
                match={match}
                form={asked}
                icon={kindOf(match.table)}
                onOpen={(index) => void open(match, index)}
              />
            ))}
            {!running &&
              searched &&
              merged.matches.length === 0 &&
              merged.problems.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  {nothingText(schema, asked.value, searched)}
                </p>
              )}
          </div>
        )}
      </div>

      {/* Below the list and not in it, so that nothing under the pointer moves. */}
      {searched && (merged.problems.length > 0 || !running) && (
        <footer className="max-h-40 shrink-0 overflow-y-auto border-t px-3 py-2 text-xs text-muted-foreground">
          {merged.problems.length > 0 && (
            <Problems
              problems={merged.problems}
              retrying={retries
                .filter((_, i) => (retryStatuses[i]?.data?.state ?? "running") === "running")
                .map((r) => r.table)}
              onRetry={(table) => void retry(table)}
            />
          )}
          {!running && (
            <details>
              <summary className="w-fit cursor-default marker:text-muted-foreground/60">
                {summary(searched, merged.matches.length, merged.problems.length)}
              </summary>
              <div className="flex flex-col gap-0.5 pt-1 pl-3 select-text">
                {searched.skipped.length === 0 ? (
                  <p>No table was skipped.</p>
                ) : (
                  skippedText(searched.skipped).map((line) => <p key={line}>{line}</p>)
                )}
              </div>
            </details>
          )}
        </footer>
      )}
    </div>
  );
}

/** Which hit it is, for the way back. Without a row: the table itself. */
const hitId = (match: TableMatch, index: number | null) => `${match.table}:${index ?? "table"}`;

function Hint({ schema }: { schema: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-2 py-10 text-center text-sm text-muted-foreground">
      <p className="text-foreground">Where is this value used?</p>
      <p>
        Type an email, an id, a name or a uuid. Every table of {schema} is searched, in every column
        that could hold it, and each hit opens the row.
      </p>
      <p className="text-xs">Nothing is changed: the search only reads.</p>
    </div>
  );
}

function Progress({
  status,
  running,
  found,
  cancelled,
}: {
  status: ValueSearchStatus;
  running: boolean;
  found: number;
  cancelled: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 border-b px-3 py-2">
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full bg-primary transition-[width]", !running && "opacity-40")}
          style={{ width: `${Math.round((running ? fraction(status) : 1) * 100)}%` }}
        />
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {running && <Loader2Icon className="size-3 animate-spin" />}
        <span>
          {running
            ? `Table ${Math.min(status.tablesDone + 1, status.tablesTotal).toLocaleString("en-US")} of ${status.tablesTotal.toLocaleString("en-US")}${status.current ? ` · ${status.current}` : ""}`
            : cancelled
              ? `Stopped after ${status.tablesDone.toLocaleString("en-US")} of ${status.tablesTotal.toLocaleString("en-US")} tables`
              : "Done"}
        </span>
        <span className="ml-auto">
          {found === 0
            ? running
              ? "No hits yet"
              : "No hits"
            : `${found} ${found === 1 ? "table" : "tables"} with hits`}
        </span>
      </div>
    </div>
  );
}

function TablePicker({
  tables,
  picked,
  onChange,
}: {
  tables: string[];
  picked: string[];
  onChange: (tables: string[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="h-8 gap-1">
          {picked.length === 0 ? "All tables" : `${picked.length} of ${tables.length} tables`}
          <ChevronDownIcon className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-64 flex-col gap-2 p-2">
        <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
          <span>Search only in</span>
          <button
            type="button"
            className="hover:text-foreground disabled:opacity-40"
            disabled={picked.length === 0}
            onClick={() => onChange([])}
          >
            All tables
          </button>
        </div>
        <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
          {tables.map((name) => (
            <label
              key={name}
              className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted"
            >
              <input
                type="checkbox"
                checked={picked.includes(name)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...picked, name] : picked.filter((n) => n !== name))
                }
              />
              <span className="truncate">{name}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Highlighted({ text, form }: { text: string; form: SearchForm }): ReactNode {
  return pieces(text, form.value, form.mode, form.caseSensitive).map((p, i) =>
    p.hit ? (
      <mark key={i} className="rounded-sm bg-warning-solid/40 px-0.5 text-foreground">
        {p.text}
      </mark>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

function MatchCard({
  match,
  form,
  icon,
  onOpen,
}: {
  match: TableMatch;
  form: SearchForm;
  icon: ObjectKind;
  onOpen: (index: number | null) => void;
}) {
  const Icon = OBJECT_ICONS[icon];
  return (
    <section className="overflow-hidden rounded-lg border bg-card text-card-foreground">
      <header className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
        <Icon className="size-3.5 text-muted-foreground" />
        <button
          type="button"
          className="text-sm font-medium hover:underline"
          title="Open the table"
          onClick={() => onOpen(null)}
        >
          {match.table}
        </button>
        <span className="text-xs text-muted-foreground">{rowsText(match)}</span>
        <div className="ml-auto flex flex-wrap gap-1">
          {match.columns.map((c) => (
            <span
              key={c.column}
              className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-2xs text-muted-foreground"
            >
              {c.column} · {c.rows.toLocaleString("en-US")}
            </span>
          ))}
        </div>
      </header>
      <ul className="divide-y">
        {match.sample.map((row, i) => {
          const where = keyText(match, row);
          return (
            <li key={i}>
              <button
                type="button"
                data-hit={hitId(match, i)}
                className="flex w-full flex-wrap items-baseline gap-x-4 gap-y-0.5 px-3 py-1.5 text-left text-sm outline-none hover:bg-muted/50 focus-visible:bg-accent"
                title="Open this row with its details"
                onClick={() => onOpen(i)}
              >
                {where && <span className="font-mono text-xs text-muted-foreground">{where}</span>}
                {row.cells.map((cell) => (
                  <span key={cell.column} className="min-w-0 truncate font-mono text-xs">
                    <span className="text-muted-foreground">{cell.column}: </span>
                    <Highlighted text={cell.value} form={form} />
                  </span>
                ))}
                {row.about.map((field) => (
                  <span
                    key={field.column}
                    title={`${field.column}: ${field.value}`}
                    className="max-w-56 min-w-0 truncate text-xs text-muted-foreground"
                  >
                    {field.column}: <span className="text-foreground/80">{field.value}</span>
                  </span>
                ))}
              </button>
            </li>
          );
        })}
      </ul>
      {match.rows > match.sample.length && (
        <p className="border-t px-3 py-1 text-xs text-muted-foreground">
          Showing the first {match.sample.length} of {rowsText(match)}.
        </p>
      )}
    </section>
  );
}

function Problems({
  problems,
  retrying,
  onRetry,
}: {
  problems: ValueSearchStatus["problems"];
  retrying: string[];
  onRetry: (table: string) => void;
}) {
  return (
    <section className="pb-1.5">
      <h3 className="flex items-center gap-2 font-medium text-foreground">
        <TriangleAlertIcon className="size-3.5 text-warning" />
        {problems.length === 1
          ? "1 table was not searched"
          : `${problems.length} tables were not searched`}
      </h3>
      <ul>
        {problems.map((p) => (
          <li key={`${p.schema}.${p.table}`} className="flex min-h-7 items-center gap-3 pl-5.5">
            <span className="text-foreground">{p.table}</span>
            <span
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
              title={p.message}
            >
              {p.timedOut ? "It took too long." : p.message}
            </span>
            {p.timedOut && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={retrying.includes(p.table)}
                onClick={() => onRetry(p.table)}
              >
                {retrying.includes(p.table)
                  ? "Searching…"
                  : `Try again with ${RETRY_TIMEOUT_MS / 1000} s`}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
