import { Loader2Icon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent, type WheelEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsDirty } from "@/features/grid/editing/unsaved";
import { useQueryViews } from "@/features/query/queryViews";
import { useRunsFor } from "@/features/query/runs";
import { holdsTransaction } from "@/features/query/transaction";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { TAB_ICONS } from "@/features/tabs/tabIcons";
import {
  closeAllTabs,
  closeOtherTabs,
  closeTab,
  closeTabsToTheRight,
} from "@/features/tabs/closeTabs";
import { useHalves } from "@/features/tabs/halvesStore";
import { placeBeside, shareIn, type Shown, type Side } from "@/features/tabs/split";
import { qualifiedName } from "@/lib/sql";
import { useSortable } from "@/lib/useSortable";
import { cn } from "@/lib/utils";
import { shownNow, tabTitle, useTabsStore, type Tab } from "@/stores/tabs";
import { Shortcut } from "@/features/shortcuts/Shortcut";

/** A query that is over by then doesn't make its tab flicker. */
const SHOW_RUNNING_MS = 400;

/** The open tables and queries. Press to switch, drag to reorder, double-click to keep. */
export function TabBar() {
  const tabs = useTabsStore((s) => s.tabs);
  const activeId = useTabsStore((s) => s.activeId);
  const besideId = useTabsStore((s) => s.split?.other);
  const barRef = useRef<HTMLDivElement>(null);
  /** What was shown when a tab was pressed: the press itself brings it forward. */
  const pressedOn = useRef<Shown | null>(null);

  // Keep the front tab visible when there are more tabs than fit, also when the strip gets
  // narrower (a panel opens, the window shrinks).
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const show = () =>
      bar
        .querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    show();
    const observer = new ResizeObserver(show);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [activeId, tabs.length]);

  const sortable = useSortable(barRef, {
    axis: "x",
    onMove: (id, to) => useTabsStore.getState().move(id, to),
    // Down into the left or right half of what is under the strip.
    away: {
      onMove: (id, point) => {
        const drop = point && sideAt(pressedOn.current ?? shownNow(), id, point);
        if (useHalves.getState().drop !== drop) useHalves.setState({ drop });
      },
      onDrop: (id, point) => {
        const before = pressedOn.current ?? shownNow();
        const side = sideAt(before, id, point);
        if (side) useTabsStore.getState().showBeside(id, side, before);
        return side !== null;
      },
    },
  });

  // A mouse wheel only scrolls vertically; let it scroll the tabs sideways.
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && barRef.current) {
      barRef.current.scrollLeft += e.deltaY;
    }
  };

  // One stop for the Tab key; from there the arrows change tabs and Delete closes one.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const { tabs: current, activeId: front, activate } = useTabsStore.getState();
    const at = current.findIndex((t) => t.id === front);
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: current.length - 1 }[e.key];
    if (next !== undefined) {
      const tab = current[next];
      if (tab) activate(tab.id);
    } else if ((e.key === "Delete" || e.key === "Backspace") && front) void closeTab(front);
    else return;
    e.preventDefault();
    requestAnimationFrame(() =>
      barRef.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus(),
    );
  };

  return (
    <nav className="flex h-11 shrink-0 items-center gap-1 border-b px-1.5 text-[13px]">
      <div
        ref={barRef}
        role="tablist"
        aria-label="Open tabs"
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        {...sortable}
        onPointerDownCapture={() => {
          pressedOn.current = shownNow();
        }}
        className="flex min-w-0 [scrollbar-width:none] items-center gap-1 overflow-x-auto"
      >
        {tabs.length === 0 && (
          <span className="self-center px-3 text-muted-foreground">No tabs</span>
        )}
        {tabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            beside={tab.id === besideId}
          />
        ))}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="New query tab"
            data-shortcut="tabs.new"
            onClick={() => useTabsStore.getState().newQuery()}
          >
            <PlusIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          New query tab (<Shortcut id="tabs.new" />)
        </TooltipContent>
      </Tooltip>
    </nav>
  );
}

/** The half under the pointer, if this tab can go there. */
function sideAt(before: Shown, id: string, point: { x: number; y: number }): Side | null {
  const area = document.querySelector("[data-halves]")?.getBoundingClientRect();
  if (!area || !useHalves.getState().fits) return null;
  if (point.y < area.top || point.y > area.bottom || point.x < area.left || point.x > area.right) {
    return null;
  }
  // With two halves already, they are not always equal.
  const { split, share } = useTabsStore.getState();
  const side =
    point.x < area.left + area.width * (split ? shareIn(area.width, share) : 0.5)
      ? "left"
      : "right";
  return placeBeside(before, id, side) ? side : null;
}

