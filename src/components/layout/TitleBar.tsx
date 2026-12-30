import { PanelLeftIcon, PanelRightIcon, SearchIcon } from "lucide-react";

import { AngkorMark } from "@/components/brand/AngkorMark";
import { AppMenu } from "@/components/layout/AppMenu";
import { HistoryArrows } from "@/components/layout/HistoryArrows";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

/**
 * The window's own bar, in the overlay title bar: what is about the window, never about a tab.
 * The two panels, the search field and the menu of the app.
 */
export function TitleBar({ explorer }: { explorer: "shown" | "hidden" | "none" }) {
  const connected = useSessionStore((s) => s.activeConnectionId !== null);
  const detailOpen = useLayoutStore((s) => s.detailOpen);
  const onTable = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeId)?.kind === "table");
  const detailsOn = detailOpen && onTable;

  return (
    // The leading space clears the macOS traffic lights.
    <header
      data-tauri-drag-region
      className="grid h-11 shrink-0 grid-cols-[1fr_minmax(0,26rem)_1fr] items-center gap-3 pr-2.5 pl-20 text-muted-foreground"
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
          <span className="text-[13px] font-semibold max-[52rem]:hidden">AngkorDB</span>
        </span>
      </div>

      {connected ? (
        <div className="flex min-w-0 items-center gap-1">
          <HistoryArrows />
          <button
            type="button"
            // The search opens on top of this field (PaletteFrame).
            data-search-field
            data-shortcut="app.commands"
            onClick={() => usePaletteStore.getState().open("all")}
            className="flex h-7 w-full items-center gap-2 rounded-lg border bg-background px-2.5 text-left text-xs outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <SearchIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">Search</span>
            <span className="shrink-0 text-[11px]">
              <Shortcut id="app.commands" />
            </span>
          </button>
        </div>
      ) : (
        <span data-tauri-drag-region />
      )}

      <div data-tauri-drag-region className="flex items-center justify-end gap-1">
        {onTable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Details"
                data-shortcut="table.detail"
                aria-pressed={detailOpen}
                onClick={() => useLayoutStore.getState().toggleDetail()}
                className={cn(
                  detailsOn &&
                    "border-primary/50 bg-primary/15 text-primary hover:bg-primary/25 hover:text-primary dark:hover:bg-primary/25",
                )}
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
      </div>
    </header>
  );
}
