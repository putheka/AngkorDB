import { useVirtualizer } from "@tanstack/react-virtual";
import {
  EllipsisIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
} from "react";

import type { ConnectionConfig, DbObject } from "@/bindings";
import { Button } from "@/components/ui/button";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  deleteBookmark,
  leaveBookmark,
  onBookmark,
  openBookmark,
  openBookmarkAsSql,
} from "@/features/bookmarks/actions";
import { isAbout, type Bookmark } from "@/features/bookmarks/bookmark";
import { BookmarkDialog } from "@/features/bookmarks/BookmarkDialog";
import { SAFE_MODE_INFO } from "@/features/connections/safeMode";
import { useConnecting } from "@/features/connections/useConnecting";
import { useConnections, useDuplicateConnection } from "@/features/connections/useConnections";
import { buildExplorer, connectionKey, schemaRowKey } from "@/features/explorer/explorerRows";
import { useExplorer } from "@/features/explorer/explorerStore";
import type { ExplorerRow } from "@/features/explorer/explorerRows";
import type { ExplorerDialog } from "@/features/explorer/ObjectDialogs";
import {
  BookmarkLine,
  ConnectionLine,
  DatabaseLine,
  EnvironmentRow,
  GroupLine,
  SchemaLine,
} from "@/features/explorer/rows";
import { lineStartingWith } from "@/features/focus/order";
import { useTableViews } from "@/features/grid/tableViews";
import type { ObjectActionId } from "@/features/objects/objectActions";
import { useObjectActions } from "@/features/objects/useObjectActions";
import { openSearch } from "@/features/search/searchTabs";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { useShortcutLabel } from "@/features/shortcuts/labels";
import { useShortcut } from "@/features/shortcuts/registry";
import { ObjectRow } from "@/features/sidebar/ObjectRow";
import { isOpenable } from "@/features/sidebar/treeRows";
import {
  refreshSchema,
  useCurrentSchema,
  useDatabases,
  useObjects,
} from "@/features/sidebar/useSchema";
import { blockingError, errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { placesIn, spokenConnection, spokenEnvironment, spokenObject } from "@/lib/spoken";
import { rowHeight } from "@/features/explorer/heights";
import { useAppearance } from "@/stores/appearance";
import { useBookmarks, useBookmarkStore } from "@/stores/bookmarks";
import { useBackupDialog } from "@/stores/backupDialog";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useLayoutStore } from "@/stores/layout";
import { useObjectDialog } from "@/stores/objectDialog";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { tableTabId, useTabsStore } from "@/stores/tabs";
import { useWelcome } from "@/stores/welcome";

const LEVELS: Record<ExplorerRow["type"], number> = {
  environment: 1,
  connection: 2,
  database: 3,
  schema: 3,
  group: 4,
  object: 5,
  bookmark: 6,
  note: 4,
};

/** Whether a line opens and closes, and which it is now. */
function openState(row: ExplorerRow): boolean | undefined {
  if (row.type === "environment" || row.type === "group") return !row.collapsed;
  if (row.type === "connection" || row.type === "schema") return row.expanded;
  return undefined;
}

/** The name a line starts with, for the letters typed to jump to it. */
function nameOf(row: ExplorerRow): string | null {
  if (row.type === "environment" || row.type === "group") return row.label;
  if (row.type === "connection") return row.connection.name;
  if (row.type === "object") return row.object.name;
  if (row.type === "bookmark") return row.bookmark.name;
  return row.type === "note" ? null : row.name;
}

/** Letters typed within this time make one word. */
const WORD_MS = 700;

/**
 * One tree for everything: every saved connection by environment and, under the one in front, its
 * database, schemas and objects. One virtualized list, so a schema of thousands stays quick.
 */
