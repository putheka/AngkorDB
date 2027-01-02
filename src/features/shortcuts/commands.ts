/**
 * Every command that has a keyboard shortcut (ANG-52): its name, where it works and its default
 * keys. The handlers are not here; the screen that does the work registers one while it is open
 * (`useShortcut`). Pure; no alias imports (unit-tested in Node).
 */
import { words } from "../../lib/words.ts";
import { WINDOWS } from "../../lib/platform.ts";

/**
 * Where a command works. A shortcut can be shared by commands of different scopes (⇧⌘F filters
 * a table, and formats the SQL in the editor); not by two commands that can be active at
 * the same time, and `app` is active with everything.
 */
export type Scope =
  "app" | "sidebar" | "table" | "structure" | "query" | "editor" | "notebook" | "compare";

export type Group =
  | "General"
  | "File"
  | "View"
  | "Tabs"
  | "Tables"
  | "Structure"
  | "Queries"
  | "SQL editor"
  | "Notebooks";

export interface CommandDef {
  id: string;
  title: string;
  group: Group;
  scope: Scope;
  /** Chords, as `formatChordId` writes them. */
  keys: readonly string[];
  /** The defaults on Windows, where `keys` needs ⌘ and ⌃ apart. */
  windows?: readonly string[];
  /** The native menu owns the key: it shows but can't be changed. */
  fixed?: boolean;
  /** Left out of the command palette (it only makes sense with the key). */
  hidden?: boolean;
}

const COPY_TITLES = {
  csv: "CSV",
  json: "JSON",
  markdown: "a Markdown table",
  insert: "INSERT statements",
  update: "UPDATE statements",
} as const;

const goto = (n: number): CommandDef => ({
  id: `tabs.goto.${n}`,
  title: n === 9 ? "Go to the last tab" : `Go to tab ${n}`,
  group: "Tabs",
  scope: "app",
  keys: [`Cmd+Digit${n}`],
  hidden: true,
});

