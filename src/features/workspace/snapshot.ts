/**
 * The workspace of one connection as it is kept between launches (ANG-50): which tabs are open
 * and which is in front, the text of each query editor and how each table is sorted, filtered
 * and laid out. Pure: the stores read and write it elsewhere.
 *
 * Whatever comes back from disk is checked piece by piece: a file from an older or damaged run
 * loses what it can't prove is valid and still opens.
 */
import type { FilterOp, ObjectKind, SortSpec } from "../../bindings.ts";
import type { Tab } from "../../stores/tabs.ts";
import { validShare, type Split } from "../tabs/split.ts";
import { checkFilter, type CompareSpec } from "../compare/compareSetup.ts";
import type { ColumnLayout } from "../grid/columns.ts";
import { sanitizeLayout } from "../grid/columns.ts";
import { settle, type FilterDraft, type FilterState } from "../grid/filters.ts";
import type { SavedOrigin } from "../query/history/savedOrigin.ts";
import type { Section, TableMode } from "../structure/sections.ts";

export const WORKSPACE_VERSION = 1;

/** What of a query tab is kept (not its results, nor whether it is running). */
export interface SavedQuery {
  text: string;
  selection: { anchor: number; head: number };
  editorHeight: number;
  layout: "below" | "right";
  editorWidth: number;
  historyOpen: boolean;
}

/** What of a table tab is kept: how it was sorted, paged, filtered and laid out. */
export interface SavedTable {
  sort: SortSpec[];
  page: number;
  pageSize: number;
  layout: ColumnLayout;
  filter: FilterState;
  mode: TableMode;
  section: Section;
  /** The bookmark the tab is on, if any (ANG-184). */
  bookmarkId: string | null;
}

export interface Workspace {
  version: typeof WORKSPACE_VERSION;
  tabs: Tab[];
  activeId: string | null;
  /** The tab beside the front one, and the part of the width of the left half (ANG-146). */
  split: Split | null;
  share: number;
  nextQueryNumber: number;
  /** The database the tabs belong to (the connection can be switched to another one). */
  database: string | null;
  /** The schema chosen in the sidebar. */
  schema: string | null;
  queries: Record<string, SavedQuery>;
  tables: Record<string, SavedTable>;
}

export interface WorkspaceInput {
  tabs: readonly Tab[];
  activeId: string | null;
  split: Split | null;
  share: number;
  nextQueryNumber: number;
  database: string | null;
  schema: string | null;
  queryViews: Readonly<Record<string, SavedQuery>>;
  tableViews: Readonly<Record<string, SavedTable>>;
}

/** The workspace to keep: the open tabs and the views of those tabs, nothing of closed ones. */
export function captureWorkspace(input: WorkspaceInput): Workspace {
  const queries: Record<string, SavedQuery> = {};
  const tables: Record<string, SavedTable> = {};
  for (const tab of input.tabs) {
    if (tab.kind === "query") {
      const view = input.queryViews[tab.id];
      if (view) queries[tab.id] = pickQuery(view);
    } else if (tab.kind === "table") {
      const view = input.tableViews[tab.id];
      if (view) tables[tab.id] = pickTable(view);
    }
  }
  return {
    version: WORKSPACE_VERSION,
    tabs: input.tabs.map((tab) => ({ ...tab })),
    activeId: input.activeId,
    split: input.split,
    share: input.share,
    nextQueryNumber: input.nextQueryNumber,
    database: input.database,
    schema: input.schema,
    queries,
    tables,
  };
}

/** Only the kept fields, whatever else the view holds (results, timers). */
function pickQuery(view: SavedQuery): SavedQuery {
  return {
    text: view.text,
    selection: { anchor: view.selection.anchor, head: view.selection.head },
    editorHeight: view.editorHeight,
    layout: view.layout,
    editorWidth: view.editorWidth,
    historyOpen: view.historyOpen,
  };
}

function pickTable(view: SavedTable): SavedTable {
  return {
    sort: view.sort,
    page: view.page,
    pageSize: view.pageSize,
    layout: view.layout,
    filter: view.filter,
    mode: view.mode,
    section: view.section,
    bookmarkId: view.bookmarkId,
  };
}

export const serializeWorkspace = (workspace: Workspace): string => JSON.stringify(workspace);

// ---- reading it back --------------------------------------------------------------------------

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;
const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;
const int = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(Math.max(Math.round(value), min), max)
    : fallback;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

// If a union grows, these stop compiling until the new member is listed.
const OBJECT_KINDS: Record<ObjectKind, true> = {
  table: true,
  partitionedTable: true,
  foreignTable: true,
  view: true,
  materializedView: true,
  sequence: true,
  function: true,
  procedure: true,
  enumType: true,
};
const SECTIONS: Record<Section, true> = {
  columns: true,
  indexes: true,
  constraints: true,
  triggers: true,
  info: true,
  ddl: true,
};
const FILTER_OPS: Record<FilterOp, true> = {
  eq: true,
  ne: true,
  lt: true,
  gt: true,
  le: true,
  ge: true,
  like: true,
  iLike: true,
  in: true,
  isNull: true,
  isNotNull: true,
  between: true,
};
const isKey = <K extends string>(set: Record<K, true>, value: unknown): value is K =>
  typeof value === "string" && Object.hasOwn(set, value);
