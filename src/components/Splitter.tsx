import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { followed, within } from "@/lib/splitter";
import { cn } from "@/lib/utils";

const STEP = 16;
const BIG_STEP = 48;

/**
 * The edge of a panel, to drag. Between the limits it stays under the pointer; past them it
 * gives way a little and springs back when let go. Double-click takes the usual size, the arrow
 * keys work too. The line shows only when the pointer or the focus is on it.
 */
export function Splitter({
  label,
  size,
  usual,
  min,
  max,
  grows,
  onSize,
  onHide,
  className,
}: {
  label: string;
  size: number;
  /** What a double-click goes back to. */
  usual: number;
  min: number;
  /** Asked when it matters: it can depend on the window. */
  max: () => number;
  /** The way to drag to make the panel larger. */
  grows: "right" | "left" | "down";
  onSize: (size: number) => void;
  /** The panel can be put away: dragging far below the smallest size does it. */
  onHide?: () => void;
  className?: string;
}) {
  const upright = grows !== "down";
  const drag = useRef<{ from: number; size: number; asked: number; kept: number } | null>(null);
  const [state, setState] = useState<"still" | "dragged" | "hides">("still");
  const at = (e: PointerEvent) => (upright ? e.clientX : e.clientY);
  const sign = grows === "left" ? -1 : 1;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection while dragging
    e.currentTarget.setPointerCapture(e.pointerId);
    // What is on the screen: the window may have less room than the size that was chosen.
    const now = within(size, min, max());
    drag.current = { from: at(e), size: now, asked: now, kept: size };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const asked = drag.current.size + sign * (at(e) - drag.current.from);
    if (asked === drag.current.asked) return;
    drag.current.asked = asked;
    const next = followed(asked, min, max());
    onSize(next.size);
    setState(onHide !== undefined && next.hide ? "hides" : "dragged");
  };
  const release = (apply: boolean) => {
    const last = drag.current;
    drag.current = null;
    setState("still");
    if (!last || state === "still") return;
    const gone = apply && onHide !== undefined && followed(last.asked, min, max()).hide;
    // Put away, it comes back with the size it had.
    onSize(gone || !apply ? last.kept : within(last.asked, min, max()));
    if (gone) onHide();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && drag.current) {
      e.preventDefault();
      release(false);
      return;
    }
    const step = sign * (e.shiftKey ? BIG_STEP : STEP);
    const now = within(size, min, max());
    const next = {
      [upright ? "ArrowLeft" : "ArrowUp"]: now - step,
      [upright ? "ArrowRight" : "ArrowDown"]: now + step,
      Home: min,
      End: max(),
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onSize(within(next, min, max()));
  };

  return (
    <div
      role="separator"
      aria-orientation={upright ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuetext={`${size} pixels`}
      // For the panel: while dragged it may be past its limit, and it fades when it would go.
      data-dragged={state === "still" ? undefined : ""}
      data-hides={state === "hides" ? "" : undefined}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => release(true)}
      onPointerCancel={() => release(false)}
      onDoubleClick={() => onSize(within(usual, min, max()))}
      onKeyDown={onKeyDown}
      className={cn(
        "group/edge touch-none outline-none",
        upright ? "w-2 cursor-col-resize" : "h-2 cursor-row-resize",
        className,
      )}
    >
      <span
        className={cn(
          "absolute rounded-full bg-transparent transition-colors group-hover/edge:bg-ring/50 group-focus-visible/edge:bg-ring group-active/edge:bg-ring",
          upright
            ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2"
            : "top-1/2 left-1/2 h-[3px] w-9 -translate-1/2",
        )}
      />
    </div>
  );
}