const ALL: readonly CommandDef[] = [
  { id: "app.find", title: "Find a table", group: "General", scope: "app", keys: ["Cmd+KeyP"] },
  {
    id: "app.commands",
    title: "Search everything",
    group: "General",
    scope: "app",
    keys: ["Cmd+KeyK"],
  },
  {
    id: "app.databases",
    title: "Switch database",
    group: "General",
    scope: "app",
    keys: ["Cmd+KeyO"],
  },
  {
    id: "app.reload",
    title: "Reload schema and rows",
    group: "General",
    scope: "app",
    keys: ["Cmd+KeyR"],
  },
  {
    id: "app.sidebar",
    title: "Show or hide the explorer",
    group: "General",
    scope: "app",
    keys: ["Cmd+Digit0"],
  },
  {
    id: "app.nextArea",
    title: "Go to the next area: explorer, content, unsaved changes, details",
    group: "General",
    scope: "app",
    keys: ["F6"],
    hidden: true,
  },
  {
    id: "app.previousArea",
    title: "Go to the previous area",
    group: "General",
    scope: "app",
    keys: ["Shift+F6"],
    hidden: true,
  },
  {
    id: "app.settings",
    title: "Settings",
    group: "General",
    scope: "app",
    keys: ["Cmd+Comma"],
    // The menu bar's "Settings…" owns ⌘, in the app.
    fixed: true,
  },
  {
    id: "app.shortcuts",
    title: "Keyboard shortcuts",
    group: "General",
    scope: "app",
    keys: ["Shift+Cmd+Slash"],
  },

  // Only on Windows, which has no menu bar.
  {
    id: "app.menu",
    title: "Open the menu",
    group: "General",
    scope: "app",
    keys: [],
    windows: ["F10"],
    hidden: true,
  },
  {
    id: "app.checkUpdates",
    title: "Check for updates",
    group: "General",
    scope: "app",
    keys: [],
  },
  {
    id: "app.newConnection",
    title: "New connection",
    group: "File",
    scope: "app",
    keys: ["Cmd+KeyN"],
  },
  {
    id: "app.newWindow",
    title: "New window",
    group: "File",
    scope: "app",
    keys: ["Shift+Cmd+KeyN"],
  },
  { id: "file.import", title: "Import a file", group: "File", scope: "app", keys: [] },
  { id: "file.export", title: "Export", group: "File", scope: "app", keys: ["Shift+Cmd+KeyE"] },
  { id: "file.backup", title: "Back up the database", group: "File", scope: "app", keys: [] },
  { id: "file.restore", title: "Restore a backup", group: "File", scope: "app", keys: [] },
  { id: "edit.undoSave", title: "Undo the last save", group: "Tables", scope: "app", keys: [] },
  { id: "edit.find", title: "Find", group: "General", scope: "app", keys: ["Cmd+KeyF"] },
  {
    id: "search.everywhere",
    title: "Search everywhere in the schema",
    group: "General",
    scope: "app",
    // ⇧⌘F is "Format the SQL" in the editor, and an app command can't share a key with it.
    keys: ["Alt+Cmd+KeyF"],
  },
  ...(["csv", "json", "markdown", "insert", "update"] as const).map((format): CommandDef => ({
    id: `grid.copy.${format}`,
    title: `Copy rows as ${COPY_TITLES[format]}`,
    group: "Tables",
    scope: "table",
    keys: [],
  })),
  {
    id: "grid.columnMenu",
    title: "Open the column's menu",
    group: "Tables",
    scope: "table",
    keys: ["Alt+ArrowDown"],
    // The grid itself reads the key, with a cell selected.
    fixed: true,
    hidden: true,
  },
  {
    id: "table.export",
    title: "Export the table",
    group: "Tables",
    scope: "table",
    keys: [],
    hidden: true,
  },
  {
    id: "table.detail",
    title: "Show or hide the details panel",
    group: "Tables",
    scope: "table",
    keys: ["Alt+Cmd+KeyD"],
  },
  {
    id: "app.theme.system",
    title: words("Match macOS appearance"),
    group: "View",
    scope: "app",
    keys: [],
  },
  { id: "app.theme.light", title: "Light appearance", group: "View", scope: "app", keys: [] },
  { id: "app.theme.dark", title: "Dark appearance", group: "View", scope: "app", keys: [] },
  { id: "view.zoomIn", title: "Zoom in", group: "View", scope: "app", keys: ["Cmd+Equal"] },
  { id: "view.zoomOut", title: "Zoom out", group: "View", scope: "app", keys: ["Cmd+Minus"] },
  {
    id: "view.zoomReset",
    title: "Actual size",
    group: "View",
    scope: "app",
    keys: ["Alt+Cmd+Digit0"],
  },
  {
    id: "query.export",
    title: "Export the result",
    group: "Queries",
    scope: "query",
    keys: [],
    hidden: true,
  },
  {
    id: "query.explain",
    title: "Explain the statement",
    group: "Queries",
    scope: "query",
    keys: ["Cmd+KeyE"],
  },
  {
    id: "query.analyze",
    title: "Explain and run the statement",
    group: "Queries",
    scope: "query",
    keys: ["Alt+Cmd+KeyE"],
  },

  { id: "tabs.new", title: "New query tab", group: "Tabs", scope: "app", keys: ["Cmd+KeyT"] },
  {
    id: "tabs.close",
    title: "Close tab",
    group: "Tabs",
    scope: "app",
    keys: ["Cmd+KeyW"],
    fixed: true,
    hidden: true,
  },
  {
    id: "nav.back",
    title: "Go back",
    group: "Tabs",
    scope: "app",
    keys: ["Cmd+BracketLeft"],
  },
  {
    id: "nav.forward",
    title: "Go forward",
    group: "Tabs",
    scope: "app",
    keys: ["Cmd+BracketRight"],
  },
  {
    id: "tabs.next",
    title: "Next tab",
    group: "Tabs",
    scope: "app",
    keys: ["Shift+Cmd+BracketRight", "Ctrl+Tab"],
    windows: ["Cmd+Tab", "Shift+Cmd+BracketRight"],
  },
  {
    id: "tabs.previous",
    title: "Previous tab",
    group: "Tabs",
    scope: "app",
    keys: ["Shift+Cmd+BracketLeft", "Ctrl+Shift+Tab"],
    windows: ["Shift+Cmd+Tab", "Shift+Cmd+BracketLeft"],
  },
  {
    id: "tabs.split",
    title: "Two tabs side by side, or one",
    group: "Tabs",
    scope: "app",
    keys: ["Cmd+Backslash"],
  },
  {
    id: "tabs.otherHalf",
    title: "Go to the left or right half",
    group: "Tabs",
    scope: "app",
    keys: ["Alt+Cmd+ArrowLeft", "Alt+Cmd+ArrowRight"],
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(goto),

  { id: "table.save", title: "Save changes", group: "Tables", scope: "table", keys: ["Cmd+KeyS"] },
  {
    id: "table.preview",
    title: "Review changes",
    group: "Tables",
    scope: "table",
    keys: ["Shift+Cmd+KeyP"],
  },
  {
    id: "table.discard",
    title: "Discard changes",
    group: "Tables",
    scope: "table",
    keys: ["Shift+Cmd+Backspace"],
  },
  { id: "table.addRow", title: "Add a row", group: "Tables", scope: "table", keys: ["Cmd+KeyI"] },
  {
    id: "table.filter",
    title: "Filter rows",
    group: "Tables",
    scope: "table",
    keys: ["Shift+Cmd+KeyF"],
  },
  {
    id: "table.goToRow",
    title: "Go to a row by its number",
    group: "Tables",
    scope: "table",
    keys: ["Cmd+KeyL"],
  },
  // Not ⌘D: in the grid that copies the selected rows as new ones.
  {
    id: "table.bookmark",
    title: "Bookmark this filter, sort and columns",
    group: "Tables",
    scope: "table",
    keys: ["Shift+Cmd+KeyB"],
  },
  // ⌘F belongs to "Find", which asks the sidebar and the grid in turn.
  {
    id: "grid.find",
    title: "Find in the loaded rows",
    group: "Tables",
    scope: "app",
    keys: [],
    hidden: true,
  },
  {
    id: "grid.findNext",
    title: "Next match",
    group: "Tables",
    scope: "app",
    keys: ["Cmd+KeyG"],
  },
  {
    id: "grid.findPrevious",
    title: "Previous match",
    group: "Tables",
    scope: "app",
    keys: ["Shift+Cmd+KeyG"],
  },
  {
    id: "compare.next",
    title: "Next difference",
    group: "Tables",
    scope: "compare",
    keys: ["F7"],
  },
  {
    id: "compare.previous",
    title: "Previous difference",
    group: "Tables",
    scope: "compare",
    keys: ["Shift+F7"],
  },
  {
    id: "table.mode",
    title: "Switch between rows and structure",
    group: "Tables",
    scope: "table",
    keys: ["Alt+Cmd+BracketRight", "Alt+Cmd+BracketLeft"],
  },
  {
    id: "sidebar.filter",
    title: "Filter the explorer",
    group: "General",
    scope: "sidebar",
    keys: [],
    hidden: true,
  },

  {
    id: "structure.save",
    title: "Save the structure",
    group: "Structure",
    scope: "structure",
    keys: ["Cmd+KeyS"],
  },

  {
    id: "notebook.save",
    title: "Save the notebook",
    group: "Notebooks",
    scope: "notebook",
    keys: ["Cmd+KeyS"],
  },
  {
    id: "notebook.runCell",
    title: "Run the cell",
    group: "Notebooks",
    scope: "notebook",
    keys: ["Cmd+Enter"],
  },
  {
    id: "notebook.runFrom",
    title: "Run from this cell down",
    group: "Notebooks",
    scope: "notebook",
    keys: [],
  },
  {
    id: "notebook.runAll",
    title: "Run every cell",
    group: "Notebooks",
    scope: "notebook",
    keys: ["Shift+Cmd+Enter"],
  },
  {
    id: "notebook.addSql",
    title: "Add a SQL cell below",
    group: "Notebooks",
    scope: "notebook",
    keys: [],
  },
  {
    id: "notebook.addText",
    title: "Add a text cell below",
    group: "Notebooks",
    scope: "notebook",
    keys: [],
  },
  {
    id: "notebook.turnInto",
    title: "Turn the cell into text or SQL",
    group: "Notebooks",
    scope: "notebook",
    keys: [],
  },
  {
    id: "notebook.cellUp",
    title: "Move the cell up",
    group: "Notebooks",
    scope: "notebook",
    keys: ["Ctrl+Cmd+ArrowUp"],
    windows: ["Alt+Shift+Cmd+ArrowUp"],
  },
  {
    id: "notebook.cellDown",
    title: "Move the cell down",
    group: "Notebooks",
    scope: "notebook",
    keys: ["Ctrl+Cmd+ArrowDown"],
    windows: ["Alt+Shift+Cmd+ArrowDown"],
  },
  {
    id: "notebook.deleteCell",
    title: "Delete the cell",
    group: "Notebooks",
    scope: "notebook",
    keys: [],
  },
  {
    id: "query.save",
    title: "Save the query",
    group: "Queries",
    scope: "query",
    keys: ["Cmd+KeyS"],
  },
  {
    id: "query.saveAs",
    title: "Save the query as…",
    group: "Queries",
    scope: "query",
    keys: ["Shift+Cmd+KeyS"],
  },
  {
    id: "query.commit",
    title: "Commit the transaction",
    group: "Queries",
    scope: "query",
    keys: [],
  },
  {
    id: "query.rollback",
    title: "Roll back the transaction",
    group: "Queries",
    scope: "query",
    keys: [],
  },
  {
    id: "query.stop",
    title: "Stop the running query",
    group: "Queries",
    scope: "query",
    keys: ["Cmd+Period"],
  },

  {
    id: "editor.run",
    title: "Run the statement or selection",
    group: "SQL editor",
    scope: "editor",
    keys: ["Cmd+Enter"],
  },
  {
    id: "editor.runAll",
    title: "Run everything",
    group: "SQL editor",
    scope: "editor",
    keys: ["Shift+Cmd+Enter"],
  },
  {
    id: "editor.format",
    title: "Format the SQL",
    group: "SQL editor",
    scope: "editor",
    keys: ["Shift+Cmd+KeyF"],
  },
  {
    id: "editor.comment",
    title: "Comment or uncomment",
    group: "SQL editor",
    scope: "editor",
    keys: ["Cmd+Slash"],
  },
  {
    id: "editor.duplicateLine",
    title: "Copy the line down",
    group: "SQL editor",
    scope: "editor",
    keys: ["Shift+Cmd+KeyD"],
  },
  {
    id: "editor.selectNext",
    title: "Select the next occurrence",
    group: "SQL editor",
    scope: "editor",
    keys: ["Cmd+KeyD"],
  },
];

/** The commands with the default keys of a system. Without a menu bar (Windows) none is fixed. */
export const commandsFor = (windows: boolean): readonly CommandDef[] =>
  windows ? ALL.map((c) => ({ ...c, keys: c.windows ?? c.keys, fixed: false })) : ALL;

export const COMMANDS = commandsFor(WINDOWS);

export const GROUP_ORDER: readonly Group[] = [
  "General",
  "File",
  "View",
  "Tabs",
  "Tables",
  "Structure",
  "Queries",
  "SQL editor",
];

/**
 * Commands that stand for a few others and ask them in turn: "Find" filters the sidebar when the
 * focus is there, else it looks in the rows on screen; "Export" exports the table or the query in front. They are
 * available when one of them is.
 */
export const MEMBERS: Readonly<Record<string, readonly string[]>> = {
  "edit.find": ["sidebar.filter", "grid.find", "table.filter"],
  "file.export": ["table.export", "query.export"],
};

/**
 * The commands that have an item in the native menu bar (`src-tauri/src/menu.rs`; a test there
 * checks that the two lists are the same). The two whose keys the menu owns are left out of the
 * updates the page sends.
 */
export const MENU_COMMAND_IDS: readonly string[] = [
  "app.checkUpdates",
  "app.newWindow",
  "app.newConnection",
  "tabs.new",
  "app.commands",
  "app.find",
  "file.import",
  "file.export",
  "file.backup",
  "file.restore",
  "tabs.close",
  "grid.copy.csv",
  "grid.copy.json",
  "grid.copy.markdown",
  "grid.copy.insert",
  "grid.copy.update",
  "edit.undoSave",
  "edit.find",
  "app.sidebar",
  "table.mode",
  "table.detail",
  "app.theme.system",
  "app.theme.light",
  "app.theme.dark",
  "view.zoomIn",
  "view.zoomOut",
  "view.zoomReset",
  "editor.run",
  "editor.runAll",
  "query.stop",
  "query.explain",
  "query.analyze",
  "editor.format",
  "query.save",
  "query.saveAs",
  "nav.back",
  "nav.forward",
  "tabs.next",
  "tabs.previous",
  "tabs.split",
  "tabs.otherHalf",
  "app.shortcuts",
  "app.settings",
];

export const commandById = (id: string): CommandDef | undefined =>
  COMMANDS.find((c) => c.id === id);
