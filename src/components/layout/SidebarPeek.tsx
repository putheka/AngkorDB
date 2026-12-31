import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { useLayoutStore } from "@/stores/layout";
import { useTabsStore } from "@/stores/tabs";

const Sidebar = lazy(() =>
  import("@/components/layout/Sidebar").then((m) => ({ default: m.Sidebar })),
);

/** Resting on the edge this long asks for the explorer; crossing it does not. */
const REST_MS = 120;
/** Past the window's edge by accident: this long to come back. */
const BACK_MS = 300;

/** After the slide of 200 ms. Its own end is not told when it was turned around at the start. */
const GONE_MS = 260;

/** Something opened from the explorer belongs to it, wherever the pointer is. */
const somethingOpen = () =>
  document.querySelector("[role=menu], [role=dialog], [role=alertdialog]") !== null;

/**
 * The hidden explorer, over the tabs for as long as the pointer is on it (ANG-151). Resting on the
 * left edge of the window brings it; leaving it, or opening something, sends it away. It can turn
 * around halfway: the slide is a transition, and the panel is there until that is over.
 */
export function SidebarPeek() {
  const peeking = useLayoutStore((s) => s.peeking);
  const setPeeking = useLayoutStore((s) => s.setPeeking);
  const [there, setThere] = useState(false);
  if (peeking && !there) setThere(true);
  const panel = useRef<HTMLDivElement>(null);
  const rest = useRef(0);
  useEffect(() => () => clearTimeout(rest.current), []);

  useEffect(() => {
    if (peeking || !there) return;
    const timer = setTimeout(() => setThere(false), GONE_MS);
    return () => clearTimeout(timer);
  }, [peeking, there]);

  // A tab comes to the front: something was picked.
  const activeId = useTabsStore((s) => s.activeId);
  useEffect(() => setPeeking(false), [activeId, setPeeking]);

  useEffect(() => {
    if (!peeking) return;
    let gone = 0;
    const onMove = (e: PointerEvent) => {
      clearTimeout(gone);
      const at = panel.current?.getBoundingClientRect();
      // Its edge or a row can be dragged outside of it.
      if (!at || e.buttons !== 0 || somethingOpen()) return;
      if (e.clientX > at.right || e.clientY < at.top || e.clientY > at.bottom) setPeeking(false);
    };
    const onLeaveWindow = () => {
      clearTimeout(gone);
      gone = window.setTimeout(() => {
        if (!somethingOpen()) setPeeking(false);
      }, BACK_MS);
    };
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeaveWindow);
    return () => {
      clearTimeout(gone);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeaveWindow);
    };
  }, [peeking, setPeeking]);

  return (
    <>
      <div
        aria-hidden
        data-peek-edge
        className="absolute inset-y-0 left-0 z-20 w-2"
        onPointerEnter={(e) => {
          clearTimeout(rest.current);
          if (e.buttons === 0) rest.current = window.setTimeout(() => setPeeking(true), REST_MS);
        }}
        onPointerLeave={() => clearTimeout(rest.current)}
      />
      {there && (
        <Suspense fallback={null}>
          <div
            ref={panel}
            data-gone={peeking ? undefined : ""}
            inert={!peeking}
            className="absolute inset-y-0 left-2 z-30 flex peek"
          >
            <Sidebar peek />
          </div>
        </Suspense>
      )}
    </>
  );
}
