import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { RightPanel } from "@/components/layout/RightSlot";
import { Splitter } from "@/components/Splitter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DETAIL_DEFAULT, DETAIL_MAX, DETAIL_MIN, useLayoutStore } from "@/stores/layout";

/** Of the window: beside the rows, and floating over them. */
const MOST = 0.32;
const MOST_FLOATING = 0.85;

/**
 * The panel on the right of a table: a title bar with a close button, a drag handle on its left
 * edge, and whatever this table tab has to show in it (a row's fields, the table's info). One
 * width and one open/closed state for all of them.
 */
export function InspectorFrame({
  label,
  title,
  heading,
  badge,
  onClose,
  children,
}: {
  /** What a screen reader calls the panel. */
  label: string;
  title: string;
  /** In place of the title. */
  heading?: ReactNode;
  badge?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const width = useLayoutStore((s) => s.detailWidth);
  const narrow = useLayoutStore((s) => s.narrow);
  return (
    <RightPanel>
      <div
        style={{ width }}
        className={cn(
          "relative flex min-h-0 has-[[data-hides]]:opacity-50",
          narrow ? "max-w-full" : "max-w-[32vw] has-[[data-dragged]]:max-w-none",
        )}
      >
        <Splitter
          label="Resize details"
          size={width}
          usual={DETAIL_DEFAULT}
          min={DETAIL_MIN}
          max={() => Math.min(DETAIL_MAX, window.innerWidth * (narrow ? MOST_FLOATING : MOST))}
          grows="left"
          onSize={useLayoutStore.getState().setDetailWidth}
          onHide={onClose}
          className="absolute inset-y-0 -left-1 z-10"
        />
        <aside aria-label={label} className="flex min-w-0 flex-1 flex-col panel">
          <header className="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-3.5 text-sm">
            {heading ?? <span className="truncate font-semibold">{title}</span>}
            {badge}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Close ${label.toLowerCase()}`}
              className="ml-auto"
              onClick={onClose}
            >
              <XIcon />
            </Button>
          </header>
          {children}
        </aside>
      </div>
    </RightPanel>
  );
}
