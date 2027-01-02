import {
  ActivityIcon,
  ArchiveIcon,
  BookmarkIcon,
  CopyIcon,
  DatabaseIcon,
  DiffIcon,
  FileInputIcon,
  FileOutputIcon,
  FilterIcon,
  FolderIcon,
  HistoryIcon,
  KeyboardIcon,
  NotebookTextIcon,
  PanelLeftIcon,
  PanelTopIcon,
  PlayIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  SparklesIcon,
  SquareTerminalIcon,
  SunMoonIcon,
  Table2Icon,
  Undo2Icon,
  UnplugIcon,
  UsersIcon,
  WorkflowIcon,
  ZapIcon,
  ZoomInIcon,
  type LucideIcon,
} from "lucide-react";

import type { DbObject } from "@/bindings";
import { openBookmark } from "@/features/bookmarks/actions";
import { useConnections } from "@/features/connections/useConnections";
import { showInDiagram } from "@/features/diagram/focus";
import { useTableViews } from "@/features/grid/tableViews";
import { useRecentNotebooks } from "@/features/notebook/notebookRecentsStore";
import type { Rankable } from "@/features/palette/ranking";
import { clearSearchHistory } from "@/features/palette/usageStore";
import { openSavedQuery } from "@/features/query/history/openSavedQuery";
import { useSavedQueries } from "@/features/query/history/useHistory";
import { openSearch } from "@/features/search/searchTabs";
import { sectionLabel, SETTINGS_HERE } from "@/features/settings/catalog";
import { openSetting } from "@/features/settings/openSetting";
import { COMMANDS } from "@/features/shortcuts/commands";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { isAvailable, runCommand } from "@/features/shortcuts/registry";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { useCurrentSchema, useDatabases } from "@/features/sidebar/useSchema";
import { TAB_ICONS } from "@/features/tabs/tabIcons";
import { notify } from "@/lib/notify";
import { pickNotebookFile } from "@/lib/pickFile";
import { useBackupDialog } from "@/stores/backupDialog";
import { useBookmarks } from "@/stores/bookmarks";
import { useBrowserStore } from "@/stores/browser";
import { useCompareDialog } from "@/stores/compareDialog";
import { useGenerateDialog } from "@/stores/generateDialog";
import { useImportDialog } from "@/stores/importDialog";
import { useSessionStore } from "@/stores/session";
import { useShortcuts } from "@/stores/shortcuts";
import { tableTabId, tabTitle, useTabsStore } from "@/stores/tabs";

/** Something the search can find and do, other than opening an object or a column. */
export interface Entry extends Rankable {
  id: string;
  icon: LucideIcon;
  hint?: string;
  shortcut?: string;
  current?: boolean;
  /** It takes something away, or changes data right away. */
  warns?: boolean;
  /** Of the icon, for what has a color elsewhere too. */
  color?: string;
  /** Runs once the search is closed: it may open a window of its own. */
  run: () => void;
  /** Switches to this database instead: the search stays until that worked. */
  database?: string;
}

/** By the id of the command, or by the part in front of its dot. */
const COMMAND_ICONS: Readonly<Record<string, LucideIcon>> = {
  activity: ActivityIcon,
  backup: ArchiveIcon,
  import: FileInputIcon,
  diagram: WorkflowIcon,
  "search-everywhere": SearchIcon,
  notebook: NotebookTextIcon,
  "notebook-new": NotebookTextIcon,
  "notebook-open": NotebookTextIcon,
  roles: UsersIcon,
  disconnect: UnplugIcon,
  "clear-history": HistoryIcon,
  "about:structure": Table2Icon,
  "about:diagram": WorkflowIcon,
  "about:import": FileInputIcon,
  "about:compare": DiffIcon,
  "about:generate": SparklesIcon,
  "app.settings": Settings2Icon,
  "app.shortcuts": KeyboardIcon,
  "app.reload": RefreshCwIcon,
  "app.databases": DatabaseIcon,
  "app.newConnection": PlugIcon,
  "app.theme.system": SunMoonIcon,
  "app.theme.light": SunMoonIcon,
  "app.theme.dark": SunMoonIcon,
  "app.sidebar": PanelLeftIcon,
  "app.find": SearchIcon,
  "edit.find": SearchIcon,
  "edit.undoSave": Undo2Icon,
  "file.import": FileInputIcon,
  "file.export": FileOutputIcon,
  "file.backup": ArchiveIcon,
  "file.restore": ArchiveIcon,
  "table.filter": FilterIcon,
  "table.addRow": PlusIcon,
  "table.bookmark": BookmarkIcon,
  "editor.run": PlayIcon,
  "editor.runAll": PlayIcon,
  "grid.copy": CopyIcon,
  "tabs.new": PlusIcon,
  table: Table2Icon,
  structure: Table2Icon,
  query: SquareTerminalIcon,
  editor: SquareTerminalIcon,
  tabs: PanelTopIcon,
  view: ZoomInIcon,
};
const iconOf = (id: string): LucideIcon => {
  for (let part = id; part !== ""; part = part.slice(0, Math.max(0, part.lastIndexOf(".")))) {
    const icon = COMMAND_ICONS[part];
    if (icon) return icon;
  }
  return ZapIcon;
};