export function Explorer() {
  const { data: connections = [] } = useConnections();
  const connecting = useConnecting(connections);
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const openIds = useSessionStore((s) => s.openIds);
  const connectingId = useSessionStore((s) => s.connectingId);
  const failures = useSessionStore((s) => s.failures);
  const connectError = useSessionStore((s) => s.error);
  const connectionProblem = useWelcome((s) => s.problem);
  const duplicate = useDuplicateConnection();

  const databases = useDatabases(activeId);
  const { schema, schemas, setSchema, query: schemaQuery } = useCurrentSchema(activeId);
  const objects = useObjects(activeId, schema);
  const database = useCurrentDatabase((s) => (activeId ? s.byConnection[activeId] : undefined));

  const bookmarks = useBookmarks(activeId);
  const [renaming, setRenaming] = useState<Bookmark | null>(null);

  const closed = useExplorer((s) => s.closed);
  const { toggle, setOpen } = useExplorer.getState();
  const [query, setQuery] = useState("");
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const setDialog = (dialog: ExplorerDialog) => {
    if (activeId) useObjectDialog.getState().open(activeId, dialog);
  };
  const [problem, setProblem] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // ⌘F belongs to Find, which asks the sidebar first when the focus is there.
  const filterKey = useShortcutLabel("edit.find");
  useShortcut(
    "sidebar.filter",
    (e) => {
      // From the menu bar there is no key event: the focus is where the person was.
      const where = e?.target instanceof Node ? e.target : document.activeElement;
      if (!(where instanceof Node) || !rootRef.current?.contains(where)) return false;
      inputRef.current?.focus();
      inputRef.current?.select();
    },
    { priority: 10 },
  );

  const frontTab = useTabsStore((s) => s.activeId);
  const openTable = useTabsStore((s) => s.openTable);

  const loadError =
    blockingError(objects) ?? blockingError(schemaQuery) ?? blockingError(databases);
  const loading = schemaQuery.isPending || (schema !== null && objects.isPending);
  const currentDatabase = databases.data?.find((d) => d.isCurrent)?.name ?? database ?? null;
  const noteText = loadError ? errorMessage(loadError) : loading ? "Loading…" : null;
  const failed = loadError !== null;

  const rows = useMemo(
    () =>
      buildExplorer({
        connections,
        activeId,
        front:
          activeId === null
            ? null
            : {
                database: currentDatabase,
                databaseCount: databases.data?.length ?? 0,
                schemas: schemas.map((s) => s.name),
                schema,
                objects: objects.data ?? [],
                bookmarks,
                note: noteText === null ? null : { text: noteText, failed },
              },
        query,
        closed,
      }),
    [
      connections,
      activeId,
      currentDatabase,
      databases.data,
      schemas,
      schema,
      objects.data,
      bookmarks,
      noteText,
      failed,
      query,
      closed,
    ],
  );

  const filtering = query.trim() !== "";
  // While filtering, the best match is always selected so Enter opens it.
  const cursorIndex = (() => {
    const at = rows.findIndex((r) => r.key === cursorKey);
    if (at !== -1 && (!filtering || rows[at]?.type === "object" || rows[at]?.type === "bookmark"))
      return at;
    if (!filtering) return -1;
    // What was looked for before the connection it is in, which is listed above it.
    for (const type of ["object", "bookmark", "connection"] as const) {
      const first = rows.findIndex((r) => r.type === type);
      if (first !== -1) return first;
    }
    return -1;
  })();
  const frontBookmark = useTableViews((s) =>
    frontTab === null ? null : (s.views[frontTab]?.bookmarkId ?? null),
  );
  const bookmarkInFront = rows.some(
    (row) => row.type === "bookmark" && row.bookmark.id === frontBookmark,
  );
  /** The table in front, or the bookmark it is on when that has a line of its own. */
  const isFrontTab = (row: ExplorerRow) =>
    bookmarkInFront
      ? row.type === "bookmark" && row.bookmark.id === frontBookmark
      : row.type === "object" && frontTab === tableTabId(row.object.schema, row.object.name);
  const tableInFront = rows.some(isFrontTab);
  const places = useMemo(() => placesIn(rows.map((row) => LEVELS[row.type])), [rows]);
  const wordsOf = (row: ExplorerRow): string => {
    switch (row.type) {
      case "environment":
        return spokenEnvironment(row.label, row.count);
      case "connection": {
        const { id, name, safeMode } = row.connection;
        return spokenConnection(name, {
          open: openIds.includes(id),
          waiting: connecting?.id === id ? connecting.words : null,
          failed: failures[id] !== undefined,
          safeMode: safeMode === "off" ? null : SAFE_MODE_INFO[safeMode].label,
        });
      }
      case "database":
        return `${row.name}, database`;
      case "schema":
        return `${row.name}, schema`;
      case "group":
        return `${row.label}, ${row.count}`;
      case "object":
        return spokenObject(row.object.name, row.object.kind, row.object.rowEstimate);
      case "bookmark":
        return `${row.bookmark.name}, bookmark of ${row.bookmark.table}`;
      case "note":
        return row.text;
    }
  };

  const density = useAppearance((s) => s.density);
  // The compiler can't memoize this hook's functions; it just skips this component.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => rowHeight(rows[index]?.type ?? "object", density),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 12,
  });
  // It keeps the heights it has measured.
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, density]);

  const objectActions = useObjectActions(activeId ?? "", setProblem);
  const runAction = (id: ObjectActionId, object: DbObject) => {
    setProblem(null);
    objectActions.run(id, object);
  };

  const openObject = (object: DbObject, pin: boolean) => {
    if (isOpenable(object.kind)) {
      // Its line is the table itself; a bookmark has its own line under it.
      if (onBookmark(object)) leaveBookmark(object);
      openTable({ schema: object.schema, name: object.name, kind: object.kind }, pin);
      useLayoutStore.getState().closeDrawer();
    } else if (pin && (object.kind === "function" || object.kind === "procedure")) {
      runAction("definition", object);
    } else if (pin && (object.kind === "sequence" || object.kind === "enumType")) {
      runAction("details", object);
    }
  };

  const openConnection = (connection: ConnectionConfig) => {
    setOpen(connectionKey(connection.id), true);
    void useSessionStore.getState().connect(connection);
  };

  const browse = (name: string) => {
    if (name === schema) {
      toggle(schemaRowKey(name));
      return;
    }
    setOpen(schemaRowKey(name), true);
    setSchema(name);
  };

  const switchDatabase = () => usePaletteStore.getState().open("databases");

  /** What a click on the line does, for Enter. */
  const press = (row: ExplorerRow) => {
    if (row.type === "environment" || row.type === "group") toggle(row.key);
    else if (row.type === "object") openObject(row.object, true);
    else if (row.type === "bookmark" && activeId) openBookmark(activeId, row.bookmark);
    else if (row.type === "schema") browse(row.name);
    else if (row.type === "database") switchDatabase();
    else if (row.type === "connection") {
      if (row.connection.id === activeId) toggle(row.key);
      else openConnection(row.connection);
    }
  };

  const moveCursor = (delta: 1 | -1) => {
    const canStop = (row: ExplorerRow | undefined) =>
      row !== undefined &&
      row.type !== "note" &&
      (!filtering || ["object", "bookmark", "connection"].includes(row.type));
    let next = cursorIndex === -1 && delta < 0 ? rows.length : cursorIndex;
    do next += delta;
    while (next >= 0 && next < rows.length && !canStop(rows[next]));
    const row = rows[next];
    if (!row) return;
    setCursorKey(row.key);
    virtualizer.scrollToIndex(next);
  };

  /** → opens a line or steps into it; ← closes it or steps out to what it is in. */
  const stepSideways = (row: ExplorerRow, into: boolean) => {
    const isOpen = openState(row);
    if (into && isOpen === false) press(row);
    else if (into && isOpen) moveCursor(1);
    else if (!into && isOpen) toggle(row.key);
    else if (!into) {
      const parent = rows
        .slice(0, cursorIndex)
        .reverse()
        .find((above) => LEVELS[above.type] < LEVELS[row.type]);
      if (parent) setCursorKey(parent.key);
    }
  };

  // A new filter is a new list: start at its best match. Clearing it keeps the line picked in it.
  const changeQuery = (next: string) => {
    setQuery(next);
    if (next !== "") setCursorKey(null);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const goToLine = (index: number) => {
    const row = rows[index];
    if (!row) return;
    setCursorKey(row.key);
    virtualizer.scrollToIndex(index);
  };

  /** The menu of a line, for people without a right button to press. */
  const openMenu = () => {
    const line = document.getElementById(`explorer-${cursorIndex}`)?.firstElementChild;
    if (!line) return;
    const { left, bottom } = line.getBoundingClientRect();
    line.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: left + 24,
        clientY: bottom,
      }),
    );
  };

  const typed = useRef({ text: "", at: 0 });
  /** Keys that only the tree takes: in the filter they are text. */
  const onTreeKey = (e: KeyboardEvent): boolean => {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "Home") goToLine(0);
    else if (e.key === "End") goToLine(rows.length - 1);
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) openMenu();
    else if (e.key.length === 1 && e.key !== " ") {
      const late = e.timeStamp - typed.current.at > WORD_MS;
      typed.current = { text: (late ? "" : typed.current.text) + e.key, at: e.timeStamp };
      goToLine(lineStartingWith(rows.map(nameOf), cursorIndex, typed.current.text));
    } else return false;
    return true;
  };

  const onNavKey = (e: KeyboardEvent) => {
    const row = rows[cursorIndex];
    const inField = e.target === inputRef.current;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      moveCursor(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" && row) {
      press(row); // Enter is a decision: keep the tab
    } else if (e.key === "Escape" && connectingId !== null) {
      void useSessionStore.getState().cancelConnect();
    } else if (e.key === "Escape" && query) {
      changeQuery("");
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && row && !inField) {
      stepSideways(row, e.key === "ArrowRight");
    } else if (inField || !onTreeKey(e)) return;
    e.preventDefault();
  };

  // The explorer is about the connection in front; what it can't do is not offered.
  const writable = connections.find((c) => c.id === activeId)?.safeMode !== "read-only";
  const databaseMenu = (
    <>
      <ContextMenuItem onSelect={switchDatabase}>Switch database…</ContextMenuItem>
      <ContextMenuItem onSelect={() => useBackupDialog.getState().show("backup")}>
        Back up or restore…
      </ContextMenuItem>
      {writable && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => setDialog({ kind: "database", mode: "create" })}>
            New database…
          </ContextMenuItem>
          <ContextMenuItem
            variant="destructive"
            onSelect={() => setDialog({ kind: "database", mode: "drop" })}
          >
            Drop a database…
          </ContextMenuItem>
        </>
      )}
    </>
  );
  const schemaMenu = (name: string) => (
    <>
      {writable && (
        <ContextMenuItem onSelect={() => setDialog({ kind: "newTable", schema: name })}>
          New table…
        </ContextMenuItem>
      )}
      <ContextMenuItem onSelect={() => useTabsStore.getState().openDiagram(name)}>
        Show diagram
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => openSearch(name)}>Search everywhere…</ContextMenuItem>
      {writable && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => setDialog({ kind: "schema", mode: "rename", schema: name })}
          >
            Rename…
          </ContextMenuItem>
          <ContextMenuItem
            variant="destructive"
            onSelect={() => setDialog({ kind: "schema", mode: "drop", schema: name })}
          >
            Drop…
          </ContextMenuItem>
        </>
      )}
    </>
  );

  const line = (row: ExplorerRow, cursor: boolean): ReactNode => {
    // Clicking keeps the focus on the tree, so ⌘F and the arrow keys work after it.
    const select = () => {
      scrollRef.current?.focus();
      setCursorKey(row.key);
    };
    switch (row.type) {
      case "environment":
        return (
          <EnvironmentRow
            label={row.label}
            color={row.color}
            count={row.count}
            collapsed={row.collapsed}
            cursor={cursor}
            onToggle={() => toggle(row.key)}
          />
        );
      case "connection": {
        const { connection } = row;
        const active = connection.id === activeId;
        return (
          <ConnectionLine
            connection={connection}
            active={active}
            front={active && !tableInFront}
            open={openIds.includes(connection.id)}
            expanded={row.expanded}
            waiting={connecting?.id === connection.id ? connecting.words : null}
            failure={failures[connection.id]}
            cursor={cursor}
            onSelect={select}
            onToggle={() => toggle(row.key)}
            actions={{
              onOpen: () => openConnection(connection),
              onCancel: () => void useSessionStore.getState().cancelConnect(),
              onDisconnect: () => void useSessionStore.getState().closeConnection(connection.id),
              onNewWindow: () => void commands.openWindow(connection.id, false),
              onEdit: () => useWelcome.getState().edit(connection),
              onDuplicate: () =>
                duplicate.mutate(connection.id, {
                  onError: (e) => useWelcome.getState().setProblem(errorMessage(e)),
                }),
              onDelete: () => useWelcome.getState().askDelete(connection),
            }}
          />
        );
      }
      case "database":
        return (
          <DatabaseLine
            name={row.name}
            count={row.count}
            cursor={cursor}
            onSwitch={switchDatabase}
            menu={databaseMenu}
          />
        );
      case "schema":
        return (
          <SchemaLine
            name={row.name}
            expanded={row.expanded}
            current={row.current}
            cursor={cursor}
            onOpen={() => {
              select();
              browse(row.name);
            }}
            menu={schemaMenu(row.name)}
          />
        );
      case "group":
        return (
          <GroupLine
            label={row.label}
            count={row.count}
            collapsed={row.collapsed}
            cursor={cursor}
            onToggle={() => toggle(row.key)}
          />
        );
      case "note":
        return (
          <p
            role={row.failed ? "alert" : undefined}
            title={row.text}
            className={
              row.failed
                ? "flex h-full items-center gap-2 truncate pl-12 text-xs text-danger"
                : "flex h-full items-center truncate pl-12 text-xs text-muted-foreground"
            }
          >
            <span className="truncate">{row.text}</span>
            {row.failed && (
              <button
                type="button"
                className="shrink-0 font-medium underline underline-offset-2"
                onClick={() => activeId && void refreshSchema(activeId)}
              >
                Try again
              </button>
            )}
          </p>
        );
      case "bookmark": {
        const { bookmark } = row;
        const on = activeId ?? "";
        return (
          <BookmarkLine
            bookmark={bookmark}
            indices={row.indices}
            apart={row.apart}
            front={isFrontTab(row)}
            cursor={cursor}
            onOpen={() => {
              select();
              openBookmark(on, bookmark);
            }}
            onOpenAsSql={() => openBookmarkAsSql(on, bookmark)}
            onRename={() => setRenaming(bookmark)}
            onDelete={() => deleteBookmark(on, bookmark)}
          />
        );
      }
      case "object": {
        const { object } = row;
        return (
          <ObjectRow
            row={row}
            isActive={isFrontTab(row)}
            isCursor={cursor}
            onPin={() => {
              setCursorKey(row.key);
              openObject(object, true);
            }}
            onOpen={() => {
              select();
              openObject(object, false);
            }}
            actions={objectActions.actionsOf(object)}
            onAction={(id) => {
              setCursorKey(row.key);
              runAction(id, object);
            }}
          />
        );
      }
    }
  };

  const message = problem ?? connectionProblem ?? (activeId ? connectError : null);
  const dismiss = () => {
    setProblem(null);
    useWelcome.getState().setProblem(null);
    useSessionStore.getState().clearError();
  };

  return (
    <div ref={rootRef} className="group/explorer flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-0.5 pr-2 pl-3.5">
        <h2 className="text-sm font-semibold">Explorer</h2>
        <span className="ml-2 rounded-full border bg-muted/50 px-1.5 text-2xs leading-4 text-muted-foreground tabular-nums">
          {connections.length}
        </span>
        <span className="flex-1" />
        {activeId && (
          <HeaderButton
            icon={RefreshCwIcon}
            label="Refresh"
            shortcut="app.reload"
            spinning={objects.isFetching}
            onClick={() => void refreshSchema(activeId)}
          />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More">
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuItem disabled={!activeId} onSelect={switchDatabase}>
              Switch database…
              <DropdownMenuShortcut>
                <Shortcut id="app.databases" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!schema}
              onSelect={() => schema && useTabsStore.getState().openDiagram(schema)}
            >
              Show diagram
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!schema} onSelect={() => schema && openSearch(schema)}>
              Search everywhere…
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!activeId}
              onSelect={() => useBackupDialog.getState().show("backup")}
            >
              Back up or restore…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void useSessionStore.getState().showConnections()}>
              Manage connections…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="New">
              <PlusIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onSelect={() => useWelcome.getState().requestNewConnection()}>
              New connection…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!activeId}
              onSelect={() => useTabsStore.getState().newQuery()}
            >
              New query
              <DropdownMenuShortcut>
                <Shortcut id="tabs.new" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!schema || !writable}
              onSelect={() => schema && setDialog({ kind: "newTable", schema })}
            >
              New table…
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!activeId || !writable}
              onSelect={() => setDialog({ kind: "schema", mode: "create", schema })}
            >
              New schema…
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!activeId || !writable}
              onSelect={() => setDialog({ kind: "database", mode: "create" })}
            >
              New database…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="px-2 pb-2">
        <InputGroup className="h-8">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            ref={inputRef}
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={onNavKey}
            placeholder={filterKey ? `Filter (${filterKey})` : "Filter"}
            aria-label="Filter connections and objects"
            spellCheck={false}
            autoComplete="off"
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear filter"
                onClick={() => {
                  changeQuery("");
                  inputRef.current?.focus();
                }}
              >
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        {message && (
          <div
            role="alert"
            className="mt-2 flex items-start gap-2 rounded-md bg-danger-solid/10 px-2 py-1.5 text-xs text-danger"
          >
            <p className="min-w-0 flex-1 break-words select-text">{message}</p>
            <button type="button" aria-label="Dismiss" onClick={dismiss}>
              <XIcon className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {rows.length === 0 && (
        <p className="px-3.5 py-2 text-sm text-muted-foreground">
          {filtering ? `Nothing matches “${query.trim()}”.` : "No connections yet."}
        </p>
      )}
      <div
        ref={scrollRef}
        role="tree"
        aria-label="Connections and database objects"
        aria-activedescendant={cursorIndex === -1 ? undefined : `explorer-${cursorIndex}`}
        data-area-start
        tabIndex={0}
        onKeyDown={onNavKey}
        // There is always a line to see: the table in front, or the first one.
        onFocus={(e) => {
          if (cursorIndex !== -1 || e.target !== e.currentTarget) return;
          const front = rows.findIndex(isFrontTab);
          goToLine(front === -1 ? 0 : front);
        }}
        className="scroll-edge min-h-0 flex-1 overflow-y-auto pb-2 outline-none"
      >
        <div style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            const cursor = item.index === cursorIndex;
            return (
              <div
                key={row.key}
                id={`explorer-${item.index}`}
                role="treeitem"
                aria-level={LEVELS[row.type]}
                aria-posinset={places[item.index]?.at}
                aria-setsize={places[item.index]?.of}
                aria-label={wordsOf(row)}
                aria-expanded={openState(row)}
                aria-selected={
                  isFrontTab(row) ||
                  (row.type === "connection" && row.connection.id === activeId && !tableInFront)
                }
                style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                className="absolute inset-x-1.5 top-0 py-px"
              >
                {line(row, cursor)}
              </div>
            );
          })}
        </div>
      </div>

      {renaming && activeId && (
        <BookmarkDialog
          title="Rename bookmark"
          verb="Rename"
          start={renaming.name}
          taken={bookmarks
            .filter(
              (b) =>
                b.id !== renaming.id &&
                isAbout(b, { schema: renaming.schema, name: renaming.table }),
            )
            .map((b) => b.name)}
          onSave={(name) => useBookmarkStore.getState().save(activeId, { ...renaming, name })}
          onClose={() => setRenaming(null)}
        />
      )}
    </div>
  );
}

function HeaderButton({
  icon: Icon,
  label,
  shortcut,
  spinning,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  shortcut: string;
  spinning: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          data-shortcut={shortcut}
          onClick={onClick}
        >
          <Icon className={spinning ? "animate-spin" : undefined} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} (<Shortcut id={shortcut} />)
      </TooltipContent>
    </Tooltip>
  );
}
