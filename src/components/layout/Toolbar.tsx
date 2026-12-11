import {
  BookmarkPlusIcon,
  CheckIcon,
  CircleDotIcon,
  GaugeIcon,
  HistoryIcon,
  ListFilterIcon,
  ListVideoIcon,
  NetworkIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
  Undo2Icon,
  WandSparklesIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import { AppMenu } from "@/components/layout/AppMenu";
import { ConnectionTitle } from "@/components/layout/ConnectionTitle";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AppearanceMenu } from "@/features/appearance/AppearanceMenu";
import { isCareful } from "@/features/connections/environment";
import { useConnections } from "@/features/connections/useConnections";
import { appliedCount } from "@/features/grid/filters";
import { useTableView } from "@/features/grid/tableViews";
import {
  canCommit,
  holdsTransaction,
  transactionHint,
  transactionLabel,
} from "@/features/query/transaction";
import { EditorSettingsMenu } from "@/features/query/EditorSettingsMenu";
import { useQueryView } from "@/features/query/queryViews";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { runCommand, useIsAvailable } from "@/features/shortcuts/registry";
import { TableModeSwitch } from "@/features/structure/TableModeSwitch";
import { showInDiagram } from "@/features/diagram/focus";
import { cn } from "@/lib/utils";
import { useLayoutStore } from "@/stores/layout";
import { usePaletteStore } from "@/stores/palette";
import { useSessionStore } from "@/stores/session";
import { useTabsStore, type QueryTab, type TableTab } from "@/stores/tabs";

/** A button's words. They go away when the bar is narrow, so the icons still fit. */
function Label({ children }: { children: string }) {
  return <span className="@max-[56rem]/toolbar:hidden">{children}</span>;
}

/** Words that only the widest bar has room for: the transaction badge and its two buttons. */
function WideLabel({ children }: { children: string }) {
  return <span className="@max-[80rem]/toolbar:hidden">{children}</span>;
}

