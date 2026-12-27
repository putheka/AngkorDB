import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A button's words while it can be working. Both take up room all the time, so the button keeps its
 * width when one replaces the other; only the one that applies is shown and read out.
 */
export function BusyLabel({
  busy,
  working,
  children,
}: {
  busy: boolean;
  /** What to say while busy: `Saving…`. */
  working: string;
  children: ReactNode;
}) {
  return (
    <span className="grid justify-items-center">
      <span className={cn("col-start-1 row-start-1", busy && "invisible")}>{children}</span>
      <span className={cn("col-start-1 row-start-1", !busy && "invisible")}>{working}</span>
    </span>
  );
}
