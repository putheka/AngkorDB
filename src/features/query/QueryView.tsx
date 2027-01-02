import type { AppError, FieldValue, SavedQuery } from "@/bindings";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useCallback, useMemo, useRef, useState } from "react";

import { RightPanel } from "@/components/layout/RightSlot";
import { Splitter } from "@/components/Splitter";
import { Button } from "@/components/ui/button";
import { useWriteApproval } from "@/features/safety/approval";
import { FieldRow } from "@/features/query/fields/FieldRow";
import {
  fieldAt,
  inWords,
  isMissing,
  mayHaveFields,
  toSend,
  type FieldValues,
} from "@/features/query/fields/fields";
import { useFieldMemory } from "@/features/query/fields/memoryStore";
import { useQueryFields } from "@/features/query/fields/useQueryFields";
import { buildIndex } from "@/features/query/completion/suggest";
import { HistoryPanel } from "@/features/query/history/HistoryPanel";
import { suggestName } from "@/features/query/history/historyText";
import { OverwriteDialog } from "@/features/query/history/OverwriteDialog";
import { saveStep, versionOf } from "@/features/query/history/savedOrigin";
import { SaveQueryDialog } from "@/features/query/history/SaveQueryDialog";
import type { SaveQueryDraft } from "@/features/query/history/saveDraft";
import { historyKey, useSavedQueries, useSaveQuery } from "@/features/query/history/useHistory";
import {
  nextRunId,
  useQueryView,
  useQueryViews,
  type LastRun,
  type PinnedResult,
} from "@/features/query/queryViews";
import { tellApart } from "@/features/query/resultNames";
import { pickTab, resultsOf, resultTitles } from "@/features/query/resultTabs";
import { ResultsPane } from "@/features/query/ResultsPane";
import { RunningNote } from "@/features/query/RunningNote";
import { runEnds, runStarts, stopRun } from "@/features/query/runs";
import { SqlEditor, type RunMode, type SqlEditorHandle } from "@/features/query/SqlEditor";
import { dropRun, finishMarks, NO_MARKS, startMarks } from "@/features/query/statementMarks";
import { canCommit, holdsTransaction, TRANSACTION_LOST } from "@/features/query/transaction";
import { approveChangingSql } from "@/features/safety/approveSql";
import { useShortcut } from "@/features/shortcuts/registry";
import { errorMessage } from "@/lib/errors";
import { suggestFix } from "@/features/query/errorFix";
import { lazyNamed } from "@/lib/lazyNamed";
import { cn } from "@/lib/utils";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";
import { spokenRun } from "@/features/query/runWords";
import { useTabsStore, type QueryTab } from "@/stores/tabs";
import { cutText } from "@/lib/cutText";

const MIN_EDITOR = 96;
const MIN_EDITOR_WIDTH = 240;
const MIN_RESULTS = 120;
const MIN_RESULTS_WIDTH = 240;

const ExportDialog = lazyNamed(() => import("@/features/export/ExportDialog"), "ExportDialog");

/** The field whose value the last run was refused for, as long as it still has that value. */
function refusedField(run: LastRun | null, values: FieldValues): string | null {
  const last = run?.result.statements.at(-1)?.outcome;
  if (!run || last?.kind !== "error" || last.offset === null) return null;
  const name = fieldAt(run.sql, last.offset);
  const sent = run.fields.find((field) => field.name === name);
  return sent && values[sent.name] === sent.value ? sent.name : null;
}