/** An icon button (or icon + word) with its tooltip and, when it has one, its shortcut. */
function Action({
  label,
  shortcut,
  pressed,
  disabled,
  variant,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  /** For the one button that is the point of the tab (Run, Stop). */
  variant?: ComponentProps<typeof Button>["variant"];
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={variant ?? (pressed ? "secondary" : "ghost")}
          size="xs"
          aria-label={label}
          {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {shortcut && (
          <>
            {" "}
            (<Shortcut id={shortcut} />)
          </>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * What can be done with the table in front: switch to its structure, filter, add a row, reload,
 * show the row details. Each button runs the command the keyboard shortcut runs, so the table's
 * own screen stays the one place that does the work; a command whose screen isn't open (the
 * rows while looking at the structure) greys its button.
 */
function TableActions({ tab }: { tab: TableTab }) {
  const { view, update } = useTableView(tab.id);
  const detailOpen = useLayoutStore((s) => s.detailOpen);
  const canFilter = useIsAvailable("table.filter");
  const canAddRow = useIsAvailable("table.addRow");
  const canReload = view.mode === "data";
  const filters = appliedCount(view.filter);
  const filterOpen = canFilter && view.filter.open;

  return (
    <>
      <TableModeSwitch tabId={tab.id} />
      <Action
        label="Filter rows"
        pressed={filterOpen || filters > 0}
        disabled={!canFilter}
        onClick={() =>
          filterOpen
            ? update({ filter: { ...view.filter, open: false } })
            : runCommand("table.filter")
        }
      >
        <ListFilterIcon />
        <Label>Filter</Label>
        {filters > 0 && ` (${filters})`}
      </Action>
      <Action
        label="Add a row"
        shortcut="table.addRow"
        disabled={!canAddRow}
        onClick={() => runCommand("table.addRow")}
      >
        <PlusIcon />
        <Label>Row</Label>
      </Action>
      <Action
        label="Reload rows"
        shortcut="app.reload"
        disabled={!canReload}
        onClick={() => runCommand("app.reload")}
      >
        <RefreshCwIcon />
      </Action>
      <Action
        label="Show the details panel: the selected row, or the table's info"
        pressed={detailOpen}
        onClick={() => useLayoutStore.getState().toggleDetail()}
      >
        <PanelRightIcon />
        <Label>Details</Label>
      </Action>
      <Action
        label="Show this table in the schema's diagram"
        onClick={() => showInDiagram(tab.schema, tab.name)}
      >
        <NetworkIcon />
      </Action>
    </>
  );
}

/** Seconds since a statement started, ticking while it runs. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{Math.max(0, (now - since) / 1000).toFixed(1)} s</span>;
}

/**
 * What can be done in a SQL tab: run, stop, explain, and the editor's own tools. As with the
 * table, each button runs the command its key runs, so the editor stays the one place that
 * does the work.
 */
function QueryActions({ tab }: { tab: QueryTab }) {
  const { view, update } = useQueryView(tab.id);
  const horizontal = view.layout === "right";
  const running = view.running;

  return (
    <>
      {running ? (
        <Action
          label="Stop the running statement"
          shortcut="query.stop"
          variant="destructive"
          onClick={() => runCommand("query.stop")}
        >
          <SquareIcon />
          <Label>Stop</Label>
          {view.startedAt !== null && <Elapsed since={view.startedAt} />}
        </Action>
      ) : (
        <Action
          label="Run the selection or the statement at the cursor"
          shortcut="editor.run"
          variant="default"
          onClick={() => runCommand("editor.run")}
        >
          <PlayIcon />
          <Label>Run</Label>
        </Action>
      )}
      <Action
        label="Run every statement in the editor"
        shortcut="editor.runAll"
        disabled={running}
        onClick={() => runCommand("editor.runAll")}
      >
        <ListVideoIcon />
        <Label>Run all</Label>
      </Action>
      <Action
        label="Show the plan of the statement without running it"
        shortcut="query.explain"
        disabled={running}
        onClick={() => runCommand("query.explain")}
      >
        <WorkflowIcon />
        <Label>Explain</Label>
      </Action>
      <Action
        label="Run the statement and show real timings (a statement that changes data is rolled back)"
        shortcut="query.analyze"
        disabled={running}
        onClick={() => runCommand("query.analyze")}
      >
        <GaugeIcon />
        <Label>Analyze</Label>
      </Action>
      {holdsTransaction(view.transaction) && (
        <>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                role="status"
                aria-label={transactionLabel(view.transaction) ?? undefined}
                className={cn(
                  "flex h-6 items-center gap-1 rounded-md px-1.5",
                  view.transaction === "failed"
                    ? "bg-red-500/15 text-red-700 dark:text-red-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                )}
              >
                <CircleDotIcon className="size-3.5" />
                <WideLabel>{transactionLabel(view.transaction) ?? ""}</WideLabel>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              {transactionHint(view.transaction)}
            </TooltipContent>
          </Tooltip>
          {canCommit(view.transaction) && (
            <Action
              label="Commit: save everything since BEGIN"
              shortcut="query.commit"
              disabled={running}
              onClick={() => runCommand("query.commit")}
            >
              <CheckIcon />
              <WideLabel>Commit</WideLabel>
            </Action>
          )}
          <Action
            label="Roll back: throw away everything since BEGIN"
            shortcut="query.rollback"
            disabled={running}
            onClick={() => runCommand("query.rollback")}
          >
            <Undo2Icon />
            <WideLabel>Roll back</WideLabel>
          </Action>
        </>
      )}
      <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
      <Action
        label="Format the selection, or all of it"
        shortcut="editor.format"
        onClick={() => runCommand("editor.format")}
      >
        <WandSparklesIcon />
      </Action>
      <EditorSettingsMenu />
      <Action
        label="Statements you ran before"
        pressed={view.historyOpen}
        onClick={() => update({ historyOpen: !view.historyOpen })}
      >
        <HistoryIcon />
      </Action>
      <Action
        label="Save the query: the selection, or all of it"
        shortcut="query.save"
        onClick={() => runCommand("query.save")}
      >
        <BookmarkPlusIcon />
      </Action>
      <Action
        label={horizontal ? "Results below the editor" : "Results to the right of the editor"}
        onClick={() => update({ layout: horizontal ? "below" : "right" })}
      >
        {horizontal ? <PanelBottomIcon /> : <PanelRightIcon />}
      </Action>
    </>
  );
}

/**
 * The window's top bar, in the overlay title bar: sidebar, the connection, a search box, the
 * actions of the tab in front, and the window's own menus. One place to look for what you
 * can do (ANG-78).
 */
export function Toolbar() {
  const connected = useSessionStore((s) => s.activeConnectionId !== null);
  const sidebarCollapsed = useLayoutStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeId));
  const activeId = useSessionStore((s) => s.activeConnectionId);
  const { data: connections = [] } = useConnections();
  const careful = connections.some((c) => c.id === activeId && isCareful(c));

  return (
    // The container the buttons' words hide by. The leading space clears the macOS traffic lights.
    <header
      data-tauri-drag-region
      className={cn(
        "@container/toolbar flex h-11 shrink-0 items-center gap-2 border-b pr-3 pl-20 text-xs font-medium text-muted-foreground",
        // A red line under the bar while a production connection is in front.
        careful && "border-b-2 border-b-red-500/70",
      )}
    >
      {connected && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
              aria-pressed={!sidebarCollapsed}
              onClick={toggleSidebar}
            >
              <PanelLeftIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {sidebarCollapsed ? "Show" : "Hide"} sidebar (<Shortcut id="app.sidebar" />)
          </TooltipContent>
        </Tooltip>
      )}
      {/* The title is not a click target while nothing is open, so a press still drags the window. */}
      <ConnectionTitle />
      {connected && (
        <button
          type="button"
          onClick={() => usePaletteStore.getState().open("objects")}
          className="mx-auto flex h-7 max-w-72 min-w-24 flex-1 basis-0 items-center gap-2 rounded-md border bg-background/60 px-2 text-left text-muted-foreground hover:bg-muted"
        >
          <SearchIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Search tables</span>
          <span className="shrink-0 text-[10px]">
            <Shortcut id="app.find" />
          </span>
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {tab?.kind === "table" && <TableActions tab={tab} />}
        {tab?.kind === "query" && <QueryActions tab={tab} />}
        <AppearanceMenu />
        <AppMenu />
      </div>
    </header>
  );
}
