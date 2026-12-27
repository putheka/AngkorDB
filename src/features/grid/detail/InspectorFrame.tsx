import { XIcon } from "lucide-react";
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { RightPanel } from "@/components/layout/RightSlot";
import { Button } from "@/components/ui/button";
import { DETAIL_MAX, DETAIL_MIN, useLayoutStore } from "@/stores/layout";

const STEP = 16;

/** The drag handle on the panel's left edge. Arrow keys work too; double-click resets. */
function Resizer() {
  const width = useLayoutStore((s) => s.detailWidth);
  const setWidth = useLayoutStore((s) => s.setDetailWidth);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = {
      ArrowLeft: width + STEP,
      ArrowRight: width - STEP,
      Home: DETAIL_MIN,
      End: DETAIL_MAX,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setWidth(next);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize details"
      aria-valuenow={width}
      aria-valuemin={DETAIL_MIN}
      aria-valuemax={DETAIL_MAX}
      tabIndex={0}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { startX: e.clientX, startWidth: width };
      }}
      onPointerMove={(e) => {
        if (drag.current) setWidth(drag.current.startWidth - (e.clientX - drag.current.startX));
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={onKeyDown}
      className="group absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none"
    >
      <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-transparent transition-colors group-hover:bg-ring/40 group-focus-visible:bg-ring group-active:bg-ring" />
    </div>
  );
}

/**
 * The panel on the right of a table: a title bar with a close button, a drag handle on its left
 * edge, and whatever this table tab has to show in it (a row's fields, the table's info). One
 * width and one open/closed state for all of them.
 */
export function InspectorFrame({
  label,
  title,
  badge,
  onClose,
  children,
}: {
  /** What a screen reader calls the panel. */
  label: string;
  title: string;
  badge?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const width = useLayoutStore((s) => s.detailWidth);
  const narrow = useLayoutStore((s) => s.narrow);
  return (
    <RightPanel>
      <div
        style={{ width: narrow ? width : `min(${width}px, 32vw)` }}
        className="relative flex min-h-0 max-w-full"
      >
        <Resizer />
        <aside aria-label={label} className="flex min-w-0 flex-1 flex-col panel">
          <header className="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-3.5 text-sm">
            <span className="truncate font-semibold">{title}</span>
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
