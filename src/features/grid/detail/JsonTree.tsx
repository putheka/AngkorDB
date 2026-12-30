import { ChevronDownIcon, ChevronRightIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { openPlaces, placeKey, rememberPlace } from "@/features/grid/detail/jsonPlaces";
import {
  addChild,
  childCount,
  emptyNode,
  getAt,
  isJsonNumber,
  removeAt,
  renameKey,
  replaceAt,
  type JsonNode,
  type JsonPath,
  type JsonType,
} from "@/lib/json";
import {
  depthThatFits,
  namesAlong,
  postgresPath,
  sameValueWhere,
  scalarText,
  type JsonMatch,
} from "@/lib/jsonFind";
import { stringifyJson } from "@/lib/json";
import { copyAndNotify } from "@/lib/notify";
import { cn } from "@/lib/utils";

const TYPES: JsonType[] = ["string", "number", "boolean", "null", "object", "array"];
/** Children shown at first; "show more" adds this many. */
const PAGE = 100;
/** A longer text is cut: nobody reads a megabyte in a panel, and drawing it takes a while. */
const LONGEST_TEXT = 2000;
/** The places of this many matches are opened; the rest when they are stepped to. */
const MOST_OPENED = 200;

const pathKey = (path: JsonPath) => path.join(".");

interface JsonTreeProps {
  node: JsonNode;
  /** Every edit makes a whole new, valid tree. */
  onChange: (node: JsonNode) => void;
  readOnly: boolean;
  /** The column, for the path of a value, and to open the same places in the next row. */
  column: string;
  memory: string;
  /** How many lines are in view: it opens as deep as fits. */
  room: number;
  /** What Find looks for, what it found, and which of them is in front. */
  query: string;
  matches: readonly JsonMatch[];
  current: number;
  /** Show only the rows for which this is true; not there when the table can't be filtered. */
  onFilter?: ((where: string) => void) | undefined;
}

type Editing = { path: JsonPath; part: "key" | "value" } | null;
/** The children on screen: from, up to and not including. */
type Range = readonly [number, number];

/**
 * A collapsible tree of the value. Click a value to edit it (type, then the value), click a key
 * to rename it, × removes an entry and + adds one. Numbers keep the text they were written as.
 * A right-click copies the value or its path.
 */
export function JsonTree({
  node,
  onChange,
  readOnly,
  column,
  memory,
  room,
  query,
  matches,
  current,
  onFilter,
}: JsonTreeProps) {
  const [places, setPlaces] = useState(() => openPlaces(memory));
  const [ranges, setRanges] = useState<Record<string, Range>>({});
  const [editing, setEditing] = useState<Editing>(null);
  const [target, setTarget] = useState<JsonPath>([]);
  const box = useRef<HTMLDivElement>(null);
  const depth = useMemo(
    () => depthThatFits(node, room, PAGE, readOnly ? 0 : 1),
    [node, room, readOnly],
  );

  const now = matches[current];
  // Matches open what they are in. Closing one of those by hand lasts until the next step.
  const search = `${query}\n${current}`;
  const [closed, setClosed] = useState<{ search: string; keys: ReadonlySet<string> }>({
    search,
    keys: new Set(),
  });
  const closedNow = closed.search === search ? closed.keys : undefined;
  const found = useMemo(() => {
    const open = new Set<string>();
    const marked = new Set<string>();
    for (const { path } of [...matches.slice(0, MOST_OPENED), ...(now ? [now] : [])]) {
      for (let i = 0; i < path.length; i++) open.add(pathKey(path.slice(0, i)));
    }
    for (const { path, part } of matches) marked.add(`${part}:${pathKey(path)}`);
    return { open, marked };
  }, [matches, now]);

  const isOpen = (path: JsonPath) => {
    const key = pathKey(path);
    if (found.open.has(key)) return !closedNow?.has(key);
    return places.get(placeKey(namesAlong(node, path))) ?? path.length < depth;
  };
  const setOpen = (path: JsonPath, open: boolean) => {
    const key = pathKey(path);
    if (found.open.has(key)) {
      const keys = new Set(closedNow);
      if (open) keys.delete(key);
      else keys.add(key);
      setClosed({ search, keys });
    } else {
      setPlaces(rememberPlace(memory, placeKey(namesAlong(node, path)), open));
    }
  };

  /** The page of children on screen; the match in front brings its own. */
  const rangeOf = (path: JsonPath, count: number): Range => {
    const key = pathKey(path);
    const [from, to] = ranges[`${search}:${key}`] ?? ranges[key] ?? [0, PAGE];
    const at = now && key === pathKey(now.path.slice(0, path.length)) ? now.path[path.length] : -1;
    if (at === undefined || at < 0 || (at >= from && at < to)) return [from, Math.min(to, count)];
    const start = Math.floor(at / PAGE) * PAGE;
    return [start, Math.min(start + PAGE, count)];
  };

  useEffect(() => {
    if (!now) return;
    box.current?.querySelector("[data-now]")?.scrollIntoView({ block: "nearest" });
  }, [now]);

  const add = (path: JsonPath) => {
    const container = getAt(node, path);
    if (!container) return;
    const index = childCount(container);
    onChange(addChild(node, path, emptyNode("string"), ""));
    setOpen(path, true);
    setRanges((r) => ({ ...r, [pathKey(path)]: [Math.max(0, index + 1 - PAGE), index + 1] }));
    setEditing({ path: [...path, index], part: container.type === "object" ? "key" : "value" });
  };

  const show = (path: JsonPath, range: Range) =>
    setRanges((r) => ({
      ...r,
      // While a match holds the page, only for as long as it is in front.
      [now ? `${search}:${pathKey(path)}` : pathKey(path)]: range,
    }));

  // A plain function, not a component: a component defined here would be a new type on every
  // render and lose the focus of the box being typed in.
  const rows = (
    value: JsonNode,
    path: JsonPath,
    label: string | null,
    kind: "key" | "index",
  ): ReactNode => {
    const container = value.type === "object" || value.type === "array";
    const open = container && isOpen(path);
    const editingValue =
      editing && pathKey(editing.path) === pathKey(path) && editing.part === "value";
    const editingKey = editing && pathKey(editing.path) === pathKey(path) && editing.part === "key";
    const count = childCount(value);
    const [from, to] = rangeOf(path, count);
    const isNow = now !== undefined && pathKey(now.path) === pathKey(path);
    const marks = (part: JsonMatch["part"]) =>
      found.marked.has(`${part}:${pathKey(path)}`) ? query : "";

    return (
      <div key={pathKey(path)}>
        <div
          data-path={pathKey(path)}
          data-now={isNow ? "" : undefined}
          className={cn(
            "group flex items-start gap-1 rounded-sm py-px",
            isNow && "bg-warning-solid/15",
          )}
        >
          {container ? (
            <button
              type="button"
              aria-label={open ? "Collapse" : "Expand"}
              onClick={() => setOpen(path, !open)}
              className="mt-0.5 shrink-0 text-muted-foreground"
            >
              {open ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronRightIcon className="size-3" />
              )}
            </button>
          ) : (
            <span className="size-3 shrink-0" />
          )}

          {label !== null &&
            (editingKey ? (
              <InlineText
                initial={label}
                label="Key"
                onCommit={(key) => {
                  onChange(renameKey(node, path, key));
                  setEditing({ path, part: "value" });
                }}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <button
                type="button"
                disabled={readOnly || kind === "index"}
                onClick={() => setEditing({ path, part: "key" })}
                className={cn(
                  "shrink-0 text-left",
                  kind === "key" ? "text-(--sql-type)" : "text-muted-foreground",
                )}
              >
                {kind === "key" ? (
                  <Marked text={JSON.stringify(label)} query={marks("key")} />
                ) : (
                  label
                )}
                <span className="text-muted-foreground">:</span>
              </button>
            ))}

          {editingValue ? (
            <ValueEditor
              value={value}
              onCommit={(next) => {
                onChange(replaceAt(node, path, next));
                setEditing(null);
              }}
              onCancel={() => setEditing(null)}
            />
          ) : container ? (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => setEditing({ path, part: "value" })}
              className="text-muted-foreground"
            >
              {value.type === "object" ? "{" : "["}
              {!open &&
                ` … ${count} ${value.type === "object" ? (count === 1 ? "key" : "keys") : count === 1 ? "item" : "items"} `}
              {!open && (value.type === "object" ? "}" : "]")}
              {open && count === 0 && (value.type === "object" ? "}" : "]")}
            </button>
          ) : (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => setEditing({ path, part: "value" })}
              className="min-w-0 text-left break-all"
            >
              <Leaf value={value} query={marks("value")} />
            </button>
          )}

          {!readOnly && path.length > 0 && !editingValue && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Remove"
              onClick={() => onChange(removeAt(node, path))}
              className="ml-auto size-4 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <XIcon className="size-3" />
            </Button>
          )}
        </div>

        {open && container && (
          <div className="ml-2 border-l pl-2">
            {from > 0 && (
              <button
                type="button"
                onClick={() => show(path, [Math.max(0, from - PAGE), to])}
                className="block py-0.5 pl-4 text-muted-foreground hover:text-foreground"
              >
                … {number.format(from)} before
              </button>
            )}
            {value.type === "object"
              ? value.entries
                  .slice(from, to)
                  .map((entry, i) => rows(entry.value, [...path, from + i], entry.key, "key"))
              : value.items
                  .slice(from, to)
                  .map((item, i) => rows(item, [...path, from + i], String(from + i), "index"))}
            {count > to && (
              <button
                type="button"
                onClick={() => show(path, [from, to + PAGE])}
                className="block py-0.5 pl-4 text-muted-foreground hover:text-foreground"
              >
                … {number.format(count - to)} more
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => add(path)}
                className="flex items-center gap-1 py-0.5 pl-4 text-muted-foreground hover:text-foreground"
              >
                <PlusIcon className="size-3" />
                {value.type === "object" ? "Add key" : "Add item"}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const pointed = getAt(node, target) ?? node;
  const where = onFilter ? sameValueWhere(column, node, target) : null;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={box}
          role="tree"
          aria-label="JSON tree"
          className="font-mono text-xs leading-5"
          onContextMenu={(e) => {
            const row = e.target instanceof Element ? e.target.closest("[data-path]") : null;
            const key = row?.getAttribute("data-path") ?? "";
            setTarget(key === "" ? [] : key.split(".").map(Number));
          }}
          onKeyDown={(e) => {
            // Return and Escape in a box belong to that box, not to the field around the tree.
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
              if (e.key === "Enter" || e.key === "Escape") e.stopPropagation();
            }
          }}
        >
          {rows(node, [], null, "index")}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onKeyDown={(e) => e.stopPropagation()}>
        <ContextMenuItem
          onSelect={() =>
            copyAndNotify(scalarText(pointed) ?? stringifyJson(pointed, 2), "the value")
          }
        >
          Copy value
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => copyAndNotify(postgresPath(column, node, target), "the path")}
        >
          Copy path
        </ContextMenuItem>
        {onFilter && where !== null && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => onFilter(where)}>
              Show rows with this value
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

const number = new Intl.NumberFormat("en-US");

function Leaf({ value, query }: { value: JsonNode; query: string }) {
  switch (value.type) {
    case "string":
      return <LongText text={value.value} query={query} />;
    case "number":
      return (
        <span className="text-(--sql-number)">
          <Marked text={value.raw} query={query} />
        </span>
      );
    case "boolean":
      return (
        <span className="text-(--sql-number)">
          <Marked text={String(value.value)} query={query} />
        </span>
      );
    case "null":
      return (
        <span className="text-(--sql-number) italic">
          <Marked text="null" query={query} />
        </span>
      );
    default:
      return null;
  }
}

/** A string in quotes. Of a very long one only the part with the match, or its start. */
function LongText({ text, query }: { text: string; query: string }) {
  const long = text.length > LONGEST_TEXT;
  const at = long && query !== "" ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  const from = at > LONGEST_TEXT / 2 ? at - 100 : 0;
  const part = long ? text.slice(from, from + LONGEST_TEXT) : text;
  return (
    <span className="text-(--sql-string)">
      {from > 0 && "…"}
      <Marked text={JSON.stringify(part)} query={query} />
      {long && (
        <span className="text-muted-foreground"> … {number.format(text.length)} characters</span>
      )}
    </span>
  );
}

/** `text` with every place `query` stands in it marked. */
function Marked({ text, query }: { text: string; query: string }): ReactNode {
  const low = text.toLowerCase();
  const needle = query.toLowerCase();
  // A letter that gets longer in lower case would move every mark behind it.
  if (needle === "" || low.length !== text.length) return text;
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = low.indexOf(needle); at !== -1; at = low.indexOf(needle, from)) {
    parts.push(
      text.slice(from, at),
      <mark key={at} className="rounded-sm bg-warning-solid/40 text-foreground">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  return [...parts, text.slice(from)];
}

/** A one-line text box that saves on Enter or when focus leaves, and cancels on Esc. */
function InlineText({
  initial,
  label,
  onCommit,
  onCancel,
}: {
  initial: string;
  label: string;
  onCommit: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onCommit(text);
    else onCancel();
  };
  return (
    <input
      autoFocus
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      }}
      className="h-5 min-w-16 rounded border bg-background px-1 font-mono text-xs outline-none focus-visible:border-ring"
    />
  );
}

