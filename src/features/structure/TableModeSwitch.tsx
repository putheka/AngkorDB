import { Segmented } from "@/components/Segmented";
import { useTableView } from "@/features/grid/tableViews";
import type { TableMode } from "@/features/structure/sections";

const MODES: { value: TableMode; label: string }[] = [
  { value: "data", label: "Data" },
  { value: "structure", label: "Structure" },
];

/** Data | Structure: the rows of a table, or how it is built. Sits in the toolbar. */
export function TableModeSwitch({ tabId }: { tabId: string }) {
  const { view, update } = useTableView(tabId);
  return (
    <Segmented
      // Another tab is not a change of this one: nothing slides.
      key={tabId}
      label="Table view"
      options={MODES}
      value={view.mode}
      onChange={(mode) => update({ mode })}
    />
  );
}