export const isObjectKind = (value: unknown): value is ObjectKind => isKey(OBJECT_KINDS, value);

/** The largest text of one editor that is restored (the file as a whole has its own limit). */
const MAX_TEXT = 2_000_000;

/** A Compare tab's spec, or `null` if anything in it is missing or can't be trusted. */
function readSpec(value: unknown): CompareSpec | null {
  if (!isObj(value) || !isObj(value["source"]) || !isObj(value["target"])) return null;
  const sourceName = str(value["source"]["connectionName"]);
  const source = {
    schema: str(value["source"]["schema"]),
    table: str(value["source"]["table"]),
    ...(sourceName !== "" && { connectionName: sourceName }),
  };
  const target = {
    connectionId: str(value["target"]["connectionId"]),
    connectionName: str(value["target"]["connectionName"]),
    schema: str(value["target"]["schema"]),
    table: str(value["target"]["table"]),
  };
  const key = strings(value["key"]).filter((c) => c !== "");
  const columns = strings(value["columns"]).filter((c) => c !== "");
  const where = str(value["where"]);
  if (!source.schema || !source.table || !target.connectionId) return null;
  if (!target.schema || !target.table || key.length === 0) return null;
  if (key.length > 64 || columns.length > 2000 || where.length > 10_000) return null;
  if (checkFilter(where) !== null) return null;
  return { source, target, key, columns, where };
}

function readTab(value: unknown): Tab | null {
  if (!isObj(value)) return null;
  const id = str(value["id"]);
  if (!id) return null;
  const preview = bool(value["preview"], false);
  switch (value["kind"]) {
    case "query": {
      const number = int(value["number"], 1, 1_000_000, 0);
      return number > 0 && id === `query:${number}`
        ? { id, kind: "query", number, preview: false, ...readOrigin(value["saved"]) }
        : null;
    }
    case "activity":
      return id === "activity" ? { id, kind: "activity", preview: false } : null;
    case "roles":
      return id === "roles" ? { id, kind: "roles", preview: false } : null;
    case "diagram": {
      const schema = str(value["schema"]);
      return schema && id === `diagram:${schema}`
        ? { id, kind: "diagram", schema, preview: false }
        : null;
    }
    case "search": {
      const schema = str(value["schema"]);
      return schema && id === `search:${schema}`
        ? { id, kind: "search", schema, preview: false }
        : null;
    }
    case "compare": {
      const spec = readSpec(value["spec"]);
      const number = Number(id.slice("compare:".length));
      return spec && id.startsWith("compare:") && Number.isInteger(number) && number > 0
        ? { id, kind: "compare", spec, preview: false }
        : null;
    }
    case "notebook": {
      // Only a notebook with a file can come back; one never saved has nothing to read.
      const path = str(value["path"]);
      const number = Number(id.slice("notebook:".length));
      return path &&
        path.length <= 4096 &&
        id.startsWith("notebook:") &&
        Number.isInteger(number) &&
        number > 0
        ? { id, kind: "notebook", path, preview: false }
        : null;
    }
    case "table": {
      const schema = str(value["schema"]);
      const name = str(value["name"]);
      const kind = value["objectKind"];
      if (!schema || !name || !isKey(OBJECT_KINDS, kind)) return null;
      return id === `table:${schema}.${name}`
        ? { id, kind: "table", schema, name, objectKind: kind, preview }
        : null;
    }
    default:
      return null;
  }
}

/** Two halves, if both tabs are back. */
function readSplit(value: unknown, activeId: string | null, open: Set<string>): Split | null {
  if (!isObj(value)) return null;
  const other = str(value["other"]);
  const otherIs = value["otherIs"];
  return open.has(other) && other !== activeId && (otherIs === "left" || otherIs === "right")
    ? { other, otherIs }
    : null;
}

/** The saved query a tab belongs to, if it says so in full. */
function readOrigin(value: unknown): { saved?: SavedOrigin } {
  if (!isObj(value)) return {};
  // Not `int`: that puts a number in range, and another id is another query.
  const id = value["id"];
  const name = str(value["name"]);
  const version = str(value["version"]);
  return typeof id === "number" && Number.isInteger(id) && id > 0 && name && version
    ? { saved: { id, name: name.slice(0, 1000), version } }
    : {};
}

