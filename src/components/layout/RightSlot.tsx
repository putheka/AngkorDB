import { use, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { RightSlotContext } from "@/components/layout/rightSlotContext";
import { HalfFocus } from "@/lib/halfFocus";

/**
 * The place at the window's right edge where a tab's own panel floats (row details, table info,
 * query history): the full height of the window, beside the tab strip and not under it. With two
 * tabs side by side it is the one of the half with the focus; when that has none, the other stays,
 * so that going from half to half doesn't move them.
 */
export function RightPanel({ children }: { children: ReactNode }) {
  const slot = use(RightSlotContext);
  const focused = use(HalfFocus);
  return (
    slot &&
    createPortal(
      <div data-of-half={focused ? "focused" : "other"} className="contents">
        {children}
      </div>,
      slot,
    )
  );
}