/** Change a value: pick its type, then type the value. Enter saves, Esc cancels. */
function ValueEditor({
  value,
  onCommit,
  onCancel,
}: {
  value: JsonNode;
  onCommit: (next: JsonNode) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<JsonType>(value.type);
  const [text, setText] = useState(
    value.type === "string" ? value.value : value.type === "number" ? value.raw : "",
  );
  const [flag, setFlag] = useState(value.type === "boolean" ? value.value : false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);

  const build = (): JsonNode | string => {
    switch (type) {
      case "string":
        return { type, value: text };
      case "number":
        return isJsonNumber(text.trim()) ? { type, raw: text.trim() } : "Not a JSON number";
      case "boolean":
        return { type, value: flag };
      case "null":
        return { type };
      default:
        // Staying an object or array keeps what is in it.
        return value.type === type ? value : emptyNode(type);
    }
  };
  const save = () => {
    const next = build();
    if (typeof next === "string") return setError(next);
    if (done.current) return;
    done.current = true;
    onCommit(next);
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    onCancel();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  };

  return (
    <div
      ref={root}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (e.relatedTarget instanceof Node && root.current?.contains(e.relatedTarget)) return;
        // Clicking away saves a value that is valid, and drops one that is not.
        const next = build();
        if (typeof next === "string") cancel();
        else save();
      }}
      className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
    >
      <select
        aria-label="Type"
        value={type}
        onChange={(e) => {
          setType(e.target.value as JsonType);
          setError(null);
        }}
        className="h-5 rounded border bg-background px-0.5 text-xs"
      >
        {TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      {(type === "string" || type === "number") && (
        <input
          autoFocus
          aria-label="Value"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onFocus={(e) => e.currentTarget.select()}
          className="h-5 min-w-24 flex-1 rounded border bg-background px-1 font-mono text-xs outline-none focus-visible:border-ring"
        />
      )}
      {type === "boolean" && (
        <select
          autoFocus
          aria-label="Value"
          value={String(flag)}
          onChange={(e) => setFlag(e.target.value === "true")}
          className="h-5 rounded border bg-background px-0.5 text-xs"
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      )}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
