import { PanelLeftIcon, PanelRightIcon } from "lucide-react";

import { AngkorMark } from "@/components/brand/AngkorMark";
import { AppMenu } from "@/components/layout/AppMenu";
import { HistoryArrows } from "@/components/layout/HistoryArrows";
import { PathField } from "@/components/layout/PathField";
import { WindowControls } from "@/components/layout/WindowControls";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { WINDOWS } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

/**
 * The window's own bar, in the overlay title bar: what is about the window, never about a tab.
 * The two panels, the path with the search, and the menu of the app.
 */
export function TitleBar({ explorer }: { explorer: "shown" | "hidden" | "none" }) {
  const connected = useSessionStore((s) => s.activeConnectionId !== null);
  const detailOpen = useLayoutStore((s) => s.detailOpen);
  const onTable = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeId)?.kind === "table");
  const detailsOn = detailOpen && onTable;

  return (
    // The leading space clears the buttons of a Mac window; on Windows they are at the other end.
    <header
      data-tauri-drag-region
      className={cn(
        "grid h-11 shrink-0 grid-cols-[1fr_minmax(0,min(38rem,56vw))_1fr] items-center gap-3 pr-2.5 text-muted-foreground",
        WINDOWS ? "pl-3" : "pl-20",
      )}
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-2.5">
        {explorer !== "none" && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                data-shortcut="app.sidebar"
                aria-label={explorer === "shown" ? "Hide explorer" : "Show explorer"}
                aria-pressed={explorer === "shown"}
                onClick={() => useLayoutStore.getState().toggleSidebar()}
              >
                <PanelLeftIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {explorer === "shown" ? "Hide" : "Show"} explorer (<Shortcut id="app.sidebar" />)
            </TooltipContent>
          </Tooltip>
        )}
        {/* Not a click target, so a press here still drags the window. */}
        <span className="pointer-events-none flex items-center gap-2 text-foreground">
          <AngkorMark className="size-[18px]" />
          <span className="text-sm font-semibold max-[52rem]:hidden">AngkorDB</span>
        </span>
      </div>

      {connected ? (
        <div className="flex min-w-0 items-center gap-1">
          <HistoryArrows />
          <PathField />
        </div>
      ) : (
        <span data-tauri-drag-region />
      )}

      <div data-tauri-drag-region className="flex items-center justify-end gap-1">
        {onTable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={detailsOn ? "picked" : "ghost"}
                size="icon-sm"
                aria-label="Details"
                data-shortcut="table.detail"
                aria-pressed={detailOpen}
                onClick={() => useLayoutStore.getState().toggleDetail()}
              >
                <PanelRightIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Details: the selected row, or the table&apos;s info (<Shortcut id="table.detail" />)
            </TooltipContent>
          </Tooltip>
        )}
        <AppMenu />
        {WINDOWS && <WindowControls />}
      </div>
    </header>
  );
}
