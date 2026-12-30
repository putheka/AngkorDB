import { useQuery } from "@tanstack/react-query";
import { BookmarkIcon, NotebookTextIcon, PlusIcon, TerminalIcon, UploadIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { ObjectKind } from "@/bindings";
import { Button } from "@/components/ui/button";
import { nextPlace } from "@/features/home/move";
import { recentSql } from "@/features/home/recentSql";
import { useRecentNotebooks } from "@/features/notebook/notebookRecentsStore";
import { useRecents } from "@/features/palette/recents";
import { useSchemaObjects } from "@/features/palette/useAllObjects";
import { formatAgo, oneLine } from "@/features/query/history/historyText";
import { openSavedQuery } from "@/features/query/history/openSavedQuery";
import { historyKey, useSavedQueries } from "@/features/query/history/useHistory";
import { useWriteApproval } from "@/features/safety/approval";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { schemaKey, useCurrentSchema } from "@/features/sidebar/useSchema";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { formatBytes, formatCompact } from "@/lib/format";
import { commands } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useImportDialog } from "@/stores/importDialog";
import { useObjectDialog } from "@/stores/objectDialog";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

/** Lines per list. */
const SHOWN = 5;
const NO_RECENTS: never[] = [];

/** One line of a list, open with a click or Return. */
interface Item {
  key: string;
  icon: ReactNode;
  label: string;
  /** SQL reads better in the font of the editor. */
  code?: boolean;
  title: string;
  meta: string;
  open: () => void;
}

const objectIcon = (kind: ObjectKind) => {
  const Icon = OBJECT_ICONS[kind];
  return <Icon className={cn("size-4 shrink-0", OBJECT_COLORS[kind])} />;
};

/** What the main pane shows while no tab is open: the ways back to work (ANG-153). */
export function HomeView({ connectionId }: { connectionId: string }) {
  const database = useCurrentDatabase((s) => s.byConnection[connectionId]);
  const version = useSessionStore((s) => s.versions[connectionId]);
  const { mode } = useWriteApproval(connectionId);
  const { schema } = useCurrentSchema(connectionId);
  // Read once when it appears: "5 min ago" doesn't need a clock.
  const [now] = useState(() => Date.now());

  const tables = useQuery({
    queryKey: [...schemaKey(connectionId), "home", "tables"],
    queryFn: () => commands.databaseTables(connectionId, SHOWN),
    staleTime: 30_000,
  });
  const health = useQuery({
    queryKey: [...schemaKey(connectionId), "home", "health"],
    queryFn: () => commands.databaseHealth(connectionId),
    staleTime: 30_000,
    retry: false,
  });

  const facts = [
    version && `PostgreSQL ${version}`,
    health.data?.sizeBytes != null && formatBytes(health.data.sizeBytes),
    health.data &&
      `${health.data.connections} open ${health.data.connections === 1 ? "connection" : "connections"}`,
  ].filter((fact) => typeof fact === "string");

  const newQuery = () => useTabsStore.getState().newQuery();
  const empty = tables.data?.count === 0;

  return (
    <div className="@container h-full overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-8 py-8">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold">{database ?? "Home"}</h1>
            <p className="h-5 truncate text-sm text-muted-foreground">{facts.join(", ")}</p>
          </div>
          <Button variant="secondary" onClick={newQuery}>
            <PlusIcon /> New query
            <kbd className="font-sans text-xs text-muted-foreground">
              <Shortcut id="tabs.new" />
            </kbd>
          </Button>
        </header>
        {empty ? (
          <EmptyDatabase
            onCreate={
              mode === "read-only"
                ? null
                : () =>
                    useObjectDialog
                      .getState()
                      .open(connectionId, { kind: "newTable", schema: schema ?? "public" })
            }
            onImport={() =>
              useImportDialog.getState().open({ schema: schema ?? "public", table: null })
            }
          />
        ) : (
          <Lists
            connectionId={connectionId}
            now={now}
            settled={!tables.isPending}
            largest={(tables.data?.largest ?? []).map((t) => ({
              key: `largest:${t.schema}.${t.name}`,
              icon: objectIcon(t.kind),
              label: t.schema === "public" ? t.name : `${t.schema}.${t.name}`,
              title:
                t.rowEstimate === null
                  ? `${t.schema}.${t.name}`
                  : `${t.schema}.${t.name}, about ${formatCompact(t.rowEstimate)} rows`,
              meta: formatBytes(t.bytes),
              open: () =>
                useTabsStore
                  .getState()
                  .openTable({ schema: t.schema, name: t.name, kind: t.kind }, true),
            }))}
            largestNote={
              tables.isError
                ? "The sizes can't be read."
                : tables.data?.largest.length === 0
                  ? "Sizes show once PostgreSQL has analyzed the tables."
                  : null
            }
          />
        )}
      </div>
    </div>
  );
}

function EmptyDatabase({
  onCreate,
  onImport,
}: {
  /** `null`: nothing can be created on this connection. */
  onCreate: (() => void) | null;
  onImport: () => void;
}) {
  return (
    <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-6">
      <div>
        <h2 className="font-semibold">There are no tables in this database yet</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {onCreate
            ? "Start with a table of your own, or turn a CSV or JSON file into one."
            : "This connection is read only, so none can be made from here."}
        </p>
      </div>
      {onCreate && (
        <div className="flex flex-wrap gap-2">
          <Button data-area-start onClick={onCreate}>
            <PlusIcon /> Create table…
          </Button>
          <Button variant="outline" onClick={onImport}>
            <UploadIcon /> Import file…
          </Button>
        </div>
      )}
    </section>
  );
}

