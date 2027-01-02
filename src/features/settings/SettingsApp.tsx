import {
  KeyboardIcon,
  PaletteIcon,
  SearchIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
  TableIcon,
  TerminalIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";

import { AskedFor } from "@/features/settings/askedFor";
import {
  findSettings,
  readTarget,
  sectionLabel,
  SECTIONS,
  SETTINGS_HERE,
  type SectionId,
  type Setting,
  type SettingId,
} from "@/features/settings/catalog";
import { SettingRow } from "@/features/settings/controls";
import { TARGET_KEY } from "@/features/settings/openSetting";
import { GridSample, SqlSample } from "@/features/settings/Samples";
import { findCommands } from "@/features/shortcuts/bindings";
import { COMMANDS } from "@/features/shortcuts/commands";
import { ShortcutsPanel } from "@/features/shortcuts/ShortcutsDialog";
import { withMainKey } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useShortcuts } from "@/stores/shortcuts";

const ICONS: Record<SectionId, LucideIcon> = {
  general: SlidersHorizontalIcon,
  look: PaletteIcon,
  grid: TableIcon,
  editor: TerminalIcon,
  safety: ShieldIcon,
  shortcuts: KeyboardIcon,
};
/** What shows at once what a setting does. The look of the app needs none: this window has it. */
const SAMPLES: Partial<Record<SectionId, ComponentType>> = { grid: GridSample, editor: SqlSample };

/** The settings of one section that are to be shown, under what they change. */
function Settings({ section, settings }: { section: SectionId; settings: readonly Setting[] }) {
  const Sample = SAMPLES[section];
  return (
    <>
      {Sample && (
        <div className="sticky top-0 z-10 bg-background pt-1 pb-3">
          <Sample />
        </div>
      )}
      {settings.map(({ id }) => (
        <SettingRow key={id} id={id} />
      ))}
    </>
  );
}

/** Everything that fits what was typed, whichever section it is in. */
function Results({ query }: { query: string }) {
  const overrides = useShortcuts((s) => s.overrides);
  const found = findSettings(query);
  const keys = findCommands(COMMANDS, query, overrides).length;
  const total = found.length + keys;
  return (
    <>
      <h1 className="sr-only">Search results</h1>
      <p role="status" className="sr-only">
        {total === 1 ? "1 result" : `${total} results`}
      </p>
      {total === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No setting or shortcut has “{query.trim()}”.
        </p>
      )}
      {SECTIONS.map(({ id, label }) => {
        const settings = found.filter((s) => s.section === id);
        if (settings.length === 0) return null;
        return (
          <section key={id} aria-label={label} className="pb-6">
            <h2 className="pb-1 text-sm font-semibold">{label}</h2>
            <Settings section={id} settings={settings} />
          </section>
        );
      })}
      {keys > 0 && (
        <section aria-label="Shortcuts">
          <h2 className="pb-2 text-sm font-semibold">Shortcuts</h2>
          <ShortcutsPanel query={query} />
        </section>
      )}
    </>
  );
}

const takeTarget = () => readTarget(localStorage.getItem(TARGET_KEY));

/**
 * The settings window (⌘,): a search and the sections on the left, the settings of one on the
 * right. Everything is stored as soon as it is changed, and every window takes it in at once.
 */
export function SettingsApp() {
  const [query, setQuery] = useState("");
  const [start] = useState(takeTarget);
  const [section, setSection] = useState<SectionId>(start?.section ?? "general");
  const [asked, setAsked] = useState<{ id: SettingId } | null>(start?.id ? { id: start.id } : null);
  const search = useRef<HTMLInputElement>(null);

  const show = (next: SectionId, id: SettingId | null = null) => {
    setQuery("");
    setSection(next);
    setAsked(id ? { id } : null);
  };

  useEffect(() => {
    localStorage.removeItem(TARGET_KEY);
    // The app asks for a setting while this window is open.
    const onStorage = (event: StorageEvent) => {
      const target = event.key === TARGET_KEY ? readTarget(event.newValue) : null;
      if (!target) return;
      localStorage.removeItem(TARGET_KEY);
      show(target.section, target.id);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !withMainKey(event) || event.shiftKey) return;
      event.preventDefault();
      search.current?.select();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const searching = query.trim() !== "";
  return (
    <div className="flex h-full bg-background text-foreground">
      <nav
        aria-label="Settings sections"
        className="flex w-48 shrink-0 flex-col gap-0.5 border-r bg-sidebar p-2 pt-3"
      >
        <label className="mb-2 flex h-8 items-center gap-2 rounded-lg border bg-background px-2 text-muted-foreground focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <SearchIcon aria-hidden className="size-3.5 shrink-0" />
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Search"
            aria-label="Search settings"
            autoFocus={!start?.id}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
        {SECTIONS.map(({ id, label }) => {
          const Icon = ICONS[id];
          const current = !searching && id === section;
          return (
            <button
              key={id}
              type="button"
              aria-current={current ? "page" : undefined}
              onClick={() => show(id)}
              className={cn(
                "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                current ? "bg-sidebar-accent font-medium" : "hover:bg-sidebar-accent/60",
              )}
            >
              <Icon className="size-4 text-muted-foreground" />
              {label}
            </button>
          );
        })}
      </nav>
      <main className="min-w-0 flex-1 overflow-y-auto px-6 pt-5 pb-6">
        <AskedFor value={asked}>
          {searching ? (
            <Results query={query} />
          ) : (
            <>
              <h1 className="pb-2 text-xl font-semibold">{sectionLabel(section)}</h1>
              {section === "shortcuts" ? (
                <ShortcutsPanel query="" />
              ) : (
                <Settings
                  section={section}
                  settings={SETTINGS_HERE.filter((s) => s.section === section)}
                />
              )}
            </>
          )}
        </AskedFor>
      </main>
    </div>
  );
}
