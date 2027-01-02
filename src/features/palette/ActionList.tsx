import { XIcon } from "lucide-react";
import { useState } from "react";

import type { DbObject } from "@/bindings";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import type { ObjectActionId, ObjectActionItem } from "@/features/objects/objectActions";
import { keyText } from "@/features/shortcuts/keys";
import { cn } from "@/lib/utils";

/** The keys that do it from the results, without coming here. */
const KEYS: Partial<Record<ObjectActionId, string>> = {
  open: "↵",
  structure: keyText("⌥↵"),
  query: keyText("⌘↵"),
};

/** What can be done with the chosen result (Tab). ← goes back to the results. */
export function ActionList({
  object,
  actions,
  onRun,
  onBack,
}: {
  object: DbObject;
  actions: ObjectActionItem[];
  onRun: (id: ObjectActionId) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/);
  const shown = actions.filter((a) => words.every((w) => a.label.toLowerCase().includes(w)));
  const group = (below: boolean) => shown.filter((a) => a.below === below);
  return (
    <Command shouldFilter={false} loop>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        onKeyDown={(e) => {
          const start = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0;
          const back =
            (e.key === "ArrowLeft" && start) ||
            (e.key === "Backspace" && query === "") ||
            (e.key === "Tab" && e.shiftKey);
          if (!back) return;
          e.preventDefault();
          onBack();
        }}
        placeholder={`What to do with ${object.name}?`}
        autoFocus
        before={
          <button
            type="button"
            aria-label="Back to the results"
            onClick={onBack}
            className="flex h-5 max-w-48 items-center gap-1 rounded bg-primary/20 pr-1 pl-1.5 text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="truncate">{object.name}</span>
            <XIcon aria-hidden className="size-3 shrink-0" />
          </button>
        }
      />
      <CommandList className="max-h-[min(24rem,calc(100vh-8rem))]">
        {shown.length === 0 && <CommandEmpty>Nothing matches.</CommandEmpty>}
        {[false, true].map(
          (below) =>
            group(below).length > 0 && (
              <CommandGroup
                key={String(below)}
                className={cn(below && group(false).length > 0 && "border-t")}
              >
                {group(below).map(({ id, label, destructive }) => (
                  <CommandItem
                    key={id}
                    value={id}
                    onSelect={() => onRun(id)}
                    variant={destructive ? "destructive" : "default"}
                  >
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {KEYS[id] && <CommandShortcut>{KEYS[id]}</CommandShortcut>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ),
        )}
      </CommandList>
      <div className="flex items-center gap-3 border-t px-3 py-1.5 text-2xs text-muted-foreground">
        <span>↵ do it</span>
        <span>← back</span>
      </div>
    </Command>
  );
}
