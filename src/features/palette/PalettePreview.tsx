import { useQuery } from "@tanstack/react-query";
import { KeyRoundIcon, LinkIcon } from "lucide-react";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import type { ColumnInfo, ConnectionConfig, DbObject } from "@/bindings";
import { Command } from "@/components/ui/command";
import { EnvTag } from "@/features/connections/EnvTag";
import { ENVIRONMENTS } from "@/features/connections/environment";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { useConnections } from "@/features/connections/useConnections";
import { typeKind } from "@/features/grid/columnHeader";
import { TYPE_PATHS } from "@/features/grid/headerDraw";
import { ChooseRow, ChosenObject } from "@/features/palette/chosenObject";
import { PREVIEW_FROM, PREVIEW_WIDTH } from "@/features/palette/place";
import { objectOf, previewSql, subjectOf, type Subject } from "@/features/palette/preview";
import { useAllObjects } from "@/features/palette/useAllObjects";
import { useSavedQueries } from "@/features/query/history/useHistory";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { errorMessage } from "@/lib/errors";
import { formatBytes, formatRowCount } from "@/lib/format";
import { commands } from "@/lib/ipc";
import { lazyNamed } from "@/lib/lazyNamed";
import { cn } from "@/lib/utils";

// Large, and only for saved queries: opening the search doesn't wait for it.
const SqlText = lazyNamed(() => import("@/features/query/SqlText"), "SqlText");

/** Rows passed on the way to another one are not looked up. */
const REST_MS = 100;
/** How long a copied name says so. */
const COPIED_MS = 1200;

/**
 * The search's list with, beside it, what the chosen row is about. The row is kept here, so
 * moving through the list draws nothing else again.
 */
export function PreviewedCommand({
  connectionId,
  children,
  instead,
  onChosenKey,
  ...props
}: {
  connectionId: string;
  /** Shown in place of the list, which keeps its text and its chosen row until it is back. */
  instead: ReactNode;
  /** A key pressed while an object is chosen. `true`: it did something. */
  onChosenKey: (event: KeyboardEvent, object: DbObject) => boolean;
} & ComponentProps<typeof Command>) {
  const [value, setValue] = useState("");
  const { objects } = useAllObjects(connectionId);
  const object = useMemo(() => objectOf(value, objects), [value, objects]);
  const list = useRef<HTMLDivElement>(null);
  const hidden = Boolean(instead);
  const wasHidden = useRef(false);
  useEffect(() => {
    if (wasHidden.current && !hidden) {
      list.current?.querySelector("input")?.focus();
      list.current?.querySelector("[data-selected=true]")?.scrollIntoView({ block: "nearest" });
    }
    wasHidden.current = hidden;
  }, [hidden]);
  const wide = useWide();
  return (
    <>
      <Command
        {...props}
        ref={list}
        value={value}
        onValueChange={setValue}
        className={cn(hidden && "hidden")}
        onKeyDown={(e) => {
          if (object && onChosenKey(e, object)) e.preventDefault();
        }}
      >
        <ChooseRow value={setValue}>
          <ChosenObject value={object}>{children}</ChosenObject>
        </ChooseRow>
      </Command>
      {instead}
      {wide && <PalettePreview connectionId={connectionId} value={value} onKeep={setValue} />}
    </>
  );
}

function useWide(): boolean {
  const list = useMemo(() => window.matchMedia(`(min-width: ${PREVIEW_FROM}px)`), []);
  const subscribe = useCallback(
    (changed: () => void) => {
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [list],
  );
  return useSyncExternalStore(subscribe, () => list.matches);
}

function PalettePreview({
  connectionId,
  value,
  onKeep,
}: {
  connectionId: string;
  value: string;
  /** Choose this row again: on its way here the mouse may have crossed others. */
  onKeep: (value: string) => void;
}) {
  const { objects } = useAllObjects(connectionId);
  const { data: queries } = useSavedQueries(connectionId);
  const { data: connections } = useConnections();
  const [rested, setRested] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setRested(value), REST_MS);
    return () => clearTimeout(timer);
  }, [value]);

  const subject = useMemo(
    () => subjectOf(rested, { objects, queries: queries ?? [], connections: connections ?? [] }),
    [rested, objects, queries, connections],
  );
  if (!subject) return null;
  return (
    // One size for everything, so that nothing jumps while going through the list.
    <aside
      aria-label="Preview"
      onPointerEnter={() => onKeep(rested)}
      style={{ width: PREVIEW_WIDTH }}
      className="absolute top-0 left-full ml-2 flex h-[min(28.66rem,calc(100vh-2rem))] flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-2xl ring-1 ring-foreground/15"
    >
      <Content key={rested} connectionId={connectionId} subject={subject} />
    </aside>
  );
}

function Content({ connectionId, subject }: { connectionId: string; subject: Subject }) {
  switch (subject.kind) {
    case "table":
      return <TablePreview connectionId={connectionId} subject={subject} />;
    case "query":
      return (
        <>
          <Header title={subject.query.name}>
            {subject.query.folder ||
              (subject.query.connectionId === null ? "On every connection" : "")}
          </Header>
          <pre className="min-h-0 flex-1 overflow-auto p-3 text-xs leading-relaxed whitespace-pre-wrap">
            <Suspense fallback={<code className="font-mono">{previewSql(subject.query.sql)}</code>}>
              <SqlText code={previewSql(subject.query.sql)} />
            </Suspense>
          </pre>
        </>
      );
    case "connection":
      return <ConnectionPreview connection={subject.connection} />;
  }
}

