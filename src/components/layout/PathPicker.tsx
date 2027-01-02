import { DatabaseIcon, FolderIcon, type LucideIcon } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";

import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { schemaRowKey } from "@/features/explorer/explorerRows";
import { useExplorer } from "@/features/explorer/explorerStore";
import { matchLabels } from "@/features/palette/items";
import { Highlighted } from "@/features/sidebar/Highlighted";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { isOpenable } from "@/features/sidebar/treeRows";
import { useDatabases, useObjects, useSchemas } from "@/features/sidebar/useSchema";
import { errorMessage } from "@/lib/errors";
import { useBrowserStore } from "@/stores/browser";
import { useTabsStore } from "@/stores/tabs";

export type PathLevel = "database" | "schema" | "object";

/** More lines than this are slow to draw, and nobody reads them: typing narrows. */
const SHOWN = 200;

interface Choice {
  name: string;
  icon: LucideIcon;
  color?: string;
  pick: () => void;
}

interface ListProps {
  /** What is searched, for the box: `12 tables in public`. */
  what: string;
  none: string;
  choices: Choice[];
  current: string | null;
  pending: boolean;
  error: unknown;
  /** Backspace in the empty box. */
  onBack?: () => void;
}

function ChoiceList({ what, none, choices, current, pending, error, onBack }: ListProps) {
  const [query, setQuery] = useState("");
  const found = useMemo(() => matchLabels(choices, (c) => c.name, query), [choices, query]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Backspace" || query !== "" || !onBack) return;
    e.preventDefault();
    onBack();
  };

  return (
    // The list is already matched, best first.
    <Command shouldFilter={false} defaultValue={current ?? undefined} label={what}>
      <CommandInput
        autoFocus
        value={query}
        onValueChange={setQuery}
        onKeyDown={onKeyDown}
        placeholder={pending ? "Loading…" : `Find in ${what}`}
        spellCheck={false}
      />
      <CommandList>
        {error ? (
          <p role="alert" className="px-2 py-5 text-center text-xs text-danger">
            {errorMessage(error)}
          </p>
        ) : found.length === 0 ? (
          <p className="px-2 py-5 text-center text-xs text-muted-foreground">
            {pending ? "Loading…" : query.trim() ? `Nothing matches “${query.trim()}”.` : none}
          </p>
        ) : (
          <CommandGroup>
            {found.slice(0, SHOWN).map(({ item, indices }) => (
              <CommandItem
                key={item.name}
                value={item.name}
                data-checked={item.name === current}
                onSelect={item.pick}
              >
                <item.icon className={item.color ?? "text-muted-foreground"} />
                <span className="min-w-0 flex-1 truncate" title={item.name}>
                  <Highlighted text={item.name} indices={indices} />
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {found.length > SHOWN && (
          <p className="px-2 pb-2 text-center text-xs text-muted-foreground">
            {found.length - SHOWN} more. Type to narrow the list.
          </p>
        )}
      </CommandList>
    </Command>
  );
}

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function Databases({
  connectionId,
  current,
  onPick,
}: {
  connectionId: string;
  current: string | null;
  onPick: (name: string) => void;
}) {
  const { data = [], isPending, error } = useDatabases(connectionId);
  return (
    <ChoiceList
      what={counted(data.length, "database")}
      none="There are no databases."
      choices={data.map(({ name }) => ({ name, icon: DatabaseIcon, pick: () => onPick(name) }))}
      current={current}
      pending={isPending}
      error={error}
    />
  );
}

function Schemas({
  connectionId,
  current,
  onPick,
}: {
  connectionId: string;
  current: string | null;
  onPick: (name: string) => void;
}) {
  const { data = [], isPending, error } = useSchemas(connectionId);
  return (
    <ChoiceList
      what={counted(data.length, "schema")}
      none="There are no schemas."
      choices={data.map(({ name }) => ({ name, icon: FolderIcon, pick: () => onPick(name) }))}
      current={current}
      pending={isPending}
      error={error}
    />
  );
}

function Objects({
  connectionId,
  schema,
  current,
  onPicked,
  onBack,
}: {
  connectionId: string;
  schema: string;
  current: string | null;
  onPicked: () => void;
  onBack?: () => void;
}) {
  const { data, isPending, error } = useObjects(connectionId, schema);
  const choices = useMemo(
    () =>
      (data ?? [])
        .filter((o) => isOpenable(o.kind))
        .map(({ name, kind }) => ({
          name,
          icon: OBJECT_ICONS[kind],
          color: OBJECT_COLORS[kind],
          pick: () => {
            useTabsStore.getState().openTable({ schema, name, kind }, true);
            onPicked();
          },
        })),
    [data, schema, onPicked],
  );
  return (
    <ChoiceList
      what={`${counted(choices.length, "table")} in ${schema}`}
      none={`There are no tables in ${schema} yet.`}
      choices={choices}
      current={current}
      pending={isPending}
      error={error}
      onBack={onBack}
    />
  );
}

/**
 * What is beside one part of the path: the other databases, schemas or tables. A schema is not a
 * place to stop, so picking one goes on to its tables in the same list; Backspace goes back.
 */
export function PathPicker({
  connectionId,
  level,
  schema,
  current,
  onDatabase,
  onClose,
}: {
  connectionId: string;
  level: PathLevel;
  schema: string | null;
  current: string | null;
  onDatabase: (name: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);

  if (level === "database") {
    return <Databases connectionId={connectionId} current={current} onPick={onDatabase} />;
  }
  if (level === "object" && schema) {
    return (
      <Objects connectionId={connectionId} schema={schema} current={current} onPicked={onClose} />
    );
  }
  if (picked) {
    return (
      <Objects
        connectionId={connectionId}
        schema={picked}
        current={null}
        onPicked={onClose}
        onBack={() => setPicked(null)}
      />
    );
  }
  return (
    <Schemas
      connectionId={connectionId}
      current={current}
      onPick={(name) => {
        // The explorer goes along.
        useExplorer.getState().setOpen(schemaRowKey(name), true);
        useBrowserStore.getState().setSchema(name);
        setPicked(name);
      }}
    />
  );
}
