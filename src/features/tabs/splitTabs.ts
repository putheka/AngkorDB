import { focusArea } from "@/features/focus/useFocusAreas";
import { useHalves } from "@/features/tabs/halvesStore";
import { besideSide, halves, neighbourOf, type Side } from "@/features/tabs/split";
import { shownNow, tableTabId, useTabsStore } from "@/stores/tabs";
import type { ObjectKind } from "@/bindings";

/**
 * Split: the front tab stays and another one comes beside it. For a table that is a query, to
 * write while looking at the rows. With two halves already: only the one with the focus stays.
 * `false`: there is no room.
 */
export function toggleSplit(): boolean {
  const { tabs, activeId, split, endSplit, newQuery, showBeside } = useTabsStore.getState();
  if (split) {
    endSplit();
    return true;
  }
  const front = tabs.find((t) => t.id === activeId);
  if (!front || !useHalves.getState().fits) return false;
  const before = shownNow();
  const beside =
    front.kind === "table"
      ? tabs.find((t) => t.kind === "query")?.id
      : neighbourOf(before.ids, front.id);
  if (!beside) newQuery();
  const id = beside ?? useTabsStore.getState().activeId;
  if (id) showBeside(id, "right", before);
  return true;
}

/** Move the focus to the other half, or to the one at `side`. `false`: it is there, or nowhere. */
export function focusHalf(side?: Side): boolean {
  const { activeId, split, activate } = useTabsStore.getState();
  if (!split || !useHalves.getState().fits) return false;
  const target = side ? halves({ activeId, split })[side] : split.other;
  if (target === null) return false;
  activate(target);
  // Once the half knows that it has it.
  requestAnimationFrame(() => focusArea("content"));
  return true;
}

/** Open a table in the half without the focus. */
export function openTableBeside(object: { schema: string; name: string; kind: ObjectKind }) {
  const before = shownNow();
  const { openTable, showBeside } = useTabsStore.getState();
  openTable(object, true);
  showBeside(tableTabId(object.schema, object.name), besideSide(before), before);
}
