import { useQuery } from "@tanstack/react-query";
import { RotateCcwIcon } from "lucide-react";
import { useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  APPEARANCE_MODES,
  DEFAULT_APPEARANCE,
  DENSITIES,
  EDITOR_THEMES,
  GRID_FONT_SIZES,
  ZOOM_STEPS,
  type Accent,
  type AppearanceMode,
  type AppearancePrefs,
  type Density,
  type GridFont,
  type Tint,
} from "@/features/appearance/prefs";
import { toolsAdvice } from "@/features/backup/backupOptions";
import type { KeywordCase } from "@/features/query/format";
import {
  DEFAULT_PREFS,
  FONT_CHOICES,
  FONT_SIZES,
  TAB_SIZES,
  type EditorPrefs,
  type FontChoice,
} from "@/features/query/prefs";
import { settingOf, type SettingId } from "@/features/settings/catalog";
import {
  DATE_FORMATS,
  DEFAULT_GENERAL,
  NULL_DISPLAYS,
  PAGE_SIZES,
  TABLE_PAGING,
  SAFE_MODE_CHOICES,
  TIME_ZONES,
  type GeneralPrefs,
} from "@/features/settings/generalPrefs";
import { AskedFor } from "@/features/settings/askedFor";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { pickFolder } from "@/lib/pickFile";
import { cn } from "@/lib/utils";
import { words } from "@/lib/words";
import { useAppearance } from "@/stores/appearance";
import { readToolsDir, writeToolsDir } from "@/stores/backupDialog";
import { useEditorPrefs } from "@/stores/editorPrefs";
import { useGeneral } from "@/stores/general";

interface Option<T> {
  value: T;
  label: string;
}

const MODE_LABELS: Record<AppearanceMode, string> = {
  system: words("Match macOS"),
  light: "Light",
  dark: "Dark",
};
const ACCENT_LABELS: Record<Accent, string> = { app: "AngkorDB blue", macos: words("Match macOS") };
const TINT_LABELS: Record<Tint, string> = { off: "Off", soft: "Soft", full: "Full" };
const DENSITY_LABELS: Record<Density, string> = {
  compact: "Compact",
  normal: "Normal",
  comfortable: "Comfortable",
};
const GRID_FONT_LABELS: Record<GridFont, string> = {
  auto: "By value",
  system: "System",
  mono: "Monospace",
};
const KEYWORD_LABELS: Record<KeywordCase, string> = {
  upper: "UPPER CASE",
  lower: "lower case",
  preserve: "As typed",
};

const optionsOf = <K extends string>(record: Record<K, string>): Option<K>[] =>
  (Object.keys(record) as K[]).map((value) => ({ value, label: record[value] }));
const numbers = (values: readonly number[], label: (n: number) => string): Option<number>[] =>
  values.map((value) => ({ value, label: label(value) }));

/** A setting: what it is, a hint under it, and the control on the right. */
function Row({
  id,
  hint,
  onReset,
  children,
  below,
}: {
  id: SettingId;
  hint?: string;
  /** Left out while the setting is as it came. */
  onReset?: (() => void) | undefined;
  children: ReactNode;
  below?: ReactNode;
}) {
  const setting = settingOf(id);
  const askedFor = useContext(AskedFor);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (askedFor?.id !== id) return;
    row.current?.scrollIntoView({ block: "center" });
    row.current?.querySelector<HTMLElement>("[data-control] :is(select, input, button)")?.focus();
  }, [askedFor, id]);

  const text = hint ?? setting?.hint;
  return (
    <div
      ref={row}
      className={cn(
        "-mx-3 border-b px-3 py-2.5",
        askedFor?.id === id && "rounded-lg bg-primary/10",
      )}
    >
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex min-h-5 flex-wrap items-center gap-x-2 text-sm">
            {setting?.label}
            {/* Beside the name, where it takes no room from the hint: nothing moves. */}
            {onReset && (
              <Button
                type="button"
                variant="quiet"
                size="xs"
                aria-label={`Back to default: ${setting?.label ?? ""}`}
                className="-my-0.5 h-5 text-xs"
                onClick={onReset}
              >
                <RotateCcwIcon />
                Back to default
              </Button>
            )}
          </p>
          {text && <p className="text-xs text-muted-foreground">{text}</p>}
        </div>
        <div data-control className="flex shrink-0 items-center gap-2">
          {children}
        </div>
      </div>
      {below}
    </div>
  );
}

