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
  PanelRightIcon,
  Settings2Icon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareIcon,
  Undo2Icon,
  WandSparklesIcon,
  WorkflowIcon,
  ChevronDownIcon,
  EllipsisIcon,
} from "lucide-react";
import { useIsFetching } from "@tanstack/react-query";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import { ConnectionChip } from "@/components/layout/ConnectionMenu";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BookmarkMenu } from "@/features/bookmarks/BookmarkMenu";
import { readOnlyBecause } from "@/features/grid/editing/readOnly";
import { useWriteApproval } from "@/features/safety/approval";
import { useSessionStore } from "@/stores/session";
import { appliedCount } from "@/features/grid/filters";
import { useTableColumns } from "@/features/grid/useTableData";
import { useTableView } from "@/features/grid/tableViews";
import {
  canCommit,
  holdsTransaction,
  transactionHint,
  transactionLabel,
} from "@/features/query/transaction";
import { useQueryView } from "@/features/query/queryViews";
import { openSetting } from "@/features/settings/openSetting";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { runCommand, useIsAvailable } from "@/features/shortcuts/registry";
import { TableModeSwitch } from "@/features/structure/TableModeSwitch";
import { showInDiagram } from "@/features/diagram/focus";
import { cn } from "@/lib/utils";
import { useTabsStore, type QueryTab, type TableTab } from "@/stores/tabs";

/** A button's words. They go away when the bar is narrow, so the icons still fit; `short` bars
    (a table's) have room for longer. */
function Label({ children, short = false }: { children: string; short?: boolean }) {
  return (
    <span className={short ? "@max-[36rem]/toolbar:hidden" : "@max-[46rem]/toolbar:hidden"}>
      {children}
    </span>
  );
}

/** Words that only the widest bar has room for: the transaction badge and its two buttons. */
function WideLabel({ children }: { children: string }) {
  return <span className="@max-[60rem]/toolbar:hidden">{children}</span>;
}

