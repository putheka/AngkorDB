import { useTableView } from "@/features/grid/tableViews";
import type { TableMode } from "@/features/structure/sections";
import { cn } from "@/lib/utils";

const MODES: { id: TableMode; label: string }[] = [
  { id: "data", label: "Data" },
  { id: "structure", label: "Structure" },
];

/** Data | Structure: the rows of a table, or how it is built. Sits at the left of the bottom bar. */
export function TableModeSwitch({ tabId }: { tabId: string }) {
  const { view, update } = useTableView(tabId);
  return (
    <div
      role="tablist"
      aria-label="Table view"
      className="flex shrink-0 items-center rounded-md bg-muted/60 p-0.5"
    >
      {MODES.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={view.mode === id}
          onClick={() => update({ mode: id })}
          className={cn(
            "rounded px-2.5 py-0.5 text-xs",
            view.mode === id
              ? "bg-background font-medium shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