function Lists({
  connectionId,
  now,
  settled,
  largest,
  largestNote,
}: {
  connectionId: string;
  now: number;
  /** It is known that the database is not an empty one, which has its own message. */
  settled: boolean;
  largest: Item[];
  largestNote: string | null;
}) {
  const recents = useRecents((s) => s.byConnection[connectionId]) ?? NO_RECENTS;
  const { objects, pending } = useSchemaObjects(
    connectionId,
    new Set(recents.map((r) => r.schema)),
  );
  const notebooks = useRecentNotebooks((s) => s.list);
  const saved = useSavedQueries(connectionId);
  const history = useQuery({
    queryKey: [...historyKey, connectionId, "home"],
    queryFn: () => commands.listHistory("", connectionId, "everything", 50, 0),
  });

  const tables = recents
    // Gone since, or of another database of this connection.
    .filter((r) => pending || objects.some((o) => o.schema === r.schema && o.name === r.name))
    .slice(0, SHOWN)
    .map((r): Item => {
      const rows = objects.find((o) => o.schema === r.schema && o.name === r.name)?.rowEstimate;
      return {
        key: `table:${r.schema}.${r.name}`,
        icon: objectIcon(r.kind),
        label: r.schema === "public" ? r.name : `${r.schema}.${r.name}`,
        title: `${r.schema}.${r.name}`,
        meta: rows == null ? "" : `${formatCompact(rows)} rows`,
        open: () => useTabsStore.getState().openTable(r, true),
      };
    });
  const queries = recentSql(history.data ?? [], SHOWN).map((entry): Item => ({
    key: `query:${entry.id}`,
    icon: <TerminalIcon className="size-4 shrink-0 text-muted-foreground" />,
    label: oneLine(entry.sql),
    code: true,
    title: entry.sql,
    meta: formatAgo(entry.ranAt, now),
    open: () => openSavedQuery(entry.sql),
  }));
  const savedItems = (saved.data ?? []).slice(0, SHOWN).map((q): Item => ({
    key: `saved:${q.id}`,
    icon: <BookmarkIcon className="size-4 shrink-0 text-muted-foreground" />,
    label: q.name,
    title: q.sql,
    meta: q.folder,
    open: () => openSavedQuery(q.sql),
  }));
  const notebookItems = notebooks.slice(0, SHOWN).map((n): Item => ({
    key: `notebook:${n.path}`,
    icon: <NotebookTextIcon className="size-4 shrink-0 text-muted-foreground" />,
    label: n.title,
    title: n.path,
    meta: formatAgo(Date.parse(n.at), now),
    open: () => void useTabsStore.getState().openNotebook(n.path),
  }));

  const root = useRef<HTMLDivElement>(null);
  // The lists are one stop for Tab; the arrows go on from the item that had the focus last.
  const [current, setCurrent] = useState<string | null>(null);
  const all = [...tables, ...queries, ...largest, ...savedItems, ...notebookItems];
  const stop = all.some((item) => item.key === current) ? current : all[0]?.key;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>("[data-home-item]") ?? [])];
    const from = items.findIndex((item) => item === e.target);
    if (from === -1) return;
    const places = items.map((item) => {
      const { x, y } = item.getBoundingClientRect();
      return { x, y };
    });
    const next = nextPlace(places, from, e.key);
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  };

  const list = (title: string, items: Item[], extra?: { note: string | null }) =>
    (items.length > 0 || extra) && (
      <section aria-label={title}>
        <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{title}</h2>
        {/* What comes from the server has its room from the start, so nothing moves. */}
        <ul className={cn(extra && "min-h-40")}>
          {items.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                data-home-item
                data-area-start={item.key === stop ? true : undefined}
                tabIndex={item.key === stop ? 0 : -1}
                title={item.title}
                onFocus={() => setCurrent(item.key)}
                onClick={item.open}
                className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                {item.icon}
                <span className={cn("min-w-0 flex-1 truncate", item.code && "font-mono text-xs")}>
                  {item.label}
                </span>
                <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground tabular-nums">
                  {item.meta}
                </span>
              </button>
            </li>
          ))}
          {items.length === 0 && extra?.note && (
            <li className="px-2 py-1.5 text-sm text-muted-foreground">{extra.note}</li>
          )}
        </ul>
      </section>
    );

  return (
    <div
      ref={root}
      onKeyDown={onKeyDown}
      className="-mx-2 grid grid-cols-1 items-start gap-x-8 gap-y-6 @2xl:grid-cols-2"
    >
      <div className="flex min-w-0 flex-col gap-6">
        {list("Recent tables", tables)}
        {list("Recent queries", queries)}
        {tables.length === 0 && queries.length === 0 && settled && !history.isPending && (
          <p className="px-2 text-sm text-muted-foreground">
            The tables and queries you use will be here the next time.
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        {list("Largest tables", largest, { note: largestNote })}
        {!saved.isPending && list("Saved queries", savedItems)}
        {!saved.isPending && list("Notebooks", notebookItems)}
      </div>
    </div>
  );
}