function ChoiceRow<T extends string | number>({
  id,
  value,
  standard,
  options,
  onChange,
}: {
  id: SettingId;
  value: T;
  standard: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <Row id={id} onReset={value === standard ? undefined : () => onChange(standard)}>
      <select
        aria-label={settingOf(id)?.label}
        className="h-8 max-w-72 rounded-lg border bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        value={String(value)}
        onChange={(e) => {
          const picked = options.find((o) => String(o.value) === e.target.value);
          if (picked) onChange(picked.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

function ToggleRow({
  id,
  value,
  standard,
  onChange,
}: {
  id: SettingId;
  value: boolean;
  standard: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Row id={id} onReset={value === standard ? undefined : () => onChange(standard)}>
      <input
        type="checkbox"
        aria-label={settingOf(id)?.label}
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
    </Row>
  );
}

/** Where a kind of settings is kept: how to read one, write one, and what it was to begin with. */
interface Kept<P> {
  prefix: "general" | "appearance" | "editor";
  use: <K extends keyof P>(key: K) => P[K];
  write: (patch: Partial<P>) => void;
  standard: P;
}

const GENERAL: Kept<GeneralPrefs> = {
  prefix: "general",
  use: (key) => useGeneral((s) => s[key]),
  write: (patch) => useGeneral.getState().set(patch),
  standard: DEFAULT_GENERAL,
};
const APPEARANCE: Kept<AppearancePrefs> = {
  prefix: "appearance",
  use: (key) => useAppearance((s) => s[key]),
  write: (patch) => useAppearance.getState().set(patch),
  standard: DEFAULT_APPEARANCE,
};
const EDITOR: Kept<EditorPrefs> = {
  prefix: "editor",
  use: (key) => useEditorPrefs((s) => s[key]),
  write: (patch) => useEditorPrefs.getState().set(patch),
  standard: DEFAULT_PREFS,
};

type KeysOf<P, T> = { [K in keyof P]: P[K] extends T ? K : never }[keyof P] & string;

/** The control of one kept setting: a list to pick from. */
function choice<P, K extends KeysOf<P, string | number>>(
  kept: Kept<P>,
  key: K,
  options: readonly Option<P[K] & (string | number)>[],
): ComponentType {
  return function Setting() {
    return (
      <ChoiceRow
        id={`${kept.prefix}.${key}` as SettingId}
        value={kept.use(key) as P[K] & (string | number)}
        standard={kept.standard[key] as P[K] & (string | number)}
        options={options}
        onChange={(value) => kept.write({ [key]: value } as Partial<P>)}
      />
    );
  };
}

/** The control of one kept setting: on or off. */
function toggle<P, K extends KeysOf<P, boolean>>(kept: Kept<P>, key: K): ComponentType {
  return function Setting() {
    return (
      <ToggleRow
        id={`${kept.prefix}.${key}` as SettingId}
        value={kept.use(key) === true}
        standard={kept.standard[key] === true}
        onChange={(value) => kept.write({ [key]: value } as Partial<P>)}
      />
    );
  };
}

/** Kept by the app itself, which reads it before there is a window. */
function RestoreOnLaunch() {
  const startup = useQuery({ queryKey: ["startup-state"], queryFn: () => commands.startupState() });
  const [picked, setPicked] = useState<boolean | null>(null);
  return (
    <ToggleRow
      id="restoreOnLaunch"
      value={picked ?? startup.data?.restoreOnLaunch ?? true}
      standard
      onChange={(value) => {
        setPicked(value);
        void commands.setRestoreOnLaunch(value);
      }}
    />
  );
}

function PgTools() {
  const [dir, setDir] = useState<string | null>(readToolsDir);
  const [error, setError] = useState<string | null>(null);
  const found = useQuery({
    queryKey: ["pg-tools", dir],
    queryFn: () => commands.detectPgTools(dir),
    staleTime: 60_000,
  });
  const tools = found.data ?? [];
  const lookIn = (folder: string | null) => {
    writeToolsDir(folder);
    setDir(folder);
    setError(null);
  };
  const choose = async () => {
    try {
      const chosen = await pickFolder("Folder with pg_dump and pg_restore");
      if (chosen) lookIn(chosen);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Row
      id="pgTools"
      hint={
        dir
          ? `Looking in ${dir} first.`
          : words("Found automatically: Homebrew, Postgres.app, the EDB installer, PATH.")
      }
      onReset={dir === null ? undefined : () => lookIn(null)}
      below={
        <div className="pt-2 text-xs">
          {error && (
            <p role="alert" className="pb-1 text-destructive">
              {error}
            </p>
          )}
          {found.isPending ? (
            <p className="text-muted-foreground">Looking…</p>
          ) : tools.length === 0 ? (
            <p className="text-warning">{toolsAdvice(tools, null).warning}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {tools.map((tool) => (
                <li key={tool.dir} className="flex gap-2">
                  <span className="shrink-0 font-medium whitespace-nowrap">
                    PostgreSQL {tool.major}
                  </span>
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-muted-foreground"
                    title={tool.dir}
                  >
                    {tool.dir}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{tool.source}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      }
    >
      <Button type="button" variant="outline" size="sm" onClick={() => void choose()}>
        Choose folder…
      </Button>
    </Row>
  );
}

const px = (n: number) => `${n} px`;

const CONTROLS: Record<SettingId, ComponentType> = {
  restoreOnLaunch: RestoreOnLaunch,
  pgTools: PgTools,
  "general.confirmOnQuit": toggle(GENERAL, "confirmOnQuit"),
  "general.checkForUpdates": toggle(GENERAL, "checkForUpdates"),
  "general.findLocalServers": toggle(GENERAL, "findLocalServers"),
  "general.shortcutHints": toggle(GENERAL, "shortcutHints"),
  "general.tablePaging": choice(GENERAL, "tablePaging", optionsOf(TABLE_PAGING)),
  "general.pageSize": choice(
    GENERAL,
    "pageSize",
    PAGE_SIZES.map((value) => ({ value, label: String(value) })),
  ),
  "general.nullDisplay": choice(GENERAL, "nullDisplay", optionsOf(NULL_DISPLAYS)),
  "general.dateFormat": choice(GENERAL, "dateFormat", optionsOf(DATE_FORMATS)),
  "general.timeZone": choice(GENERAL, "timeZone", optionsOf(TIME_ZONES)),
  "general.rawValues": toggle(GENERAL, "rawValues"),
  "general.defaultSafeMode": choice(GENERAL, "defaultSafeMode", optionsOf(SAFE_MODE_CHOICES)),
  "appearance.mode": choice(
    APPEARANCE,
    "mode",
    APPEARANCE_MODES.map((value) => ({ value, label: MODE_LABELS[value] })),
  ),
  "appearance.zoom": choice(
    APPEARANCE,
    "zoom",
    numbers(ZOOM_STEPS, (n) => `${Math.round(n * 100)}%`),
  ),
  "appearance.translucentSidebar": toggle(APPEARANCE, "translucentSidebar"),
  "appearance.accent": choice(APPEARANCE, "accent", optionsOf(ACCENT_LABELS)),
  "appearance.tint": choice(APPEARANCE, "tint", optionsOf(TINT_LABELS)),
  "appearance.density": choice(
    APPEARANCE,
    "density",
    DENSITIES.map((value) => ({ value, label: DENSITY_LABELS[value] })),
  ),
  "appearance.gridFont": choice(APPEARANCE, "gridFont", optionsOf(GRID_FONT_LABELS)),
  "appearance.gridFontSize": choice(APPEARANCE, "gridFontSize", numbers(GRID_FONT_SIZES, px)),
  "appearance.editorTheme": choice(APPEARANCE, "editorTheme", optionsOf(EDITOR_THEMES)),
  "editor.fontFamily": choice(
    EDITOR,
    "fontFamily",
    (Object.keys(FONT_CHOICES) as FontChoice[]).map((value) => ({
      value,
      label: FONT_CHOICES[value].label,
    })),
  ),
  "editor.fontSize": choice(EDITOR, "fontSize", numbers(FONT_SIZES, px)),
  "editor.tabSize": choice(
    EDITOR,
    "tabSize",
    numbers(TAB_SIZES, (n) => `${n} spaces`),
  ),
  "editor.lineNumbers": toggle(EDITOR, "lineNumbers"),
  "editor.wordWrap": toggle(EDITOR, "wordWrap"),
  "editor.vim": toggle(EDITOR, "vim"),
  "editor.keywordCase": choice(EDITOR, "keywordCase", optionsOf(KEYWORD_LABELS)),
};

/** A setting with its name and its control. */
export function SettingRow({ id }: { id: SettingId }) {
  const Control = CONTROLS[id];
  return <Control />;
}
