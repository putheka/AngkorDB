import { TableView } from "@/features/grid/TableView";
import { useTableView } from "@/features/grid/tableViews";
import { StructureView } from "@/features/structure/StructureView";
import { useShortcut } from "@/features/shortcuts/registry";
import { otherMode } from "@/features/structure/sections";
import type { TableTab } from "@/stores/tabs";

/** A table tab: its rows, or how it is built (the switch is in the toolbar). */
export function TableTabView({ connectionId, tab }: { connectionId: string; tab: TableTab }) {
  const { view, update } = useTableView(tab.id);
  const mode = view.mode;

  // Rows or structure. Its keys use ⌥, since ⇧⌘[ and ⇧⌘] cycle the tabs.
  useShortcut("table.mode", () => update({ mode: otherMode(mode) }));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        {mode === "data" ? (
          <TableView connectionId={connectionId} tab={tab} />
        ) : (
          <StructureView
            connectionId={connectionId}
            tab={tab}
            section={view.section}
            onSection={(section) => update({ section })}
          />
        )}
      </div>
    </div>
  );
}
