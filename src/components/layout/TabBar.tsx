import { PlusIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
  type KeyboardEvent,
} from "react";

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
import { holdsTransaction } from "@/features/query/transaction";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { TAB_ICONS } from "@/features/tabs/tabIcons";
import {
  closeAllTabs,
  closeOtherTabs,
  closeTab,
  closeTabsToTheRight,
} from "@/features/tabs/closeTabs";
import { qualifiedName } from "@/lib/sql";
import { cn } from "@/lib/utils";
import { tabTitle, useTabsStore, type Tab } from "@/stores/tabs";
import { Shortcut } from "@/features/shortcuts/Shortcut";

/** Pointer travel before a press on a tab turns into a drag. */
const DRAG_THRESHOLD = 5;

/** The open tables and queries. Press to switch, drag to reorder, double-click to keep. */
export function TabBar() {
  const tabs = useTabsStore((s) => s.tabs);
  const activeId = useTabsStore((s) => s.activeId);
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; startX: number; moving: boolean } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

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

  const onPointerDown = (e: PointerEvent<HTMLDivElement>, tab: Tab) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    useTabsStore.getState().activate(tab.id); // on press, like native tabs
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: tab.id, startX: e.clientX, moving: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moving && Math.abs(e.clientX - d.startX) < DRAG_THRESHOLD) return;
    if (!d.moving) {
      d.moving = true;
      setDraggingId(d.id);
    }

    // Swap with the tab under the pointer once the pointer is past that tab's middle, so
    // tabs of different widths don't jump back and forth.
    const { tabs: current, move } = useTabsStore.getState();
    const over = [...(barRef.current?.querySelectorAll<HTMLElement>("[data-tab-id]") ?? [])].find(
      (el) => {
        const r = el.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX < r.right;
      },
    );
    const overId = over?.dataset["tabId"];
    if (!over || !overId || overId === d.id) return;
    const from = current.findIndex((t) => t.id === d.id);
    const to = current.findIndex((t) => t.id === overId);
    const rect = over.getBoundingClientRect();
    const middle = rect.left + rect.width / 2;
    if ((to > from && e.clientX > middle) || (to < from && e.clientX < middle)) move(d.id, to);
  };

  const endDrag = () => {
    drag.current = null;
    setDraggingId(null);
  };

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
            dragging={tab.id === draggingId}
            onPointerDown={(e) => onPointerDown(e, tab)}
            onPointerMove={onPointerMove}
            onPointerEnd={endDrag}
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

interface TabItemProps {
  tab: Tab;
  active: boolean;
  dragging: boolean;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerEnd: () => void;
}

function TabItem({ tab, active, dragging, ...handlers }: TabItemProps) {
  // Actions never change; the position and count do, and the menu's disabled items depend on them.
  const { pin } = useTabsStore.getState();
  const dirty = useIsDirty(tab.id);
  // A transaction left open holds locks, so it shows on the tab even when the tab is behind.
  const transaction = useQueryViews((s) => s.views[tab.id]?.transaction ?? "idle");
  const inTransaction = tab.kind === "query" && holdsTransaction(transaction);
  const count = useTabsStore((s) => s.tabs.length);
  const index = useTabsStore((s) => s.tabs.findIndex((t) => t.id === tab.id));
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
          onPointerDown={handlers.onPointerDown}
          onPointerMove={handlers.onPointerMove}
          onPointerUp={handlers.onPointerEnd}
          onPointerCancel={handlers.onPointerEnd}
          onDoubleClick={() => pin(tab.id)}
          onAuxClick={(e) => {
            if (e.button === 1) void closeTab(tab.id); // middle click
          }}
          className={cn(
            "group flex h-8 max-w-56 shrink-0 cursor-default items-center gap-2 rounded-lg border pr-1.5 pl-2.5 select-none focus-visible:-outline-offset-2",
            active
              ? "bg-card font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground active:bg-muted",
            dragging && "relative z-10 shadow-md",
          )}
        >
          <span className="relative shrink-0">
            <Icon className={cn("size-4", color)} />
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
