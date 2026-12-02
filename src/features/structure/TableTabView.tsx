import { TableView } from "@/features/grid/TableView";
import { useTableView } from "@/features/grid/tableViews";
import { StructureView } from "@/features/structure/StructureView";
import { useShortcut } from "@/features/shortcuts/registry";
import { otherMode } from "@/features/structure/sections";
import { TableModeSwitch } from "@/features/structure/TableModeSwitch";
import type { TableTab } from "@/stores/tabs";
import { Shortcut } from "@/features/shortcuts/Shortcut";

/** A table tab: its rows, or how it is built, with the switch at the bottom. */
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
      {/* In data mode the switch lives in the grid's own footer; here there is no footer. */}
      {mode === "structure" && (
        <div className="flex h-8 shrink-0 items-center gap-2 border-t px-2">
          <TableModeSwitch tabId={tab.id} />
          <span className="ml-auto text-[11px] text-muted-foreground">
            <Shortcut id="table.mode" /> switches
          </span>
        </div>
      )}
    </div>
  );
}