function TabItem({
  tab,
  active,
  beside,
}: {
  tab: Tab;
  active: boolean;
  /** It is in the half without the focus. */
  beside: boolean;
}) {
  // Actions never change; the position and count do, and the menu's disabled items depend on them.
  const { pin, move, activate } = useTabsStore.getState();
  const dirty = useIsDirty(tab.id);
  // A transaction left open holds locks, so it shows on the tab even when the tab is behind.
  const transaction = useQueryViews((s) => s.views[tab.id]?.transaction ?? "idle");
  const inTransaction = tab.kind === "query" && holdsTransaction(transaction);
  const running = useRunsFor(
    useQueryViews((s) => s.views[tab.id]?.startedAt ?? null),
    SHOW_RUNNING_MS,
  );
  const unseen = useQueryViews((s) => s.views[tab.id]?.unseen ?? null);
  const count = useTabsStore((s) => s.tabs.length);
  const index = useTabsStore((s) => s.tabs.findIndex((t) => t.id === tab.id));
  const canSplit = useHalves((s) => s.fits) && count > 1;
  const Icon = tab.kind === "table" ? OBJECT_ICONS[tab.objectKind] : TAB_ICONS[tab.kind];
  const color =
    tab.kind === "table"
      ? OBJECT_COLORS[tab.objectKind]
      : tab.kind === "query" || tab.kind === "notebook"
        ? "text-kind-query"
        : tab.kind === "diagram" || tab.kind === "compare"
          ? "text-kind-view"
          : "text-kind-function";
  const title = tabTitle(tab);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="tab"
          data-tab-id={tab.id}
          data-sort={tab.id}
          // The keys count to eight; the ninth is the last tab.
          data-shortcut={
            index < 8 ? `tabs.goto.${index + 1}` : index === count - 1 ? "tabs.goto.9" : undefined
          }
          aria-selected={active}
          tabIndex={active ? 0 : -1}
          title={
            tab.kind === "table"
              ? `${tab.schema}.${tab.name}`
              : inTransaction
                ? `${title}: ${transaction === "failed" ? "transaction failed" : "transaction open"}`
                : title
          }
          onPointerDown={(e) => {
            // On press, like native tabs.
            if (e.button === 0 && !(e.target as Element).closest("button")) activate(tab.id);
          }}
          onDoubleClick={() => pin(tab.id)}
          onAuxClick={(e) => {
            if (e.button === 1) void closeTab(tab.id); // middle click
          }}
          className={cn(
            "group flex h-8 shrink-0 cursor-default items-center gap-2 rounded-lg border pr-1.5 pl-2.5 select-none focus-visible:-outline-offset-2",
            // A comparison is named by both its ends: one of them alone could be the wrong one.
            tab.kind === "compare" ? "max-w-[32rem]" : "max-w-56",
            active
              ? "bg-card font-medium text-foreground"
              : beside
                ? "bg-card/50 text-foreground"
                : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground active:bg-muted",
            "data-lifted:relative data-lifted:z-10 data-lifted:bg-card data-lifted:shadow-md",
          )}
        >
          <span className="relative shrink-0">
            {running ? (
              <Loader2Icon
                role="img"
                aria-label="Running"
                className="size-4 animate-spin text-muted-foreground"
              />
            ) : (
              <Icon className={cn("size-4", color)} />
            )}
            {unseen && (
              <span
                role="img"
                aria-label={unseen === "failed" ? "Failed, not seen yet" : "Finished, not seen yet"}
                className={cn(
                  "absolute -bottom-0.5 -left-1 size-2 rounded-full ring-2 ring-background",
                  unseen === "failed" ? "bg-danger-solid" : "bg-success-solid",
                )}
              />
            )}
            {inTransaction && (
              <span
                role="img"
                aria-label={transaction === "failed" ? "Transaction failed" : "Transaction open"}
                className={cn(
                  "absolute -top-0.5 -right-1 size-1.5 rounded-full",
                  transaction === "failed" ? "bg-danger-solid" : "bg-warning-solid",
                )}
              />
            )}
          </span>
          <span className={cn("truncate", tab.preview && "italic")}>{title}</span>
          <button
            type="button"
            // The strip is one stop: Delete or ⌘W closes the tab in front.
            tabIndex={-1}
            data-no-drag
            aria-label={`Close ${title}`}
            onClick={() => void closeTab(tab.id)}
            className="relative rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100"
          >
            {/* A dot while edits are waiting; the × again when the pointer is on it. */}
            {dirty && (
              <span
                role="img"
                aria-label="Unsaved changes"
                className="absolute inset-0 m-auto size-1.5 rounded-full bg-warning-solid group-hover:hidden"
              />
            )}
            <XIcon className={cn("size-3", dirty && "invisible group-hover:visible")} />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {tab.preview && <ContextMenuItem onSelect={() => pin(tab.id)}>Keep open</ContextMenuItem>}
        {beside ? (
          <ContextMenuItem onSelect={() => useTabsStore.getState().closeHalf(tab.id)}>
            Close this half
          </ContextMenuItem>
        ) : (
          <ContextMenuItem
            disabled={!canSplit}
            onSelect={() => useTabsStore.getState().showBeside(tab.id)}
          >
            Open beside
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void closeTab(tab.id)}>
          Close{" "}
          <ContextMenuShortcut>
            <Shortcut id="tabs.close" />
          </ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={count < 2} onSelect={() => void closeOtherTabs(tab.id)}>
          Close others
        </ContextMenuItem>
        <ContextMenuItem
          disabled={index === count - 1}
          onSelect={() => void closeTabsToTheRight(tab.id)}
        >
          Close to the right
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void closeAllTabs()}>Close all</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={index === 0} onSelect={() => move(tab.id, index - 1)}>
          Move left
        </ContextMenuItem>
        <ContextMenuItem disabled={index === count - 1} onSelect={() => move(tab.id, index + 1)}>
          Move right
        </ContextMenuItem>
        {tab.kind === "table" && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() =>
                void navigator.clipboard
                  .writeText(qualifiedName(tab.schema, tab.name))
                  .catch(() => undefined)
              }
            >
              Copy as schema.name
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
