/**
 * Every setting of the app, once: where it is, what it is called, and the other words people look
 * for it with. The settings window, its search and ⌘K all read this list. Pure; no alias imports
 * (unit-tested in Node).
 */
import { WINDOWS } from "../../lib/platform.ts";
import { words } from "../../lib/words.ts";
import { keyText } from "../shortcuts/keys.ts";

export const SECTIONS = [
  { id: "general", label: "General" },
  { id: "look", label: "Look" },
  { id: "grid", label: "Grid" },
  { id: "editor", label: "Editor" },
  { id: "safety", label: "Safety" },
  { id: "shortcuts", label: "Shortcuts" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];

interface Entry {
  /** `store.key` for the ones kept in a store; a test holds this list against the stores. */
  id: string;
  /** Clear on its own: ⌘K shows it without its section. */
  section: SectionId;
  label: string;
  hint?: string;
  /** What else it may be looked for with, the names of its choices included. */
  words: string;
}

export const SETTINGS = [
  {
    id: "restoreOnLaunch",
    section: "general",
    label: "Open the last connection when AngkorDB starts",
    hint: "With its tabs and the text of its queries. Off: start at the connections list.",
    words: "launch startup restore session reopen tabs",
  },
  {
    id: "general.confirmOnQuit",
    section: "general",
    label: "Ask before quitting",
    hint: "Even when nothing is unsaved.",
    words: "confirm exit close",
  },
  {
    id: "general.checkForUpdates",
    section: "general",
    label: "Check for updates",
    hint: words(
      "Looks for a new version a few seconds after the app starts. AngkorDB ▸ Check for Updates does it any time.",
    ),
    words: "version upgrade automatic network internet",
  },
  {
    id: "general.findLocalServers",
    section: "general",
    label: words("Look for servers on this Mac"),
    hint: "On the start screen, at the usual ports of PostgreSQL. Never signs in, and never looks at other computers.",
    words: "local localhost docker homebrew postgres port 5432 find discover",
  },
  {
    id: "general.shortcutHints",
    section: "general",
    label: keyText("Hold ⌘ to see shortcuts"),
    hint: "Held on its own for a moment, it shows the keys of what works on this screen.",
    words: "keyboard keys command labels hints help",
  },
  {
    id: "pgTools",
    section: "general",
    label: "pg_dump and pg_restore",
    words: "backup restore tools folder path binaries homebrew postgres.app",
  },
  {
    id: "appearance.mode",
    section: "look",
    label: "Appearance",
    hint: words("Match macOS follows it as it changes, with no restart."),
    words: "dark light theme night day color colour mode system match macos",
  },
  {
    id: "appearance.accent",
    section: "look",
    label: "Accent color",
    hint: words(
      "Of buttons, links and what is selected. Match macOS takes its hue, not its brightness, so text stays readable.",
    ),
    words: "accent colour blue macos system highlight theme",
  },
  {
    id: "appearance.tint",
    section: "look",
    label: "Color of the environment",
    hint: "Tints the space between the panels: green for local, yellow for staging, red for production.",
    words: "colour canvas background tint off soft full production staging local connection",
  },
  {
    id: "appearance.density",
    section: "look",
    label: "Density",
    hint: "How tall rows, buttons and fields are, everywhere.",
    words: "row height spacing compact normal comfortable table explorer controls size",
  },
  {
    id: "appearance.zoom",
    section: "look",
    label: "Zoom",
    hint: "How large everything is drawn, in every window.",
    words: "size bigger smaller larger scale text",
  },
  {
    id: "appearance.translucentSidebar",
    section: "look",
    label: "Translucent window",
    hint: "Lets the desktop show between the panels.",
    words: "transparent transparency blur vibrancy glass background sidebar",
  },
  {
    id: "appearance.gridFont",
    section: "grid",
    label: "Grid font",
    hint: "By value: text in the system font, numbers and dates in monospace.",
    words: "typeface monospace system by value table",
  },
  {
    id: "appearance.gridFontSize",
    section: "grid",
    label: "Grid font size",
    words: "text bigger smaller px table",
  },
  {
    id: "general.tablePaging",
    section: "grid",
    label: "Rows of a table",
    hint: "Scrolling reads the next rows as you get to them.",
    words: "pages infinite scroll paging table",
  },
  {
    id: "general.pageSize",
    section: "grid",
    label: "Rows per page",
    hint: "When tables are shown page by page. Each table can change it.",
    words: "limit page size 100 500 1000 table",
  },
  {
    id: "general.nullDisplay",
    section: "grid",
    label: "NULL values",
    hint: "Always grey and italic, so it is never mistaken for text.",
    words: "empty blank dash missing display",
  },
  {
    id: "general.dateFormat",
    section: "grid",
    label: "Dates and times",
    hint: "Only how they are shown: copying and editing keep the value.",
    words: "date format iso 8601 timestamp locale",
  },
  {
    id: "general.timeZone",
    section: "grid",
    label: "Time zone",
    hint: "For timestamp with time zone. A timestamp without one is never moved.",
    words: "utc timezone timestamptz local clock",
  },
  {
    id: "general.rawValues",
    section: "grid",
    label: "Raw values",
    hint: "Show every cell as the database sends it: no chips, summaries or marks.",
    words: "plain chips badges colors status",
  },
  {
    id: "editor.fontFamily",
    section: "editor",
    label: "Editor font",
    words: "typeface sf mono menlo monaco courier sql",
  },
  {
    id: "editor.fontSize",
    section: "editor",
    label: "Editor font size",
    words: "text bigger smaller px sql",
  },
  {
    id: "appearance.editorTheme",
    section: "editor",
    label: "SQL colors",
    hint: "Also used where SQL is shown outside the editor.",
    words: "theme syntax highlighting colour ocean warm monochrome",
  },
  {
    id: "editor.tabSize",
    section: "editor",
    label: "Tab size",
    words: "indent indentation spaces 2 4 8",
  },
  {
    id: "editor.lineNumbers",
    section: "editor",
    label: "Line numbers",
    words: "gutter margin",
  },
  {
    id: "editor.wordWrap",
    section: "editor",
    label: "Word wrap",
    words: "long lines break soft",
  },
  {
    id: "editor.vim",
    section: "editor",
    label: "Vim keys",
    words: "vi modal keyboard normal insert mode",
  },
  {
    id: "editor.keywordCase",
    section: "editor",
    label: "Keywords when formatting",
    hint: "What Format SQL writes SELECT and the like in.",
    words: "upper lower case uppercase lowercase as typed format beautify select",
  },
  {
    id: "general.defaultSafeMode",
    section: "safety",
    label: "Safe mode of a new connection",
    hint: words(
      "What a connection starts with. Each connection keeps its own. Touch ID asks for Touch ID or your Mac password.",
    ),
    words: "read-only readonly confirm touch id protect production security password writes",
  },
] as const satisfies readonly Entry[];

/** Windows has no blur behind the window to let through. */
const ONLY_ON_MAC: readonly string[] = ["appearance.translucentSidebar"];

/** The settings this system has. */
export const SETTINGS_HERE = SETTINGS.filter((s) => !WINDOWS || !ONLY_ON_MAC.includes(s.id));

export type SettingId = (typeof SETTINGS)[number]["id"];
export type Setting = Entry & { id: SettingId };

export const settingOf = (id: SettingId): Setting | undefined => SETTINGS.find((s) => s.id === id);

export const sectionLabel = (id: SectionId): string =>
  SECTIONS.find((s) => s.id === id)?.label ?? "";

/** Settings that have every word of `query` in their name, section, hint or other words. */
export function findSettings(query: string): Setting[] {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return [];
  return SETTINGS_HERE.filter((setting: Setting) => {
    const text = [setting.label, sectionLabel(setting.section), setting.hint, setting.words]
      .join(" ")
      .toLowerCase();
    return wanted.every((word) => hasWord(text, word));
  });
}

/** `word` begins one of the words of `text`: "ark" is not in "dark", nor "light" in "highlight". */
function hasWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[a-z0-9]/.test(text.charAt(at - 1))) return true;
  }
  return false;
}

/** What the settings window is asked to show: a setting, or a section. */
export type Target = SettingId | SectionId;

export function readTarget(
  value: string | null,
): { section: SectionId; id: SettingId | null } | null {
  const setting: Setting | undefined = SETTINGS.find((s) => s.id === value);
  if (setting) return { section: setting.section, id: setting.id };
  const section = SECTIONS.find((s) => s.id === value);
  return section ? { section: section.id, id: null } : null;
}
