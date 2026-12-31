import { XIcon } from "lucide-react";
import { Fragment, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { Splitter } from "@/components/Splitter";
import { Button } from "@/components/ui/button";
import { focusArea, workIsThere } from "@/features/focus/useFocusAreas";
import { OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { useHalves } from "@/features/tabs/halvesStore";
import { fits, HALF_GAP, HALF_MIN, halves, shareIn } from "@/features/tabs/split";
import { TAB_ICONS } from "@/features/tabs/tabIcons";
import { HalfFocus } from "@/lib/halfFocus";
import { cn } from "@/lib/utils";
import { tabTitle, useTabsStore, type Tab } from "@/stores/tabs";

/**
 * What is under the tab strip: the front tab, or two side by side (ANG-146). `show` draws a tab,
 * or what is there without one. A tab keeps its place in React by its id, so it keeps its scroll
 * and selection when a half opens or closes beside it.
 */
export function Halves({ show }: { show: (tab: Tab | undefined) => ReactNode }) {
  const tabs = useTabsStore((s) => s.tabs);
  const activeId = useTabsStore((s) => s.activeId);
  const split = useTabsStore((s) => s.split);
  const asked = useTabsStore((s) => s.share);
  const drop = useHalves((s) => s.drop);
  const room = useHalves((s) => s.fits);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const now = entry?.contentRect.width ?? 0;
      setWidth(now);
      useHalves.setState({ fits: fits(now) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The keyboard follows the half: opened by a key, or closed next to it, a half has the line on top
  // but not yet the focus. A new view needs a moment before there is something to focus.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const follow = () => {
      const now = document.activeElement;
      if (!now?.closest("[data-half=other]") || !element.contains(now)) return;
      if (workIsThere() || ++tries > 10) focusArea("content");
      else timer = setTimeout(follow, 100);
    };
    // After a click has put the focus where it was made.
    timer = setTimeout(follow, 50);
    return () => clearTimeout(timer);
  }, [activeId]);

  const both = halves({ activeId, split: room ? split : null });
  const two = both.right !== null;
  const shown = [both.left, ...(two ? [both.right] : [])];
  const forHalves = width - HALF_GAP;
  const share = shareIn(width, asked);

  return (
    <div ref={box} data-halves className="relative flex min-h-0 flex-1">
      {shown.map((id, i) => {
        const tab = tabs.find((t) => t.id === id);
        return (
          <Fragment key={id ?? ""}>
            {i === 1 && (
              <Splitter
                label="Resize the halves"
                size={Math.round(forHalves * share)}
                usual={Math.round(forHalves / 2)}
                min={HALF_MIN}
                max={() => forHalves - HALF_MIN}
                grows="right"
                onSize={(size) => useTabsStore.getState().setShare(size / forHalves)}
                className="relative shrink-0"
              />
            )}
            <Half
              tab={tab}
              focused={id === activeId}
              two={two}
              grow={!two ? 1 : i === 0 ? share : 1 - share}
            >
              {show(tab)}
            </Half>
          </Fragment>
        );
      })}
      {drop && (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-1 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/10",
            drop === "left" ? "left-0" : "right-0",
          )}
          style={{
            width: forHalves * (two ? (drop === "left" ? share : 1 - share) : 0.5),
          }}
        >
          <span className="rounded-md border bg-popover px-3 py-1.5 text-sm font-medium text-popover-foreground shadow-md">
            Open on the {drop}
          </span>
        </div>
      )}
    </div>
  );
}

function Half({
  tab,
  focused,
  two,
  grow,
  children,
}: {
  tab: Tab | undefined;
  focused: boolean;
  two: boolean;
  grow: number;
  children: ReactNode;
}) {
  const id = tab?.id;
  /** A press or the focus in this half, also in a panel or menu that belongs to it. */
  const take = () => {
    if (!focused && id !== undefined) useTabsStore.getState().activate(id);
  };
  return (
    <HalfFocus value={focused}>
      <section
        aria-label={two && tab ? tabTitle(tab) : undefined}
        data-half={two ? (focused ? "focused" : "other") : undefined}
        onPointerDownCapture={take}
        onFocusCapture={take}
        style={{ flex: `${grow} 1 0` }}
        className="flex min-h-0 min-w-0 flex-col"
      >
        {two && tab && <HalfHeader tab={tab} focused={focused} />}
        <div
          // Where the keyboard goes when it comes back to the content.
          {...(focused ? { "data-area-main": "" } : {})}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Suspense fallback={<div className="min-h-0 flex-1 panel rounded-t-none border-t-0" />}>
            {children}
          </Suspense>
        </div>
      </section>
    </HalfFocus>
  );
}

/** Which tab this half shows. The line on top is where the keyboard is. */
function HalfHeader({ tab, focused }: { tab: Tab; focused: boolean }) {
  const Icon = tab.kind === "table" ? OBJECT_ICONS[tab.objectKind] : TAB_ICONS[tab.kind];
  const title = tabTitle(tab);
  return (
    <header
      className={cn(
        "relative flex h-8 shrink-0 items-center gap-2 overflow-hidden rounded-t-xl border border-b-0 bg-background pr-1 pl-3 text-xs",
        focused ? "font-medium text-foreground" : "text-muted-foreground",
      )}
    >
      {focused && <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-primary" />}
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{title}</span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Close this half, keep the tab ${title}`}
        title="Close this half (the tab stays open)"
        className="ml-auto"
        onClick={() => useTabsStore.getState().closeHalf(tab.id)}
      >
        <XIcon />
      </Button>
    </header>
  );
}