/** An icon button (or icon + word) with its tooltip and, when it has one, its shortcut. */
function Action({
  label,
  shortcut,
  pressed,
  disabled,
  variant,
  className,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  /** For the one button that is the point of the tab (Run, Stop). */
  variant?: ComponentProps<typeof Button>["variant"];
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={variant ?? (pressed ? "secondary" : "ghost")}
          size="sm"
          aria-label={label}
          data-shortcut={shortcut}
          className={className}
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
 * rows while looking at the structure) greys its button. One that can never work here is left out.
 */
function TableActions({ tab }: { tab: TableTab }) {
  const { view, update } = useTableView(tab.id);
  const canFilter = useIsAvailable("table.filter");
  const canAddRow = useIsAvailable("table.addRow");
  const connectionId = useSessionStore((s) => s.activeConnectionId) ?? "";
  const { mode: safeMode } = useWriteApproval(connectionId);
  // Asked for by the table itself; this only looks at the answer.
  const { data: described } = useTableColumns(connectionId, tab);
  const readOnly = readOnlyBecause(safeMode, tab.objectKind, described?.identity) !== null;
  const canReload = view.mode === "data";
  const fetching = useIsFetching({ queryKey: ["data"] }) > 0;
  const filters = appliedCount(view.filter);
  const filterOpen = canFilter && view.filter.open;
  // The name of the bookmark needs the room more than these words do.
  const named = view.bookmarkId !== null;

  return (
    <>
      <TableModeSwitch tabId={tab.id} />
      <Action
        label="Filter rows"
        shortcut="table.filter"
        pressed={filterOpen || filters > 0}
        disabled={!canFilter}
        onClick={() =>
          filterOpen
            ? update({ filter: { ...view.filter, open: false } })
            : runCommand("table.filter")
        }
      >
        <ListFilterIcon />
        <Label short={!named}>Filter</Label>
        {filters > 0 && ` (${filters})`}
      </Action>
      <BookmarkMenu key={tab.id} connectionId={connectionId} tab={tab} />
      {!readOnly && (
        <Action
          label="Add a row"
          shortcut="table.addRow"
          disabled={!canAddRow}
          onClick={() => runCommand("table.addRow")}
        >
          <PlusIcon />
          <Label short={!named}>Row</Label>
        </Action>
      )}
      <Action
        label="Reload rows"
        shortcut="app.reload"
        disabled={!canReload}
        onClick={() => runCommand("app.reload")}
      >
        {/* Only a load that takes a while is worth showing: it starts turning after 300 ms. */}
        <RefreshCwIcon className={fetching ? "animate-spin [animation-delay:300ms]" : undefined} />
      </Action>
      <Action
        label="Show this table in the schema's diagram"
        // The first to go when there is no room; it is in the explorer's menu too.
        className="@max-[27rem]/toolbar:hidden"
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
      {/* Run and the ways of running it are one control; Stop takes Run's place, at its width. */}
      <div className="flex items-center gap-px">
        {running ? (
          <Action
            label="Stop the running statement"
            shortcut="query.stop"
            variant="destructive"
            className="h-[30px] w-24 rounded-r-none font-semibold"
            onClick={() => runCommand("query.stop")}
          >
            <SquareIcon />
            Stop
          </Action>
        ) : (
          <Action
            label="Run the selection or the statement at the cursor"
            shortcut="editor.run"
            variant="default"
            className="h-[30px] w-24 rounded-r-none font-semibold"
            onClick={() => runCommand("editor.run")}
          >
            <PlayIcon fill="currentColor" />
            Run
            <span aria-hidden className="text-[10px] font-normal opacity-70">
              <Shortcut id="editor.run" />
            </span>
          </Action>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              aria-label="More ways to run"
              title="More ways to run"
              disabled={running}
              className="h-[30px] rounded-l-none px-1.5"
            >
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuItem onSelect={() => runCommand("editor.runAll")}>
              <ListVideoIcon />
              Run every statement
              <DropdownMenuShortcut>
                <Shortcut id="editor.runAll" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => runCommand("query.analyze")}>
              <GaugeIcon />
              <span>
                Run with timings
                <span className="block text-xs text-muted-foreground">
                  Changes to data are rolled back
                </span>
              </span>
              <DropdownMenuShortcut>
                <Shortcut id="query.analyze" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {running && view.startedAt !== null && <Elapsed since={view.startedAt} />}
      <Action
        label="Show the plan of the statement without running it"
        shortcut="query.explain"
        disabled={running}
        onClick={() => runCommand("query.explain")}
      >
        <WorkflowIcon />
        <Label short>Explain</Label>
      </Action>
      <Action
        label="Save the query: the selection, or all of it"
        shortcut="query.save"
        onClick={() => runCommand("query.save")}
      >
        <BookmarkPlusIcon />
        <Label short>Save</Label>
      </Action>
      <Action
        label="Statements you ran before"
        pressed={view.historyOpen}
        onClick={() => update({ historyOpen: !view.historyOpen })}
      >
        <HistoryIcon />
        <Label short>History</Label>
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
                    ? "bg-danger-solid/15 text-danger"
                    : "bg-warning-solid/15 text-warning",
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" aria-label="More">
            <EllipsisIcon />
            <Label short>More</Label>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuItem onSelect={() => runCommand("editor.format")}>
            <WandSparklesIcon />
            Format SQL
            <DropdownMenuShortcut>
              <Shortcut id="editor.format" />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => update({ layout: horizontal ? "below" : "right" })}>
            {horizontal ? <PanelBottomIcon /> : <PanelRightIcon />}
            {horizontal ? "Results below the editor" : "Results beside the editor"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openSetting("editor")}>
            <Settings2Icon />
            Editor settings…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/**
 * The line under the tabs: what can be done with the tab in front and, at its end, the connection
 * it runs on. Tabs that bring their own controls (the diagram, activity) have none.
 */
export function TabToolbar() {
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeId));
  if (tab?.kind !== "table" && tab?.kind !== "query") return null;
  return (
    // The container the buttons' words hide by.
    <div
      role="toolbar"
      aria-label={tab.kind === "table" ? "Table actions" : "Query actions"}
      className="@container/toolbar flex h-11 shrink-0 items-center gap-1 border-b px-2 text-xs font-medium"
    >
      {tab.kind === "table" ? <TableActions tab={tab} /> : <QueryActions tab={tab} />}
      <span className="min-w-2 flex-1" />
      <ConnectionChip />
    </div>
  );
}