const WARNS = new Set([
  "clear-history",
  "edit.undoSave",
  "file.restore",
  "query.analyze",
  "query.rollback",
  "table.discard",
]);

/** What one is likely to look for in the tab in front. Only the ones that work there are listed. */
export const LIKELY = [
  "query.stop",
  "query.commit",
  "query.rollback",
  "table.save",
  "table.filter",
  "table.addRow",
  "table.mode",
  "structure.save",
  "editor.run",
  "query.save",
  "editor.format",
  "query.explain",
  "notebook.save",
].map((id) => `command:${id}`);

const command = (id: string, label: string, run: () => void): Entry => {
  const name = id.replace(/^command:/, "");
  return {
    id,
    kind: "command",
    icon: iconOf(name),
    label,
    run,
    ...(WARNS.has(name) ? { warns: true } : {}),
  };
};

const isTable = (kind: DbObject["kind"]) => kind === "table" || kind === "partitionedTable";

/** What can be done with the table whose name was typed. */
export function entriesAbout(object: DbObject): Entry[] {
  const { schema, name, kind } = object;
  const at = { schema, table: name };
  const relation = isTable(kind) || kind === "view" || kind === "materializedView";
  return [
    ...(relation
      ? [
          command("about:structure", `Show the structure of ${name}`, () => {
            useTableViews.getState().update(tableTabId(schema, name), { mode: "structure" });
            useTabsStore.getState().openTable({ schema, name, kind }, true);
          }),
        ]
      : []),
    ...(isTable(kind)
      ? [
          command("about:diagram", `Show ${name} in the diagram`, () =>
            showInDiagram(schema, name),
          ),
          command("about:import", `Import rows into ${name}…`, () =>
            useImportDialog.getState().open(at),
          ),
          command("about:compare", `Compare data of ${name}…`, () =>
            useCompareDialog.getState().open(at),
          ),
          command("about:generate", `Generate rows for ${name}…`, () =>
            useGenerateDialog.getState().open(at),
          ),
        ]
      : []),
  ];
}

