import { ChevronDownIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { use, useMemo, useState } from "react";

import type { DbObject } from "@/bindings";
import {
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import type { ObjectActionId } from "@/features/objects/objectActions";
import { useObjectActions } from "@/features/objects/useObjectActions";
import { ActionList } from "@/features/palette/ActionList";
import { ChooseRow, ChosenObject } from "@/features/palette/chosenObject";
import { ColumnResults } from "@/features/palette/ColumnResults";
import { DatabaseResults } from "@/features/palette/DatabaseResults";
import {
  defaultObjects,
  matchObjects,
  MAX_ROWS,
  objectUseId,
  resolveRecents,
  type Match,
} from "@/features/palette/items";
import { PaletteFrame } from "@/features/palette/PaletteFrame";
import { PreviewedCommand } from "@/features/palette/PalettePreview";
import { openObject } from "@/features/palette/openObject";
import {
  mergeHits,
  rank,
  readScope,
  type Hit,
  type Kind,
  type Scope,
} from "@/features/palette/ranking";
import { useRecents } from "@/features/palette/recents";
import { RowJumpResults } from "@/features/palette/RowJumpResults";
import { useAllObjects } from "@/features/palette/useAllObjects";
import { boosts, startOrder, type Use } from "@/features/palette/usage";
import { useUsage } from "@/features/palette/usageStore";
import { entriesAbout, LIKELY, useEntries, type Entry } from "@/features/palette/useEntries";
import { keyText } from "@/features/shortcuts/keys";
import { Highlighted } from "@/features/sidebar/Highlighted";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { isOpenable } from "@/features/sidebar/treeRows";
import { useSwitchDatabase } from "@/features/sidebar/useSchema";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { withMainKey } from "@/lib/platform";
import { useBrowserStore } from "@/stores/browser";
import { usePaletteStore } from "@/stores/palette";
import { tableTabId, useTabsStore } from "@/stores/tabs";

const NO_RECENTS: never[] = [];
const NO_USES: Use[] = [];

/** What the use of things adds to their score, as of when the search was opened. */
function useBoosts(connectionId: string) {
  const uses = useUsage((s) => s.byConnection[connectionId]) ?? NO_USES;
  const [now] = useState(() => Date.now());
  return useMemo(() => boosts(uses, now), [uses, now]);
}

const OBJECT_KIND: Partial<Record<DbObject["kind"], string>> = {
  view: "view",
  materializedView: "materialized view",
  foreignTable: "foreign table",
  partitionedTable: "partitioned table",
  function: "function",
  procedure: "procedure",
  sequence: "sequence",
  enumType: "type",
};

const SCOPES: Record<Scope, { chip: string; placeholder: string }> = {
  all: { chip: "", placeholder: "Search tables, tabs, queries, commands…" },
  tables: { chip: "Tables", placeholder: "Find a table, view, function…" },
  commands: { chip: "Commands", placeholder: "Run a command…" },
  databases: { chip: "Databases", placeholder: "Find a database…" },
  columns: { chip: "Columns", placeholder: "Find a column, or table.column…" },
};

/** The signs that narrow the search, shown under it. */
const SIGNS: { sign: string; scope: Scope; label: string }[] = [
  { sign: ">", scope: "commands", label: "commands" },
  { sign: "@", scope: "databases", label: "databases" },
  { sign: "#", scope: "columns", label: "columns" },
];

/**
 * The one search of the app. ⌘K looks through everything; a scope narrows it: `>` commands, `@`
 * databases, `#` columns. ⌘P starts with tables, ⌘O with databases. Backspace in the empty box
 * takes the scope away.
 */
export function CommandPalette({ connectionId }: { connectionId: string }) {
  const scope = usePaletteStore((s) => s.scope);
  // Mounted only while open: each opening starts with an empty search, and closing is at once.
  return scope && <PaletteBody scope={scope} connectionId={connectionId} />;
}

function PaletteBody({ scope, connectionId }: { scope: Scope; connectionId: string }) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const setScope = usePaletteStore((s) => s.open);
  const close = usePaletteStore((s) => s.close);

  // Tab on an object: what can be done with it, in place of the results.
  const [acting, setActing] = useState<DbObject | null>(null);
  const actions = useObjectActions(connectionId, (message) =>
    // The search is closed by then.
    notify("The source could not be opened", { description: message, failed: true }),
  );
  const run = (id: ObjectActionId, object: DbObject) => {
    close();
    // The sidebar follows, as it does when an object is opened from here.
    if (id === "open" || id === "structure") useBrowserStore.getState().setSchema(object.schema);
    actions.run(id, object);
  };

  const type = (text: string) => {
    const next = readScope(scope, text);
    setQuery(next.query);
    setError(null);
    if (next.scope !== scope) setScope(next.scope);
  };
  const { chip, placeholder } = SCOPES[scope];
  const results = { connectionId, query, onError: setError };

  return (
    <PaletteFrame
      onClose={close}
      // The first Escape empties the box, the next one closes.
      onEscape={() => {
        if (acting) setActing(null);
        else if (query === "") return false;
        else type("");
        return true;
      }}
    >
      {/* Made anew for another scope: the first result is the chosen one again. */}
      <PreviewedCommand
        key={scope}
        connectionId={connectionId}
        shouldFilter={false}
        loop
        instead={
          acting && (
            <ActionList
              object={acting}
              actions={actions.actionsOf(acting)}
              onRun={(id) => run(id, acting)}
              onBack={() => setActing(null)}
            />
          )
        }
        onChosenKey={(e, object) => {
          const has = (id: ObjectActionId) => actions.actionsOf(object).some((a) => a.id === id);
          // Tab from the text; on a button it goes to the next one, as everywhere.
          if (e.key === "Tab" && !e.shiftKey && e.target instanceof HTMLInputElement) {
            setActing(object);
          } else if (e.key === "Enter" && withMainKey(e)) run("query", object);
          else if (e.key === "Enter" && e.altKey && has("structure")) run("structure", object);
          else return false;
          return true;
        }}
      >
        <CommandInput
          value={query}
          onValueChange={type}
          onKeyDown={(e) => {
            if (e.key !== "Backspace" || query !== "" || scope === "all") return;
            e.preventDefault();
            setScope("all");
          }}
          placeholder={placeholder}
          autoFocus
          before={
            chip && (
              <button
                type="button"
                aria-label={`Search everything, not only ${chip.toLowerCase()}`}
                onClick={() => setScope("all")}
                className="flex h-5 items-center gap-1 rounded bg-primary/20 pr-1 pl-1.5 text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {chip}
                <XIcon aria-hidden className="size-3" />
              </button>
            )
          }
        />
        <CommandList className="max-h-[min(24rem,calc(100vh-8rem))]">
          {(scope === "all" || scope === "tables") && <RowJumpResults {...results} />}
          {scope === "tables" ? (
            <ObjectResults connectionId={connectionId} query={query} />
          ) : scope === "databases" ? (
            <DatabaseResults {...results} />
          ) : scope === "columns" ? (
            <ColumnResults connectionId={connectionId} query={query} />
          ) : (
            <EverythingResults {...results} only={scope === "commands" ? "command" : null} />
          )}
        </CommandList>
        {error && (
          <p role="alert" className="border-t px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3 border-t px-3 py-1.5 text-2xs text-muted-foreground">
          <Keys />
          <span>esc {query === "" ? "close" : "clear"}</span>
          {scope === "all" ? (
            <span className="ml-auto flex items-center gap-1">
              {SIGNS.map(({ sign, scope: narrower, label }) => (
                <button
                  key={sign}
                  type="button"
                  onClick={() => setScope(narrower)}
                  className="rounded px-1 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-mono text-foreground">{sign}</span> {label}
                </button>
              ))}
            </span>
          ) : (
            query === "" && <span className="ml-auto">{keyText("⌫ search everything")}</span>
          )}
        </div>
      </PreviewedCommand>
    </PaletteFrame>
  );
}

/** The keys that do something with the chosen row. */
function Keys() {
  const object = use(ChosenObject);
  if (!object) {
    return (
      <>
        <span>↑↓ move</span>
        <span>↵ open</span>
      </>
    );
  }
  return (
    <>
      <span>↵ open</span>
      <span>⇥ actions</span>
      <span>{keyText(isOpenable(object.kind) ? "⌥↵ structure" : "⌘↵ new query")}</span>
    </>
  );
}

/** A table or other object as a row of the list. */
type ObjectEntry = { kind: "object"; label: string; object: DbObject };

const KIND_LABEL: Record<Exclude<Kind, "object" | "column">, string> = {
  tab: "open tab",
  bookmark: "bookmark",
  query: "saved query",
  notebook: "notebook",
  command: "command",
  setting: "setting",
  database: "database",
  schema: "schema",
  connection: "connection",
};
/** The groups shown before anything is typed. Databases have a scope of their own. */
const START_GROUPS: { kind: Kind; heading: string }[] = [
  { kind: "tab", heading: "Open tabs" },
  { kind: "bookmark", heading: "Bookmarks" },
  { kind: "command", heading: "Commands" },
  { kind: "schema", heading: "Schemas" },
  { kind: "connection", heading: "Connections" },
];
/** Rows of a group, until more are asked for. */
const START_ROWS = 5;

const asEntry = ({ item, ...hit }: Match<DbObject>): Hit<ObjectEntry> => ({
  ...hit,
  item: { kind: "object", label: item.name, object: item },
});

function EverythingResults({
  connectionId,
  query,
  only,
  onError,
}: {
  connectionId: string;
  query: string;
  /** Just this kind. */
  only: Kind | null;
  onError: (message: string | null) => void;
}) {
  const close = usePaletteStore((s) => s.close);
  const switchDatabase = useSwitchDatabase(connectionId);
  const { objects, pending } = useAllObjects(connectionId);
  const recents = useRecents((s) => s.byConnection[connectionId]) ?? NO_RECENTS;
  const manySchemas = useMemo(() => new Set(objects.map((o) => o.schema)).size > 1, [objects]);
  const everything = useEntries(connectionId);
  const boost = useBoosts(connectionId);
  const note = useUsage((s) => s.note);
  const chooseRow = use(ChooseRow);
  const [opened, setOpened] = useState<ReadonlySet<Kind>>(new Set());
  // Settings are among the commands, once something is typed: there are many.
  const wanted = (kind: Kind) =>
    kind === only || (only === "command" && kind === "setting" && query.trim() !== "");
  const entries = only ? everything.filter((e) => wanted(e.kind)) : everything;
  const found = useMemo(
    () => (only ? [] : matchObjects(objects, query, boost).map(asEntry)),
    [only, objects, query, boost],
  );

  const choose = (entry: Entry) => {
    onError(null);
    // A tab is gone once it is closed: there is nothing to remember.
    if (entry.kind !== "tab") note(connectionId, entry.id);
    if (entry.database !== undefined) {
      // Stay open until the switch works, so a failure can be shown here.
      switchDatabase.mutate(entry.database, {
        onSuccess: () => close(),
        onError: (e) => onError(errorMessage(e)),
      });
      return;
    }
    close();
    entry.run();
  };
  const objectRow = (group: string, hit: Hit<ObjectEntry>) => (
    <ObjectRow
      key={`${group}:${hit.item.object.kind}:${hit.item.object.oid}`}
      value={`${group}:${hit.item.object.kind}:${hit.item.object.oid}`}
      match={{ ...hit, item: hit.item.object }}
      showSchema={manySchemas}
      lineUp
      onChoose={(object) => {
        note(connectionId, objectUseId(object));
        close();
        openObject(object);
      }}
    />
  );
  const entryRow = (hit: Hit<Entry>, sayKind: boolean) => (
    <EntryRow key={hit.item.id} hit={hit} sayKind={sayKind} onChoose={choose} />
  );

  if (query.trim() === "") {
    const recent = only ? [] : resolveRecents(recents, objects).slice(0, START_ROWS);
    return (
      <>
        {recent.length > 0 && (
          <CommandGroup heading="Recent">
            {recent.map((o) => objectRow("recent", asEntry({ item: o, indices: [], score: 0 })))}
          </CommandGroup>
        )}
        {START_GROUPS.map(({ kind, heading }) => {
          const ofKind = entries.filter((e) => e.kind === kind);
          const group = kind === "command" ? startOrder(ofKind, boost, LIKELY) : ofKind;
          if (group.length === 0) return null;
          const more = only || opened.has(kind) ? 0 : Math.max(0, group.length - START_ROWS);
          const shown = more > 0 ? group.slice(0, START_ROWS) : group;
          return (
            <CommandGroup key={kind} heading={heading}>
              {rank(shown, "").map((hit) => entryRow(hit, false))}
              {more > 0 && (
                <CommandItem
                  value={`more:${kind}`}
                  onSelect={() => {
                    setOpened(new Set([...opened, kind]));
                    // This row is gone then: the first new one is chosen, not the top of the list.
                    const next = group[START_ROWS];
                    if (next) requestAnimationFrame(() => chooseRow(next.id));
                  }}
                  variant="quiet"
                >
                  <ChevronDownIcon />
                  Show {more} more
                </CommandItem>
              )}
            </CommandGroup>
          );
        })}
      </>
    );
  }

  // A table that is open is found as a table; its tab would be the same row twice.
  const known = new Set(found.map((h) => tableTabId(h.item.object.schema, h.item.object.name)));
  const others = entries.filter((e) => e.kind !== "tab" || !known.has(e.id.slice("tab:".length)));
  const named = found.find((h) => h.item.label.toLowerCase() === query.trim().toLowerCase());
  const about = named ? entriesAbout(named.item.object) : [];
  const hits = mergeHits<ObjectEntry | Entry>(
    [found, rank(others, query, boost)],
    query,
    about,
    MAX_ROWS,
  );
  if (hits.length === 0) {
    return <CommandEmpty>{pending ? "Searching…" : "Nothing matches."}</CommandEmpty>;
  }
  return (
    <CommandGroup heading="Results">
      {hits.map(({ item, ...hit }) =>
        "object" in item
          ? objectRow("hit", { ...hit, item })
          : entryRow({ ...hit, item }, only === null),
      )}
    </CommandGroup>
  );
}

/** As wide in every row, so that what is in front of it lines up. */
const SHORTCUT_COLUMN = "w-12 shrink-0 text-right";

function EntryRow({
  hit: { item, indices },
  sayKind,
  onChoose,
}: {
  hit: Hit<Entry>;
  /** Rows of different kinds are mixed. */
  sayKind: boolean;
  onChoose: (entry: Entry) => void;
}) {
  const Icon = item.icon;
  const kind = item.kind !== "object" && item.kind !== "column" ? KIND_LABEL[item.kind] : null;
  return (
    <CommandItem value={item.id} onSelect={() => onChoose(item)}>
      <Icon className={item.color ?? "text-muted-foreground"} />
      <span className="min-w-0 flex-1 truncate">
        <Highlighted text={item.label} indices={indices} />
      </span>
      {item.warns && (
        <TriangleAlertIcon
          role="img"
          aria-label="Changes or deletes something"
          className="size-3.5 text-warning"
        />
      )}
      <span className="flex max-w-[45%] shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {item.current && <span>current</span>}
        {item.hint && <span className="truncate">{item.hint}</span>}
        {/* The heading of a group says it to the eye, not to VoiceOver. */}
        {kind && <span className={sayKind ? "shrink-0" : "sr-only"}>{kind}</span>}
      </span>
      <CommandShortcut className={SHORTCUT_COLUMN}>{item.shortcut}</CommandShortcut>
    </CommandItem>
  );
}

function ObjectResults({ connectionId, query }: { connectionId: string; query: string }) {
  const close = usePaletteStore((s) => s.close);
  const { objects, pending } = useAllObjects(connectionId);
  const recents = useRecents((s) => s.byConnection[connectionId]) ?? NO_RECENTS;
  const manySchemas = useMemo(() => new Set(objects.map((o) => o.schema)).size > 1, [objects]);

  const boost = useBoosts(connectionId);
  const note = useUsage((s) => s.note);
  const matches = useMemo(() => matchObjects(objects, query, boost), [objects, query, boost]);
  const recent = useMemo(() => resolveRecents(recents, objects), [recents, objects]);
  const all = useMemo(() => defaultObjects(objects), [objects]);

  const choose = (object: DbObject) => {
    note(connectionId, objectUseId(object));
    close();
    openObject(object);
  };
  const row = (group: string, match: Match<DbObject>) => (
    <ObjectRow
      key={`${group}:${match.item.kind}:${match.item.oid}`}
      value={`${group}:${match.item.kind}:${match.item.oid}`}
      match={match}
      showSchema={manySchemas}
      onChoose={choose}
    />
  );
  const plain = (object: DbObject): Match<DbObject> => ({ item: object, indices: [], score: 0 });

  if (query.trim() === "") {
    return (
      <>
        {pending && objects.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
        )}
        {recent.length > 0 && (
          <CommandGroup heading="Recent">{recent.map((o) => row("recent", plain(o)))}</CommandGroup>
        )}
        {all.length > 0 && (
          <CommandGroup heading="Objects">{all.map((o) => row("all", plain(o)))}</CommandGroup>
        )}
      </>
    );
  }
  return matches.length === 0 ? (
    <CommandEmpty>{pending ? "Searching…" : "Nothing matches."}</CommandEmpty>
  ) : (
    <CommandGroup heading="Results">{matches.map((m) => row("hit", m))}</CommandGroup>
  );
}

function ObjectRow({
  value,
  match,
  showSchema,
  lineUp = false,
  onChoose,
}: {
  value: string;
  match: Match<DbObject>;
  showSchema: boolean;
  /** Rows with a shortcut are in the same list. */
  lineUp?: boolean;
  onChoose: (object: DbObject) => void;
}) {
  const { item } = match;
  const Icon = OBJECT_ICONS[item.kind];
  const kind = OBJECT_KIND[item.kind];
  const isOpen = useTabsStore((s) =>
    s.tabs.some((t) => t.id === tableTabId(item.schema, item.name)),
  );
  return (
    <CommandItem value={value} onSelect={() => onChoose(item)}>
      <Icon className={OBJECT_COLORS[item.kind]} />
      <span className="min-w-0 flex-1 truncate">
        <Highlighted text={item.name} indices={match.indices} />
        {item.detail && <span className="ml-1 text-xs text-muted-foreground">{item.detail}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {isOpen && <span>open</span>}
        {kind ? <span>{kind}</span> : <span className="sr-only">table</span>}
        {showSchema && <span>{item.schema}</span>}
      </span>
      {lineUp && <CommandShortcut className={SHORTCUT_COLUMN} />}
    </CommandItem>
  );
}
