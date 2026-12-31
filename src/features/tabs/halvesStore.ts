import { create } from "zustand";

import type { Side } from "@/features/tabs/split";
import { useTabsStore } from "@/stores/tabs";

interface HalvesState {
  /** There is room for two halves. Without it only the front tab is shown. */
  fits: boolean;
  /** Where the tab in hand would go if it were let go now. */
  drop: Side | null;
}

export const useHalves = create<HalvesState>()(() => ({ fits: false, drop: null }));

/** Is the tab in sight: in front, or in the other half? */
export function isShown(tabId: string): boolean {
  const { activeId, split } = useTabsStore.getState();
  return tabId === activeId || (useHalves.getState().fits && split?.other === tabId);
}
