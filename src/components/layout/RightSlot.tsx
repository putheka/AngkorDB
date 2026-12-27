import { use, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { RightSlotContext } from "@/components/layout/rightSlotContext";

/**
 * The place at the window's right edge where a tab's own panel floats (row details, table info,
 * query history): the full height of the window, beside the tab strip and not under it.
 */
export function RightPanel({ children }: { children: ReactNode }) {
  const slot = use(RightSlotContext);
  return slot && createPortal(children, slot);
}