/** A SQL editor over its results, on a connection of its own. */
export function QueryView({ connectionId, tab }: { connectionId: string; tab: QueryTab }) {
  const { view, update } = useQueryView(tab.id);
  const editor = useRef<SqlEditorHandle>(null);
  const body = useRef<HTMLDivElement>(null);

  const { mode: safeMode, name: connectionName, approve } = useWriteApproval(connectionId);
  const queryClient = useQueryClient();
  /** `tied`: what is saved is the text of this tab, which then belongs to it. */
  const [saving, setSaving] = useState<{ draft: SaveQueryDraft; tied: boolean } | null>(null);
  const [clash, setClash] = useState<{ query: SavedQuery; sql: string } | null>(null);
  const [exporting, setExporting] = useState<{ sql: string; fields: FieldValue[] } | null>(null);
  const savedQueries = useSavedQueries(connectionId);
  const folders = useMemo(
    () => [...new Set((savedQueries.data ?? []).map((q) => q.folder).filter(Boolean))],
    [savedQueries.data],
  );

  // Names to complete: tables, columns and functions of the whole database, loaded once and
  // reloaded with the schema (⌘R). It is under "schema", so a reload refreshes it too.
  const schema = useQuery({
    queryKey: ["schema", connectionId, "completion"],
    queryFn: () => commands.completionSchema(connectionId),
    staleTime: 5 * 60_000,
  });
  const completion = useMemo(() => (schema.data ? buildIndex(schema.data) : null), [schema.data]);
  const names = useMemo(
    () => ({
      tables: (schema.data?.tables ?? []).map((t) => ({
        name: t.name,
        columns: t.columns.map((c) => c.name),
      })),
    }),
    [schema.data],
  );

  /** Underline where the server pointed, say why there, and offer the name that was meant. */
  const showError = useCallback(
    (offset: number, error: AppError, statement: string) => {
      editor.current?.showError(offset, {
        message: error.message,
        hint: error.hint,
        fix: suggestFix(error, statement, names),
      });
    },
    [names],
  );

  // The boxes for `:name` (ANG-203): what was typed in this tab, else what the saved query had
  // when it last ran.
  const fields = useQueryFields(connectionId, view.text);
  const savedId = tab.saved?.id;
  const remembered = useFieldMemory((s) =>
    savedId === undefined ? undefined : s.bySaved[savedId],
  );
  const fieldValues = useMemo(
    () => ({ ...remembered, ...view.fieldValues }),
    [remembered, view.fieldValues],
  );
  const [asked, setAsked] = useState<{ name: string } | null>(null);
  /** The values `sql` needs, or `null` when one has to be filled in first: that box gets the cursor. */
  const valuesFor = useCallback(
    async (sql: string): Promise<FieldValue[] | null> => {
      if (!mayHaveFields(sql)) return [];
      const found = await commands.queryFields(connectionId, sql);
      const values = {
        ...(savedId === undefined ? {} : useFieldMemory.getState().bySaved[savedId]),
        ...useQueryViews.getState().views[tab.id]?.fieldValues,
      };
      const missing = found.find((field) => isMissing(field, values));
      setAsked(missing ? { name: missing.name } : null);
      return missing ? null : toSend(found, values);
    },
    [connectionId, tab.id, savedId],
  );

  const run = useCallback(
    async (sql: string, base: number) => {
      const busy = () => useQueryViews.getState().views[tab.id]?.running === true;
      if (busy()) return;
      let fields: FieldValue[];

      // Confirm and Touch ID modes ask first when something in the script changes data or schema.
      try {
        const values = await valuesFor(sql);
        if (!values) return;
        fields = values;
        if (
          !(await approveChangingSql(sql, {
            connectionId,
            tabId: tab.id,
            safeMode,
            connectionName,
            fields,
            approve,
          }))
        )
          return;
      } catch (error) {
        update({ runError: errorMessage(error) });
        return;
      }

      // Return was pressed twice, and the first one is on its way.
      if (busy()) return;
      editor.current?.clearError();
      runStarts(tab.id);
      if (savedId !== undefined && fields.length > 0) {
        const values = Object.fromEntries(fields.map((f) => [f.name, f.value]));
        useFieldMemory.getState().remember(savedId, values);
      }
      const id = nextRunId();
      // Read when they are changed: the text, and the marks with it, may be edited meanwhile.
      const marks = () => useQueryViews.getState().views[tab.id]?.marks ?? NO_MARKS;
      try {
        const spans = await commands.splitSql(sql);
        update({ marks: startMarks(marks(), id, base, sql, spans) });
        const result = await commands.runQuery(connectionId, tab.id, sql, fields);
        // What was run is in the history now.
        void queryClient.invalidateQueries({ queryKey: historyKey });
        const failed = result.statements[result.statements.length - 1];
        runEnds(tab.id, failed?.outcome.kind === "error", {
          lastRun: { id, result, base, sql, fields },
          marks: finishMarks(marks(), id, result.statements),
          resultTab: pickTab(result.statements),
          transaction: result.transaction.state,
          transactionLost: result.transaction.lost,
        });
        // A failed statement: put the cursor where the server pointed (if the tab is in front).
        if (failed?.outcome.kind === "error" && failed.outcome.offset !== null) {
          showError(base + failed.outcome.offset, failed.outcome.error, sql);
        }
      } catch (error) {
        runEnds(tab.id, true, {
          runError: errorMessage(error),
          marks: dropRun(marks(), id),
        });
      }
    },
    [
      connectionId,
      tab.id,
      savedId,
      update,
      safeMode,
      connectionName,
      approve,
      queryClient,
      showError,
      valuesFor,
    ],
  );

  /** The selection, or the statement the cursor is in; `null` if the editor has no SQL. */
  const pickStatement = useCallback(async (): Promise<{ sql: string; base: number } | null> => {
    const { text, from, to } = editor.current?.snapshot() ?? { text: view.text, from: 0, to: 0 };
    if (to > from) return { sql: text.slice(from, to), base: from };
    const range = await commands.statementAt(text, from);
    return range ? { sql: text.slice(range.start, range.end), base: range.start } : null;
  }, [view.text]);

  const onRun = useCallback(
    async (mode: RunMode) => {
      if (mode === "all") {
        const { text } = editor.current?.snapshot() ?? { text: view.text };
        return void run(text, 0);
      }
      const picked = await pickStatement();
      if (picked) void run(picked.sql, picked.base);
      else
        update({ runError: "There is no SQL to run: the editor is empty or only has comments." });
    },
    [run, update, view.text, pickStatement],
  );

  /** Return in the box of a field: run the statement it is in, the one at the cursor if it can. */
  const runField = async (name: string) => {
    try {
      const { text } = editor.current?.snapshot() ?? view;
      const uses = (await commands.queryFields(connectionId, text)).find(
        (field) => field.name === name,
      )?.uses;
      if (!uses) return;
      const isIn = (from: number, to: number) => uses.some((use) => use >= from && use < to);
      const picked = await pickStatement();
      if (picked && isIn(picked.base, picked.base + picked.sql.length)) {
        return void run(picked.sql, picked.base);
      }
      const span = (await commands.splitSql(text)).find((s) => isIn(s.start, s.end));
      if (span) void run(text.slice(span.start, span.end), span.start);
    } catch (error) {
      update({ runError: errorMessage(error) });
    }
  };

  /** Explain the statement at the cursor (or the selection); with `analyze`, run it for real. */
  const explain = useCallback(
    async (analyze: boolean) => {
      if (useQueryViews.getState().views[tab.id]?.running) return;
      const picked = await pickStatement();
      if (!picked) {
        update({
          runError: "There is no SQL to explain: the editor is empty or only has comments.",
        });
        return;
      }

      let fields: FieldValue[];
      try {
        const values = await valuesFor(picked.sql);
        if (!values) return;
        fields = values;
      } catch (error) {
        update({ runError: errorMessage(error) });
        return;
      }

      // Analyze runs the statement (and rolls it back): the safe modes ask first for one that changes things.
      if (analyze && (safeMode === "confirm" || safeMode === "touch-id")) {
        try {
          const changing = (await commands.classifySql(picked.sql)).find((s) => s.kind !== "read");
          if (changing) {
            const text = picked.sql.replace(/\s+/g, " ").trim();
            const ok = await approve({
              title: `Analyze a statement that changes ${connectionName}?`,
              lines: [
                cutText(text, 80),
                ...(fields.length > 0 ? [`With ${inWords(fields)}`] : []),
                "It runs for real inside a transaction that is rolled back afterwards.",
              ],
              confirm: `Run on ${connectionName}`,
              reason: `analyze SQL that changes ${connectionName}`,
            });
            if (!ok) return;
          }
        } catch (error) {
          update({ runError: errorMessage(error) });
          return;
        }
      }

      editor.current?.clearError();
      runStarts(tab.id);
      try {
        const result = await commands.explainQuery(
          connectionId,
          tab.id,
          picked.sql,
          analyze,
          fields,
        );
        const of = JSON.stringify([picked.sql.replace(/\s+/g, " ").trim(), fields]);
        const last = useQueryViews.getState().views[tab.id]?.plan;
        const comparable = last?.of === of && last.analyze === analyze;
        // An error in between (a typo in the index) doesn't lose the plan to compare with.
        const before = !comparable
          ? null
          : last.run.outcome.kind === "plan"
            ? last.run
            : last.before;
        runEnds(tab.id, result.outcome.kind === "error", {
          plan: { id: nextRunId(), analyze, base: picked.base, run: result, of, before },
          resultTab: { kind: "plan" },
        });
        if (result.outcome.kind === "error" && result.outcome.offset !== null) {
          showError(picked.base + result.outcome.offset, result.outcome.error, picked.sql);
        }
      } catch (error) {
        runEnds(tab.id, true, { runError: errorMessage(error) });
      }
    },
    [
      connectionId,
      tab.id,
      update,
      safeMode,
      connectionName,
      approve,
      pickStatement,
      showError,
      valuesFor,
    ],
  );

  /** `COMMIT` or `ROLLBACK` the tab's transaction. */
  const endTransaction = useCallback(
    async (commit: boolean) => {
      if (useQueryViews.getState().views[tab.id]?.running) return;
      try {
        const status = await (commit ? commands.commitQueryTab : commands.rollbackQueryTab)(
          connectionId,
          tab.id,
        );
        update({ transaction: status.state, transactionLost: status.lost, runError: null });
      } catch (error) {
        update({ runError: errorMessage(error) });
        // A COMMIT can fail and still end the transaction (a deferred constraint): ask where it stands.
        void commands
          .queryTabTransaction(connectionId, tab.id)
          .then((status) => update({ transaction: status.state }))
          .catch(() => undefined);
      }
    },
    [connectionId, tab.id, update],
  );

  const stop = useCallback(() => void stopRun(connectionId, tab.id), [connectionId, tab.id]);

  const nameAndSave = useCallback(
    (sql: string, tied: boolean, name?: string) => {
      const text = sql.trim();
      if (text === "") {
        update({ runError: "There is no SQL to save: write something in the editor first." });
        return;
      }
      setSaving({
        tied,
        draft: {
          id: null,
          name: name ?? suggestName(text),
          folder: "",
          description: "",
          sql: text,
          forThisConnection: true,
        },
      });
    },
    [update],
  );
  /** From the history: another text than the tab's, so the tab doesn't become it. */
  const saveSql = useCallback((sql: string) => nameAndSave(sql, false), [nameAndSave]);

  /** ⇧⌘S: a new saved query, of the selection or of everything. */
  const saveQueryAs = useCallback(() => {
    const { text, from, to } = editor.current?.snapshot() ?? { text: "", from: 0, to: 0 };
    const part = to > from && text.slice(from, to).trim() !== text.trim();
    nameAndSave(part ? text.slice(from, to) : text, !part);
  }, [nameAndSave]);

  const saveMutation = useSaveQuery();
  const origin = tab.saved;
  const writeBack = async (query: SavedQuery, sql: string) => {
    const saved = await saveMutation.mutateAsync({ ...query, sql: sql.trim() });
    tieTo(saved);
    notify(`Saved ${saved.name}`, { id: `saved:${saved.id}` });
  };
  const tieTo = ({ id, name, sql }: SavedQuery) => {
    useFieldMemory.getState().startWith(id, fieldValues);
    useTabsStore.getState().setSaved(tab.id, { id, name, version: versionOf(sql) });
  };

  /** ⌘S: write the saved query this tab came from. The first time it needs a name. */
  const saveQuery = async () => {
    const { text } = editor.current?.snapshot() ?? view;
    if (!origin || text.trim() === "") {
      saveQueryAs();
      return;
    }
    try {
      // Read now: another tab or window may have changed it since it was opened here.
      const stored = await commands.listSavedQueries(null);
      const query = stored.find((q) => q.id === origin.id);
      const step = saveStep(origin, stored, text);
      if (step === "ask" && query) setClash({ query, sql: text });
      else if (step === "write" && query) await writeBack(query, text);
      else nameAndSave(text, true, origin.name); // it was deleted
    } catch (error) {
      update({ runError: errorMessage(error) });
    }
  };

  // Save the query, and stop what is running: wherever the focus is (the editor included). Run,
  // format and explain are also the editor's own keys; here they are for the menu bar (and for
  // the keys when the focus is elsewhere in the tab).
  useShortcut("query.save", () => void saveQuery());
  useShortcut("query.saveAs", () => saveQueryAs());
  useShortcut("editor.run", () => void onRun("current"));
  useShortcut("editor.runAll", () => void onRun("all"));
  useShortcut("editor.format", () => editor.current?.format());
  useShortcut("query.explain", () => void explain(false));
  useShortcut("query.analyze", () => void explain(true));
  useShortcut("query.export", async () => {
    const picked = await pickStatement();
    if (picked) {
      try {
        const values = await valuesFor(picked.sql);
        if (values) setExporting({ sql: picked.sql, fields: values });
      } catch (error) {
        update({ runError: errorMessage(error) });
      }
    } else
      update({ runError: "There is no SQL to export: the editor is empty or only has comments." });
  });
  useShortcut("query.stop", () => stop(), { enabled: view.running });
  useShortcut("query.commit", () => void endTransaction(true), {
    enabled: canCommit(view.transaction) && !view.running,
  });
  useShortcut("query.rollback", () => void endTransaction(false), {
    enabled: holdsTransaction(view.transaction) && !view.running,
  });

  // Drag the bar between the editor and the results: up and down, or left and right.
  const horizontal = view.layout === "right";
  /** The results always keep a fair share. The same limits as the editor's classes below. */
  const mostEditor = () => {
    const { clientWidth = 0, clientHeight = 0 } = body.current ?? {};
    return horizontal
      ? Math.min(clientWidth - MIN_RESULTS_WIDTH, clientWidth * 0.6)
      : Math.min(clientHeight - MIN_RESULTS, clientHeight * 0.7);
  };

  const pin = (index: number) => {
    const run = view.lastRun;
    const statement = run?.result.statements[index];
    if (!run || statement?.outcome.kind !== "rows") return;
    const { statements } = run.result;
    const at = resultsOf(statements).findIndex((r) => r.index === index);
    const title = resultTitles(run.sql, statements)[at] ?? "Result";
    const kept: PinnedResult = {
      id: nextRunId(),
      title: tellApart([...view.pinned.map((p) => p.title), title]).at(-1) ?? title,
      outcome: statement.outcome,
      durationMs: statement.durationMs,
      sql: run.sql.slice(statement.range.start, statement.range.end),
    };
    update({ pinned: [...view.pinned, kept], resultTab: { kind: "pinned", id: kept.id } });
  };
  const unpin = (id: number) => {
    const pinned = view.pinned.filter((p) => p.id !== id);
    const gone = view.resultTab.kind === "pinned" && view.resultTab.id === id;
    update({
      pinned,
      ...(view.beside === id ? { beside: null } : {}),
      ...(gone ? { resultTab: pickTab(view.lastRun?.result.statements ?? []) } : {}),
    });
  };

  const goToError = (index: number) => {
    const statement = view.lastRun?.result.statements[index];
    if (view.lastRun && statement?.outcome.kind === "error" && statement.outcome.offset !== null) {
      showError(
        view.lastRun.base + statement.outcome.offset,
        statement.outcome.error,
        view.lastRun.sql,
      );
      editor.current?.focus();
    }
  };
  /** Rows have a tab of their own; anything else is told in Messages. */
  const openResult = (index: number) => {
    const rows = view.lastRun?.result.statements[index]?.outcome.kind === "rows";
    update({ resultTab: rows ? { kind: "result", index } : { kind: "messages" } });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {exporting && (
        <Suspense fallback={null}>
          <ExportDialog
            connectionId={connectionId}
            seed={{ kind: "query", ...exporting }}
            onClose={() => setExporting(null)}
          />
        </Suspense>
      )}
      <div className="flex min-h-0 flex-1">
        {view.historyOpen && (
          <RightPanel>
            <HistoryPanel
              connectionId={connectionId}
              connectionName={connectionName}
              onInsert={(sql) => editor.current?.insertText(sql)}
              onSave={saveSql}
              onClose={() => update({ historyOpen: false })}
            />
          </RightPanel>
        )}
        <div
          ref={body}
          // Side by side the two share one card, so the tab strip above still has something under it.
          className={cn(
            "group/split flex min-h-0 min-w-0 flex-1",
            horizontal ? "flex-row panel rounded-t-none border-t-0" : "flex-col",
          )}
        >
          <div
            style={horizontal ? { width: view.editorWidth } : { height: view.editorHeight }}
            className={cn(
              "shrink-0 overflow-hidden",
              // The results always keep a fair share, however small the window gets.
              horizontal
                ? "max-w-[60%] group-has-[[data-dragged]]/split:max-w-none"
                : "max-h-[70%] panel rounded-t-none border-t-0 group-has-[[data-dragged]]/split:max-h-none",
            )}
          >
            <SqlEditor
              ref={editor}
              initialText={view.text}
              initialSelection={view.selection}
              onTextChange={(text) => update({ text })}
              onSelectionChange={(selection) => update({ selection })}
              onRun={(mode) => void onRun(mode)}
              completion={completion}
              savedQueries={savedQueries.data}
              margin={{
                marks: view.marks,
                onMarksChange: (marks) => update({ marks }),
                shown: view.resultTab.kind === "result" ? view.resultTab.index : null,
                onRun: (from, to) => {
                  const { text } = editor.current?.snapshot() ?? { text: view.text };
                  void run(text.slice(from, to), from);
                },
                onOpen: openResult,
              }}
              onFormatError={(message) => update({ runError: message })}
            />
          </div>

          <Splitter
            label="Resize editor"
            size={horizontal ? view.editorWidth : view.editorHeight}
            usual={horizontal ? 560 : 240}
            min={horizontal ? MIN_EDITOR_WIDTH : MIN_EDITOR}
            max={mostEditor}
            grows={horizontal ? "right" : "down"}
            onSize={(size) => update(horizontal ? { editorWidth: size } : { editorHeight: size })}
            // Side by side a line parts the two; else the canvas between the cards is the handle.
            className={cn("relative shrink-0", horizontal && "border-l")}
          />

          <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !horizontal && "panel")}>
            {fields.length > 0 && (
              <FieldRow
                fields={fields}
                values={fieldValues}
                asked={asked}
                refused={refusedField(view.lastRun, fieldValues)}
                onChange={(name, value) =>
                  update({
                    fieldValues: {
                      ...useQueryViews.getState().views[tab.id]?.fieldValues,
                      [name]: value,
                    },
                  })
                }
                onRun={(name) => void runField(name)}
              />
            )}
            {view.transactionLost && (
              <div
                role="alert"
                className="flex shrink-0 items-center gap-2 border-b bg-warning-solid/10 px-3 py-1.5 text-xs text-warning"
              >
                <span className="min-w-0 flex-1">{TRANSACTION_LOST}</span>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => update({ transactionLost: false })}
                >
                  Dismiss
                </Button>
              </div>
            )}
            <div className="relative min-h-0 flex-1">
              {/* How the run ended. An error is said where it is shown. */}
              <p role="status" className="sr-only">
                {view.running ? "" : view.lastRun && spokenRun(view.lastRun.result)}
              </p>
              <RunningNote
                connectionId={connectionId}
                tabId={tab.id}
                startedAt={view.startedAt}
                stopping={view.stopping}
                onStop={stop}
              />
              <ResultsPane
                run={view.lastRun}
                pinned={view.pinned}
                plan={view.plan}
                tab={view.resultTab}
                running={view.running}
                runError={view.runError}
                onTab={(resultTab) => update({ resultTab })}
                charts={view.charts}
                onChart={(key, chart) =>
                  update({
                    charts: { ...useQueryViews.getState().views[tab.id]?.charts, [key]: chart },
                  })
                }
                onPin={pin}
                onUnpin={unpin}
                beside={view.beside}
                onBeside={(beside) => {
                  // Beside itself there is nothing to compare: the last result comes to the front.
                  const { resultTab } = view;
                  const same = resultTab.kind === "pinned" && resultTab.id === beside;
                  const front =
                    resultTab.kind === "result" || (resultTab.kind === "pinned" && !same);
                  update({
                    beside,
                    ...(beside === null || front
                      ? {}
                      : { resultTab: pickTab(view.lastRun?.result.statements ?? []) }),
                  });
                }}
                onExport={(sql) => setExporting({ sql, fields: view.lastRun?.fields ?? [] })}
                onClosePlan={() =>
                  update({
                    plan: null,
                    ...(view.resultTab.kind === "plan"
                      ? { resultTab: pickTab(view.lastRun?.result.statements ?? []) }
                      : {}),
                  })
                }
                onGoToPlanError={() => {
                  const failed = view.plan;
                  if (failed?.run.outcome.kind === "error" && failed.run.outcome.offset !== null) {
                    showError(
                      failed.base + failed.run.outcome.offset,
                      failed.run.outcome.error,
                      editor.current?.snapshot().text ?? "",
                    );
                    editor.current?.focus();
                  }
                }}
                onGoToError={goToError}
              />
            </div>
          </div>
        </div>
      </div>

      {saving && (
        <SaveQueryDialog
          draft={saving.draft}
          onSaved={saving.tied ? tieTo : undefined}
          connectionId={connectionId}
          connectionName={connectionName}
          folders={folders}
          onClose={() => {
            setSaving(null);
            editor.current?.focus();
          }}
        />
      )}
      {clash && (
        <OverwriteDialog
          query={clash.query}
          onOverwrite={() => {
            setClash(null);
            writeBack(clash.query, clash.sql).catch((error: unknown) =>
              update({ runError: errorMessage(error) }),
            );
          }}
          onSaveAsNew={() => {
            setClash(null);
            nameAndSave(clash.sql, true);
          }}
          onClose={() => setClash(null)}
        />
      )}
    </div>
  );
}