/** Everything but the objects and columns of the database, in the order to list it. */
export function useEntries(connectionId: string): Entry[] {
  const databases = useDatabases(connectionId);
  const { schema: currentSchema, schemas } = useCurrentSchema(connectionId);
  const { data: connections = [] } = useConnections();
  const savedQueries = useSavedQueries(connectionId);
  const bookmarks = useBookmarks(connectionId);
  const overrides = useShortcuts((s) => s.overrides);
  const notebooks = useRecentNotebooks((s) => s.list);
  const tabs = useTabsStore((s) => s.tabs);
  const activeId = useTabsStore((s) => s.activeId);

  return [
    ...tabs
      .filter((tab) => tab.id !== activeId)
      .map((tab): Entry => ({
        id: `tab:${tab.id}`,
        kind: "tab",
        icon: tab.kind === "table" ? OBJECT_ICONS[tab.objectKind] : TAB_ICONS[tab.kind],
        ...(tab.kind === "table" ? { color: OBJECT_COLORS[tab.objectKind] } : {}),
        label: tabTitle(tab),
        run: () => useTabsStore.getState().activate(tab.id),
      })),
    ...bookmarks.map((bookmark): Entry => ({
      id: `bookmark:${bookmark.id}`,
      kind: "bookmark",
      icon: BookmarkIcon,
      label: bookmark.name,
      hint: bookmark.table,
      run: () => openBookmark(connectionId, bookmark),
    })),
    ...(savedQueries.data ?? []).map((query): Entry => ({
      id: `query:${query.id}`,
      kind: "query",
      icon: SquareTerminalIcon,
      color: "text-kind-query",
      label: query.name,
      ...(query.folder || query.description
        ? { hint: [query.folder, query.description].filter(Boolean).join(": ") }
        : {}),
      run: () => openSavedQuery(query),
    })),
    ...notebooks.map((recent): Entry => ({
      id: `notebook:${recent.path}`,
      kind: "notebook",
      icon: NotebookTextIcon,
      label: recent.title,
      run: () => void useTabsStore.getState().openNotebook(recent.path),
    })),
    command("activity", "Open activity (processes and locks)", () =>
      useTabsStore.getState().openActivity(),
    ),
    command("backup", "Back up or restore the database…", () =>
      useBackupDialog.getState().show("backup"),
    ),
    command("import", "Import a file as a new table…", () =>
      useImportDialog.getState().open({ schema: currentSchema ?? "public", table: null }),
    ),
    ...(currentSchema
      ? [
          command("diagram", `Show the diagram of ${currentSchema}`, () =>
            useTabsStore.getState().openDiagram(currentSchema),
          ),
          {
            ...command("search-everywhere", `Search everywhere in ${currentSchema}`, () =>
              openSearch(currentSchema),
            ),
            shortcut: shortcutLabel("search.everywhere", overrides),
          },
        ]
      : []),
    command("notebook-new", "New notebook", () => useTabsStore.getState().openNotebook(null)),
    command(
      "notebook-open",
      "Open notebook…",
      () =>
        void pickNotebookFile().then((path) => {
          if (path) useTabsStore.getState().openNotebook(path);
        }),
    ),
    command("roles", "Open roles and privileges", () => useTabsStore.getState().openRoles()),
    command("disconnect", "Disconnect", () => void useSessionStore.getState().disconnect()),
    command("clear-history", "Clear search history (recent tables, databases, commands)", () => {
      clearSearchHistory();
      notify("Search history cleared");
    }),
    // Every command with a key that is open right now (a table's "Save changes" only while a
    // table is in front), under the name and keys of the shortcuts window. (Search everywhere
    // has its own row above, named after the schema, and this search is open already.)
    ...COMMANDS.filter(
      (c) =>
        !c.hidden && c.id !== "search.everywhere" && c.id !== "app.commands" && isAvailable(c.id),
    ).map((c): Entry => ({
      ...command(`command:${c.id}`, c.title, () => void runCommand(c.id)),
      shortcut: shortcutLabel(c.id, overrides),
    })),
    ...SETTINGS_HERE.map((s): Entry => ({
      id: `setting:${s.id}`,
      kind: "setting",
      icon: Settings2Icon,
      label: s.label,
      hint: sectionLabel(s.section),
      run: () => openSetting(s.id),
    })),
    ...schemas.map((s): Entry => ({
      id: `schema:${s.name}`,
      kind: "schema",
      icon: FolderIcon,
      label: s.name,
      current: s.name === currentSchema,
      run: () => useBrowserStore.getState().setSchema(s.name),
    })),
    ...(databases.data ?? []).map((d): Entry => ({
      id: `database:${d.name}`,
      kind: "database",
      icon: DatabaseIcon,
      label: d.name,
      current: d.isCurrent,
      run: () => undefined,
      ...(d.isCurrent ? {} : { database: d.name }),
    })),
    ...connections
      .filter((c) => c.id !== connectionId)
      .map((c): Entry => ({
        id: `connection:${c.id}`,
        kind: "connection",
        icon: PlugIcon,
        label: c.name,
        hint: `${c.user}@${c.host}`,
        // It joins the others; what is open stays open.
        run: () => void useSessionStore.getState().connect(c),
      })),
  ];
}