function Header({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  /** What else there is to say about it, in small letters. */
  children?: ReactNode;
}) {
  return (
    <header className="border-b px-3 py-2.5">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        {icon}
        <span className="truncate" title={title}>
          {title}
        </span>
      </h2>
      {children && (
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
          {children}
        </div>
      )}
    </header>
  );
}

function TablePreview({
  connectionId,
  subject: { object, column },
}: {
  connectionId: string;
  subject: Extract<Subject, { kind: "table" }>;
}) {
  const { schema, name, kind, rowEstimate } = object;
  // The same question as opening the table asks: it opens faster after this.
  const described = useQuery({
    queryKey: ["schema", connectionId, "describe", schema, name],
    queryFn: () => commands.describeTable(connectionId, schema, name),
  });
  const table = described.data;
  const Icon = OBJECT_ICONS[kind];
  return (
    <>
      <Header icon={<Icon className={cn("size-4 shrink-0", OBJECT_COLORS[kind])} />} title={name}>
        <span>{schema}</span>
        {rowEstimate !== null && <span>{formatRowCount(rowEstimate, false)}</span>}
        {table && table.sizeBytes !== null && (
          <span title="With its indexes, when PostgreSQL last looked">
            {formatBytes(table.sizeBytes)}
          </span>
        )}
        {table && (
          <span>{table.columns.length === 1 ? "1 column" : `${table.columns.length} columns`}</span>
        )}
      </Header>
      {table?.comment && (
        <p className="line-clamp-3 border-b px-3 py-2 text-xs" title={table.comment}>
          {table.comment}
        </p>
      )}
      {table ? (
        <Columns columns={table.columns} chosen={column} />
      ) : described.error ? (
        <p role="alert" className="p-3 text-xs text-destructive">
          {errorMessage(described.error)}
        </p>
      ) : (
        <p className="appear-late p-3 text-xs text-muted-foreground">Loading…</p>
      )}
    </>
  );
}

function Columns({
  columns,
  chosen,
}: {
  columns: readonly ColumnInfo[];
  /** Marked, and scrolled to. */
  chosen: string | null;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const marked = useRef<HTMLLIElement>(null);
  useEffect(() => {
    marked.current?.scrollIntoView({ block: "center" });
  }, []);

  const copy = (name: string) =>
    void navigator.clipboard.writeText(name).then(
      () => setCopied(name),
      () => undefined,
    );
  return (
    <>
      <ul className="min-h-0 flex-1 overflow-y-auto p-1">
        {columns.map((column) => {
          const [reference] = column.foreignKeys;
          return (
            <li key={column.name} ref={column.name === chosen ? marked : undefined}>
              <button
                type="button"
                title={column.comment ?? "Copy the name"}
                aria-label={`Copy ${column.name}`}
                // The letters typed next still belong to the search.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => copy(column.name)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  column.name === chosen && "bg-primary/15",
                )}
              >
                <TypeIcon column={column} />
                <span className="max-w-[65%] shrink-0 truncate font-medium">{column.name}</span>
                {column.isPrimaryKey && (
                  <KeyRoundIcon
                    aria-label="Primary key"
                    className="size-3 shrink-0 text-warning-solid"
                  />
                )}
                {reference && (
                  <LinkIcon
                    aria-label={`References ${reference.table}.${reference.column}`}
                    className="size-3 shrink-0 text-info-solid"
                  />
                )}
                <span className="ml-auto min-w-0 truncate pl-2 text-muted-foreground">
                  {copied === column.name ? (
                    <span className="text-success">Copied</span>
                  ) : (
                    column.typeName
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
        Click a column to copy its name
      </p>
      <span role="status" className="sr-only">
        {copied === null ? "" : `Copied ${copied}`}
      </span>
    </>
  );
}

/** The sign that its header in the grid has. */
function TypeIcon({ column }: { column: ColumnInfo }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3.5 shrink-0 text-muted-foreground"
    >
      <path d={TYPE_PATHS[typeKind(column.typeName, column.typeOid)]} />
    </svg>
  );
}

function ConnectionPreview({ connection }: { connection: ConnectionConfig }) {
  const environment = ENVIRONMENTS.find((e) => e.value === connection.color);
  const facts: [string, string][] = [
    ["Host", `${connection.host}:${connection.port}`],
    ["Database", connection.database],
    ["User", connection.user],
    ...(environment && environment.value !== "none"
      ? [["Environment", environment.label] satisfies [string, string]]
      : []),
    ["Changes", SAFE_MODE_INFO[connection.safeMode].label],
    ...(connection.ssh ? [["Through SSH", connection.ssh.host] satisfies [string, string]] : []),
  ];
  return (
    <>
      <Header title={connection.name}>
        <EnvTag connection={connection} />
      </Header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 overflow-y-auto p-3 text-xs">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words select-text">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
