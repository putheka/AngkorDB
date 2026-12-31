import { Columns2Icon, DownloadIcon, PinIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";

import type { Notice, SortSpec, StatementOutcome, StatementResult } from "@/bindings";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { chartKey, type ChartState } from "@/features/chart/chartModel";
import { ChartView } from "@/features/chart/ChartView";
import { EMPTY_LAYOUT } from "@/features/grid/columns";
import { FindableGrid } from "@/features/grid/find/FindableGrid";
import { PlanView } from "@/features/query/plan/PlanView";
import type { LastRun, PinnedResult, PlanRun } from "@/features/query/queryViews";
import {
  messageCount,
  resultsOf,
  resultTitles,
  sameTab,
  type ResultTab,
} from "@/features/query/resultTabs";
import { sortRows } from "@/features/query/sortRows";
import { summarize } from "@/features/query/summarize";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { cutText } from "@/lib/cutText";

const number = new Intl.NumberFormat("en-US");

const SHOW_AS = [
  { value: "table", label: "Table" },
  { value: "chart", label: "Chart" },
] as const;

type RowsOutcome = Extract<StatementOutcome, { kind: "rows" }>;

interface ResultsPaneProps {
  run: LastRun | null;
  pinned: PinnedResult[];
  /** The plan of the last Explain / Analyze. */
  plan: PlanRun | null;
  tab: ResultTab;
  running: boolean;
  /** The run couldn't take place at all. */
  runError: string | null;
  onTab: (tab: ResultTab) => void;
  /** Table or chart, and which columns, by `chartKey`. */
  charts: Record<string, ChartState>;
  onChart: (key: string, chart: ChartState) => void;
  /** Keep the rows of statement `index` of the last run. */
  onPin: (index: number) => void;
  onUnpin: (id: number) => void;
  /** The pinned result that stands beside the one in front, to compare them. */
  beside: number | null;
  onBeside: (id: number | null) => void;
  /** Export what a statement returned: the text of that statement. */
  onExport?: (sql: string) => void;
  onClosePlan: () => void;
  /** Put the editor cursor on the error of statement `index`. */
  onGoToError: (index: number) => void;
  /** Put the editor cursor on the error of the plan. */
  onGoToPlanError: () => void;
}

/**
 * What the last run returned. One tab per statement that returned rows, named by what
 * it reads (`users`, `orders by month`),
 * a `Messages` tab with every statement's outcome, timing and notices, and the results that were
 * pinned from earlier runs.
 */
export function ResultsPane(props: ResultsPaneProps) {
  const {
    run,
    pinned,
    plan,
    tab,
    running,
    runError,
    onTab,
    charts,
    onChart,
    onPin,
    onUnpin,
    beside,
    onBeside,
    onExport,
    onClosePlan,
    onGoToError,
    onGoToPlanError,
  } = props;

  if (runError) {
    return (
      <div role="alert" className="p-4 text-sm select-text">
        <p className="font-medium text-destructive">{runError}</p>
      </div>
    );
  }
  if (!run && pinned.length === 0 && !plan) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center text-sm text-muted-foreground">
        <p>{running ? "Running…" : "Results appear here."}</p>
        {!running && (
          <p className="text-xs">
            <kbd className="font-sans">
              <Shortcut id="editor.run" />
            </kbd>{" "}
            runs the selection or the statement at the cursor,{" "}
            <kbd className="font-sans">
              <Shortcut id="editor.runAll" />
            </kbd>{" "}
            runs everything.
          </p>
        )}
      </div>
    );
  }

  const statements = run?.result.statements ?? [];
  const results = resultsOf(statements);
  const titles = run ? resultTitles(run.sql, statements) : [];
  const messages = messageCount(statements);

  const charted = (outcome: RowsOutcome) => {
    const key = chartKey(outcome.columns);
    return { chart: charts[key], onChart: (chart: ChartState) => onChart(key, chart) };
  };

  let body;
  if (tab.kind === "plan") {
    body = plan ? (
      <PlanView key={plan.id} run={plan.run} before={plan.before} onGoToError={onGoToPlanError} />
    ) : null;
  } else if (tab.kind === "pinned") {
    const kept = pinned.find((p) => p.id === tab.id);
    body = kept ? (
      <RowsResult
        key={`pinned:${kept.id}`}
        outcome={kept.outcome}
        time={formatDuration(kept.durationMs)}
        {...charted(kept.outcome)}
      />
    ) : null;
  } else if (tab.kind === "result") {
    const statement = statements[tab.index];
    body =
      statement?.outcome.kind === "rows" ? (
        <RowsResult
          key={`${run?.id}:${tab.index}`}
          outcome={statement.outcome}
          time={formatDuration(statement.durationMs)}
          {...charted(statement.outcome)}
          onPin={() => onPin(tab.index)}
          {...(onExport && run
            ? {
                onExport: () => onExport(run.sql.slice(statement.range.start, statement.range.end)),
              }
            : {})}
        />
      ) : null;
  } else {
    body = run ? <Messages run={run} onGoToError={onGoToError} /> : null;
  }

  // Only rows are compared with rows, and not with themselves.
  const rowsInFront = tab.kind === "result" || (tab.kind === "pinned" && tab.id !== beside);
  const compared = rowsInFront ? pinned.find((p) => p.id === beside) : undefined;

  return (
    <div className={cn("flex h-full min-h-0 flex-col", running && "opacity-60")}>
      <div
        role="tablist"
        aria-label="Results"
        className="flex h-11 shrink-0 [scrollbar-width:none] items-center gap-1 overflow-x-auto border-b px-1.5"
      >
        {results.map((result, i) => (
          <TabButton
            key={`result:${result.index}`}
            selected={sameTab(tab, { kind: "result", index: result.index })}
            onClick={() => onTab({ kind: "result", index: result.index })}
            title={sqlOf(run, result.index)}
          >
            <span className="max-w-52 truncate">{titles[i]}</span>
            <Pill>
              {number.format(result.rows)} {result.rows === 1 ? "row" : "rows"},{" "}
              {formatDuration(statements[result.index]?.durationMs ?? 0)}
            </Pill>
          </TabButton>
        ))}
        {run && (
          <TabButton
            selected={tab.kind === "messages"}
            failed={statements[statements.length - 1]?.outcome.kind === "error"}
            onClick={() => onTab({ kind: "messages" })}
          >
            Messages
            {messages > 0 && <Pill>{messages}</Pill>}
          </TabButton>
        )}
        {plan && (
          <TabButton
            selected={tab.kind === "plan"}
            failed={plan.run.outcome.kind === "error"}
            onClick={() => onTab({ kind: "plan" })}
            onClose={onClosePlan}
            closeLabel="Close plan"
          >
            {plan.analyze ? "Analyze" : "Explain"}
          </TabButton>
        )}
        {pinned.map((kept) => (
          <TabButton
            key={`pinned:${kept.id}`}
            selected={sameTab(tab, { kind: "pinned", id: kept.id })}
            onClick={() => onTab({ kind: "pinned", id: kept.id })}
            onClose={() => onUnpin(kept.id)}
            title={kept.sql}
            extra={{
              label: beside === kept.id ? "Close the comparison" : "Show beside the result",
              pressed: beside === kept.id,
              onClick: () => onBeside(beside === kept.id ? null : kept.id),
            }}
          >
            <PinIcon className="mr-1 size-3 shrink-0" />
            <span className="max-w-52 truncate">{kept.title}</span>
          </TabButton>
        ))}
      </div>
      {compared ? (
        <div className="flex min-h-0 flex-1 divide-x">
          <div className="flex min-w-0 flex-1 flex-col">{body}</div>
          <section
            aria-label={`Pinned: ${compared.title}`}
            className="flex min-w-0 flex-1 flex-col"
          >
            <RowsResult
              key={`beside:${compared.id}`}
              name={compared.title}
              outcome={compared.outcome}
              time={formatDuration(compared.durationMs)}
              {...charted(compared.outcome)}
            />
          </section>
        </div>
      ) : (
        body
      )}
    </div>
  );
}