function readQuery(value: unknown): SavedQuery | null {
  if (!isObj(value) || typeof value["text"] !== "string") return null;
  const text = value["text"].slice(0, MAX_TEXT);
  const selection = isObj(value["selection"]) ? value["selection"] : {};
  return {
    text,
    // A cursor past the end of the text would make the editor refuse to open.
    selection: {
      anchor: int(selection["anchor"], 0, text.length, 0),
      head: int(selection["head"], 0, text.length, 0),
    },
    editorHeight: int(value["editorHeight"], 96, 4000, 240),
    layout: value["layout"] === "right" ? "right" : "below",
    editorWidth: int(value["editorWidth"], 240, 4000, 560),
    historyOpen: bool(value["historyOpen"], false),
  };
}

export function readSort(value: unknown): SortSpec[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) =>
    isObj(entry) &&
    typeof entry["column"] === "string" &&
    (entry["dir"] === "asc" || entry["dir"] === "desc")
      ? [{ column: entry["column"], dir: entry["dir"] }]
      : [],
  );
}

export function readFilter(value: unknown): FilterState {
  const filter = isObj(value) ? value : {};
  const saved: FilterDraft[] = Array.isArray(filter["drafts"])
    ? filter["drafts"].flatMap((d: unknown) =>
        isObj(d) && isKey(FILTER_OPS, d["op"]) && typeof d["column"] === "string"
          ? [
              {
                id: str(d["id"], d["column"]),
                column: d["column"],
                op: d["op"],
                values: strings(d["values"]),
              },
            ]
          : [],
      )
    : [];
  // Older versions could save two rows with one id; editing one then changed both.
  const seen = new Set<string>();
  const drafts = saved.map((draft) => {
    const id = seen.has(draft.id) ? crypto.randomUUID() : draft.id;
    seen.add(id);
    return { ...draft, id };
  });
  const applied = isObj(filter["applied"]) ? filter["applied"] : {};
  const filters = Array.isArray(applied["filters"])
    ? applied["filters"].flatMap((f: unknown) =>
        isObj(f) && isKey(FILTER_OPS, f["op"]) && typeof f["column"] === "string"
          ? [{ column: f["column"], op: f["op"], values: strings(f["values"]) }]
          : [],
      )
    : [];
  return settle({
    open: bool(filter["open"], false),
    drafts,
    applied: {
      filters,
      rawWhere: typeof applied["rawWhere"] === "string" ? applied["rawWhere"] : null,
    },
  });
}

function readTable(value: unknown): SavedTable | null {
  if (!isObj(value)) return null;
  return {
    sort: readSort(value["sort"]),
    page: int(value["page"], 0, 1_000_000, 0),
    pageSize: int(value["pageSize"], 1, 10_000, 500),
    layout: sanitizeLayout(value["layout"]),
    filter: readFilter(value["filter"]),
    mode: value["mode"] === "structure" ? "structure" : "data",
    section: isKey(SECTIONS, value["section"]) ? value["section"] : "columns",
    bookmarkId: str(value["bookmarkId"]) || null,
  };
}

/**
 * The workspace in `text`, reduced to what is valid; `null` when it is not a workspace of this
 * version at all (then nothing is restored, and the app opens as usual).
 */
export function parseWorkspace(text: string): Workspace | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || raw["version"] !== WORKSPACE_VERSION || !Array.isArray(raw["tabs"])) {
    return null;
  }

  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const entry of raw["tabs"]) {
    const tab = readTab(entry);
    if (tab && !seen.has(tab.id)) {
      seen.add(tab.id);
      tabs.push(tab);
    }
  }

  const queries: Record<string, SavedQuery> = {};
  const tables: Record<string, SavedTable> = {};
  const savedQueries = isObj(raw["queries"]) ? raw["queries"] : {};
  const savedTables = isObj(raw["tables"]) ? raw["tables"] : {};
  for (const tab of tabs) {
    if (tab.kind === "query") {
      const view = readQuery(savedQueries[tab.id]);
      if (view) queries[tab.id] = view;
    } else if (tab.kind === "table") {
      const view = readTable(savedTables[tab.id]);
      if (view) tables[tab.id] = view;
    }
  }

  const highest = tabs.reduce((n, tab) => (tab.kind === "query" ? Math.max(n, tab.number) : n), 0);
  const activeId =
    typeof raw["activeId"] === "string" && seen.has(raw["activeId"])
      ? raw["activeId"]
      : (tabs[0]?.id ?? null);
  return {
    version: WORKSPACE_VERSION,
    tabs,
    activeId,
    split: readSplit(raw["split"], activeId, seen),
    share: validShare(raw["share"]),
    // The next new query must not reuse the number of one that is back.
    nextQueryNumber: Math.max(int(raw["nextQueryNumber"], 1, 1_000_000, 1), highest + 1),
    // A file from before this was kept has none: its tabs open in the connection's own database.
    database:
      typeof raw["database"] === "string" && raw["database"] !== "" ? raw["database"] : null,
    schema: typeof raw["schema"] === "string" && raw["schema"] !== "" ? raw["schema"] : null,
    queries,
    tables,
  };
}