/** The text of statement `index` of a run, for the tooltip of its tab. */
const sqlOf = (run: LastRun | null, index: number): string => {
  const range = run?.result.statements[index]?.range;
  return run && range ? run.sql.slice(range.start, range.end).trim() : "";
};

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-2 rounded-full border bg-muted/50 px-1.5 text-[10.5px] leading-4 font-normal text-muted-foreground tabular-nums">
      {children}
    </span>
  );
}

function TabButton({
  selected,
  failed,
  onClick,
  onClose,
  closeLabel = "Unpin result",
  title,
  extra,
  children,
}: {
  selected: boolean;
  failed?: boolean;
  onClick: () => void;
  onClose?: () => void;
  closeLabel?: string;
  title?: string;
  /** One more button in the tab. */
  extra?: { label: string; pressed: boolean; onClick: () => void };
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "relative flex h-8 shrink-0 items-center rounded-lg border text-[13px] whitespace-nowrap",
        selected
          ? "bg-card font-medium text-foreground after:absolute after:inset-x-2.5 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary"
          : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
        failed && "text-danger",
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        title={title}
        onClick={onClick}
        className="flex h-full items-center px-2.5 outline-none focus-visible:underline"
      >
        {children}
      </button>
      {extra && (
        <button
          type="button"
          aria-label={extra.label}
          title={extra.label}
          aria-pressed={extra.pressed}
          onClick={extra.onClick}
          className={cn(
            "mr-0.5 rounded p-0.5 hover:bg-accent hover:opacity-100",
            extra.pressed ? "bg-accent" : "opacity-60",
          )}
        >
          <Columns2Icon className="size-3" />
        </button>
      )}
      {onClose && (
        <button
          type="button"
          aria-label={closeLabel}
          onClick={onClose}
          className="mr-1 rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100"
        >
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}

const SEVERITY_STYLE: Record<string, string> = {
  WARNING: "text-warning",
  ERROR: "text-destructive",
};

function Messages({ run, onGoToError }: { run: LastRun; onGoToError: (index: number) => void }) {
  const { statements, durationMs } = run.result;
  if (statements.length === 0) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        There was no SQL to run: the text is empty or only comments.
      </p>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-xs select-text">
      <p className="mb-2 text-muted-foreground">
        {statements.length} {statements.length === 1 ? "statement" : "statements"} in{" "}
        {formatDuration(durationMs)}
      </p>
      <ol className="flex flex-col gap-2">
        {statements.map((statement, index) => (
          <Message
            key={index}
            index={index}
            statement={statement}
            sql={run.sql.slice(statement.range.start, statement.range.end)}
            onGoToError={() => onGoToError(index)}
          />
        ))}
      </ol>
    </div>
  );
}

function Message({
  index,
  statement,
  sql,
  onGoToError,
}: {
  index: number;
  statement: StatementResult;
  sql: string;
  onGoToError: () => void;
}) {
  const { outcome } = statement;
  const failed = outcome.kind === "error";
  const oneLine = sql.replace(/\s+/g, " ").trim();
  return (
    <li className={cn("rounded-md border p-2", failed && "border-destructive/40")}>
      <div className="flex items-baseline gap-2">
        <span className="text-muted-foreground tabular-nums">{index + 1}</span>
        <span className={cn("font-medium", failed && "text-destructive")}>
          {failed ? outcome.error.message : summarize(outcome)}
        </span>
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
          {formatDuration(statement.durationMs)}
        </span>
      </div>
      <p className="mt-1 truncate font-mono text-muted-foreground" title={oneLine}>
        {cutText(oneLine, 160)}
      </p>
      {statement.notices.map((notice, i) => (
        <NoticeLine key={i} notice={notice} />
      ))}
      {outcome.kind === "error" && (
        <div className="mt-1 text-muted-foreground">
          {outcome.error.pgCode && (
            <p>
              SQLSTATE <span className="font-mono">{outcome.error.pgCode}</span>
            </p>
          )}
          {outcome.error.detail && <p>{outcome.error.detail}</p>}
          {outcome.error.hint && <p>Hint: {outcome.error.hint}</p>}
          {outcome.offset !== null && (
            <Button variant="outline" size="xs" className="mt-1.5" onClick={onGoToError}>
              Go to error
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function NoticeLine({ notice }: { notice: Notice }) {
  return (
    <div className="mt-1">
      <p>
        <span className={cn("font-medium", SEVERITY_STYLE[notice.severity])}>
          {notice.severity}
        </span>
        <span className="text-muted-foreground">: </span>
        {notice.message}
      </p>
      {notice.detail && <p className="text-muted-foreground">DETAIL: {notice.detail}</p>}
      {notice.hint && <p className="text-muted-foreground">HINT: {notice.hint}</p>}
    </div>
  );
}

function RowsResult({
  name,
  outcome,
  time,
  chart,
  onChart,
  onPin,
  onExport,
}: {
  /** Said in the foot line, where two results stand side by side. */
  name?: string;
  outcome: RowsOutcome;
  time: string;
  chart: ChartState | undefined;
  onChart: (chart: ChartState) => void;
  onPin?: () => void;
  onExport?: () => void;
}) {
  // Sorting, column widths and hidden columns belong to this result only (the parent keys it).
  const [layout, setLayout] = useState(EMPTY_LAYOUT);
  const [sort, setSort] = useState<SortSpec[]>([]);
  const rows = useMemo(
    () => sortRows(outcome.columns, outcome.rows, sort),
    [outcome.columns, outcome.rows, sort],
  );

  const charting = chart?.shown === true && outcome.rows.length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        {charting ? (
          <ChartView
            columns={outcome.columns}
            rows={rows}
            truncated={outcome.truncated}
            spec={chart.spec}
            onSpec={(spec) => onChart({ shown: true, spec })}
          />
        ) : (
          <FindableGrid
            columns={outcome.columns}
            rows={rows}
            firstRowNumber={1}
            layout={layout}
            onLayoutChange={setLayout}
            sort={sort}
            onSortChange={setSort}
          />
        )}
        {outcome.rows.length === 0 && (
          <p className="pointer-events-none absolute inset-x-0 top-24 text-center text-sm text-muted-foreground">
            The query returned no rows.
          </p>
        )}
      </div>
      <footer className="flex h-9 shrink-0 items-center gap-3 border-t pr-2 pl-3.5 text-xs text-muted-foreground tabular-nums">
        <span className="flex shrink-0 items-center gap-2">
          {name === undefined ? (
            <span aria-hidden className="size-1.5 rounded-full bg-success-solid" />
          ) : (
            <>
              <PinIcon aria-hidden className="size-3" />
              <span className="max-w-40 truncate text-foreground">{name}</span>
            </>
          )}
          {number.format(outcome.rows.length)} {outcome.rows.length === 1 ? "row" : "rows"} · {time}
        </span>
        {outcome.truncated && (
          <span className="text-warning">
            Results cut at {number.format(outcome.rows.length)} rows. Add a LIMIT or a WHERE to see
            the rest.
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          {outcome.rows.length > 0 && (
            <Segmented
              label="Show the result as"
              options={SHOW_AS}
              value={charting ? "chart" : "table"}
              onChange={(as) => onChart({ spec: chart?.spec ?? null, shown: as === "chart" })}
              className="mr-1"
            />
          )}
          {onExport && (
            <Button variant="ghost" size="xs" aria-label="Export the result" onClick={onExport}>
              <DownloadIcon /> Export
            </Button>
          )}
          {onPin && (
            <Button variant="ghost" size="xs" onClick={onPin}>
              <PinIcon /> Pin
            </Button>
          )}
        </span>
      </footer>
    </div>
  );
}
