import { useQuery } from "@tanstack/react-query";
import {
  FileDownIcon,
  Loader2Icon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { NotebookCellView, type CellActions } from "@/features/notebook/NotebookCellView";
import {
  addCell,
  moveCell,
  placeCell,
  removeCell,
  setCellKind,
  setCellResult,
  setCellText,
  setTitle,
} from "@/features/notebook/notebookEdit";
import { markdownFileName, notebookToMarkdown } from "@/features/notebook/notebookMarkdown";
import { saveNotebook, useNotebookDocs } from "@/features/notebook/notebookDocs";
import type { NotebookCell } from "@/features/notebook/notebookFile";
import { failedResult, toNotebookResult } from "@/features/notebook/notebookRun";
import { buildIndex } from "@/features/query/completion/suggest";
import { historyKey } from "@/features/query/history/useHistory";
import {
  canCommit,
  holdsTransaction,
  TRANSACTION_LOST,
  transactionHint,
  transactionLabel,
} from "@/features/query/transaction";
import { useQueryView, useQueryViews } from "@/features/query/queryViews";
import { approveChangingSql } from "@/features/safety/approveSql";
import { useWriteApproval } from "@/features/safety/approval";
import { useShortcut } from "@/features/shortcuts/registry";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { fileName, revealFile } from "@/lib/revealFile";
import { commands } from "@/lib/ipc";
import { pickSavePath } from "@/lib/pickFile";
import { queryClient } from "@/lib/queryClient";
import { useSortable } from "@/lib/useSortable";
import type { NotebookTab } from "@/stores/tabs";

/** A notebook: Markdown and SQL cells, each SQL cell with the result it last gave. */
export function NotebookView({ connectionId, tab }: { connectionId: string; tab: NotebookTab }) {
  const doc = useNotebookDocs((s) => s.docs[tab.id]);
  const { load, create, edit, patch } = useNotebookDocs.getState();
  const [active, setActive] = useState<string | null>(null);
  const { mode: safeMode, name: connectionName, approve } = useWriteApproval(connectionId);

  // The file is read once, when the tab first shows; a new notebook starts empty.
  useEffect(() => {
    if (tab.path) void load(tab.id, tab.path);
    else create(tab.id);
    // `tab.path` changes when a new notebook is saved: the notebook is already here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  const schema = useQuery({
    queryKey: ["schema", connectionId, "completion"],
    queryFn: () => commands.completionSchema(connectionId),
    staleTime: 5 * 60_000,
  });
  const completion = useMemo(() => (schema.data ? buildIndex(schema.data) : null), [schema.data]);

  const runCells = useCallback(
    async (ids: readonly string[], approved: boolean) => {
      const book = useNotebookDocs.getState().docs[tab.id];
      if (!book || book.running !== null) return;
      const cells = ids.flatMap((id) => {
        const cell = book.notebook.cells.find((c) => c.id === id);
        return cell && cell.kind === "sql" && cell.text.trim() !== "" ? [cell] : [];
      });
      if (cells.length === 0) return;

      if (!approved) {
        try {
          // Each cell as it will be sent, never joined into one text.
          const texts = cells.map((c) => c.text);
          if (
            !(await approveChangingSql(texts, {
              connectionId,
              tabId: tab.id,
              safeMode,
              connectionName,
              approve,
            }))
          )
            return;
        } catch (error) {
          for (const cell of cells) {
            edit(tab.id, (n) =>
              setCellResult(n, cell.id, failedResult(errorMessage(error), new Date(), cell.text)),
            );
          }
          return;
        }
      }

      for (const cell of cells) {
        // What was approved is what runs. A tab that was closed, or a cell that was removed,
        // turned into text or edited since, ends the run: that SQL was not approved.
        const now = useNotebookDocs
          .getState()
          .docs[tab.id]?.notebook.cells.find((c) => c.id === cell.id);
        if (!now || now.kind !== "sql" || now.text !== cell.text) break;
        patch(tab.id, { running: cell.id });
        const text = cell.text;
        let failed: boolean;
        try {
          const run = await commands.runQuery(connectionId, tab.id, text, null);
          void queryClient.invalidateQueries({ queryKey: historyKey });
          // The same transaction rules as a query tab: BEGIN carries over to the next cell.
          useQueryViews.getState().update(tab.id, {
            transaction: run.transaction.state,
            transactionLost: run.transaction.lost,
          });
          const result = toNotebookResult(run, new Date(), text);
          failed = result.error !== null;
          edit(tab.id, (n) => setCellResult(n, cell.id, result));
        } catch (error) {
          failed = true;
          edit(tab.id, (n) =>
            setCellResult(n, cell.id, failedResult(errorMessage(error), new Date(), text)),
          );
        }
        patch(tab.id, { running: null });
        // "Run all" stops at the first cell that fails.
        if (failed) break;
      }
    },
    [tab.id, connectionId, safeMode, connectionName, approve, edit, patch],
  );

  const cellList = useRef<HTMLDivElement>(null);
  const sortable = useSortable(cellList, {
    axis: "y",
    onMove: (id, to) => edit(tab.id, (n) => placeCell(n, id, to)),
  });

  const actions: CellActions = useMemo(
    () => ({
      activate: setActive,
      setText: (id, text) => edit(tab.id, (n) => setCellText(n, id, text)),
      setKind: (id, kind) => edit(tab.id, (n) => setCellKind(n, id, kind)),
      run: (id) => void runCells([id], false),
      runFrom: (id) => {
        const cells = useNotebookDocs.getState().docs[tab.id]?.notebook.cells ?? [];
        const from = cells.findIndex((c) => c.id === id);
        if (from !== -1)
          void runCells(
            cells.slice(from).map((c) => c.id),
            false,
          );
      },
      move: (id, direction) => edit(tab.id, (n) => moveCell(n, id, direction)),
      remove: (id) => {
        edit(tab.id, (n) => removeCell(n, id));
        setActive((now) => (now === id ? null : now));
      },
    }),
    [edit, tab.id, runCells],
  );

  const add = (kind: NotebookCell["kind"], afterId: string | null) => {
    let created: string | null = null;
    edit(tab.id, (n) => {
      const next = addCell(n, kind, afterId);
      created = next.id;
      return next.notebook;
    });
    if (created) setActive(created);
  };

  const { view: queryView, update: updateView } = useQueryView(tab.id);
  /** `COMMIT` or `ROLLBACK` the notebook's transaction. */
  const endTransaction = useCallback(
    async (commit: boolean) => {
      if (useNotebookDocs.getState().docs[tab.id]?.running) return;
      try {
        const status = await (commit ? commands.commitQueryTab : commands.rollbackQueryTab)(
          connectionId,
          tab.id,
        );
        updateView({ transaction: status.state, transactionLost: status.lost });
        patch(tab.id, { saveError: null });
      } catch (error) {
        patch(tab.id, { saveError: errorMessage(error) });
        // A COMMIT can fail and still end the transaction (a deferred constraint): ask where it stands.
        void commands
          .queryTabTransaction(connectionId, tab.id)
          .then((status) => updateView({ transaction: status.state }))
          .catch(() => undefined);
      }
    },
    [connectionId, tab.id, updateView, patch],
  );
  const holding = holdsTransaction(queryView.transaction);
  useShortcut("query.commit", () => void endTransaction(true), {
    enabled: canCommit(queryView.transaction) && !(doc?.running ?? null),
  });
  useShortcut("query.rollback", () => void endTransaction(false), {
    enabled: holding && !(doc?.running ?? null),
  });

  /** Write the notebook as a Markdown document to a file the person picks. */
  const exportMarkdown = useCallback(async () => {
    const book = useNotebookDocs.getState().docs[tab.id]?.notebook;
    if (!book) return;
    try {
      const chosen = await pickSavePath(
        "Export the notebook as Markdown",
        markdownFileName(book.title),
        "md",
      );
      if (chosen === null) return;
      const path = /\.(md|markdown)$/i.test(chosen) ? chosen : `${chosen}.md`;
      await commands.saveNotebookMarkdown(path, notebookToMarkdown(book));
      patch(tab.id, { notice: null });
      notify(`Exported ${fileName(path)}`, {
        action: { label: "Show in Finder", onClick: () => void revealFile(path) },
      });
    } catch (error) {
      patch(tab.id, { notice: `Not exported: ${errorMessage(error)}` });
    }
  }, [tab.id, patch]);

  const save = useCallback(() => {
    // An open Markdown box holds its text in the notebook already; nothing to flush.
    void saveNotebook(tab.id);
  }, [tab.id]);
  useShortcut("notebook.save", save);

  if (!doc || doc.status === "loading") {
    return (
      <p className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" /> Opening the notebook…
      </p>
    );
  }
  if (doc.status === "error") {
    return (
      <div role="alert" className="mx-auto flex max-w-lg flex-col gap-2 p-8 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <TriangleAlertIcon className="size-4 text-destructive" /> The notebook can't be opened
        </p>
        <p className="text-muted-foreground">{doc.error}</p>
        <p className="font-mono text-xs break-all text-muted-foreground">{tab.path}</p>
      </div>
    );
  }

  const { notebook } = doc;
  const sqlCount = notebook.cells.filter((c) => c.kind === "sql").length;
  const busy = doc.running !== null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <input
          key={notebook.title}
          defaultValue={notebook.title}
          aria-label="Title of the notebook"
          maxLength={200}
          onBlur={(e) => edit(tab.id, (n) => setTitle(n, e.target.value))}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="min-w-0 flex-1 rounded bg-transparent px-1 text-base font-semibold outline-none focus:ring-1 focus:ring-ring"
        />
        {doc.dirty && (
          <span className="text-xs text-muted-foreground" aria-label="Unsaved changes">
            Unsaved
          </span>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || sqlCount === 0}
          onClick={() =>
            void runCells(
              notebook.cells.map((c) => c.id),
              false,
            )
          }
          title="Run every SQL cell, top to bottom"
        >
          <PlayIcon /> Run all
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void exportMarkdown()}
          title="Write the notebook as a Markdown document"
        >
          <FileDownIcon /> Export
        </Button>
        <Button type="button" size="sm" disabled={doc.saving} onClick={save} title="Save (⌘S)">
          {doc.saving ? <Loader2Icon className="animate-spin" /> : <SaveIcon />} Save
        </Button>
      </div>

      {queryView.transactionLost && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b bg-warning-solid/10 px-4 py-1.5 text-xs text-warning"
        >
          <span className="min-w-0 flex-1">{TRANSACTION_LOST}</span>
          <Button size="xs" variant="ghost" onClick={() => updateView({ transactionLost: false })}>
            Dismiss
          </Button>
        </div>
      )}
      {holding && (
        <div
          role="status"
          className={
            queryView.transaction === "failed"
              ? "flex items-center gap-2 border-b bg-danger-solid/10 px-4 py-1.5 text-xs text-danger"
              : "flex items-center gap-2 border-b bg-warning-solid/10 px-4 py-1.5 text-xs text-warning"
          }
        >
          <span className="min-w-0 flex-1">
            {transactionLabel(queryView.transaction)}. {transactionHint(queryView.transaction)} The
            cells of this notebook share it.
          </span>
          {canCommit(queryView.transaction) && (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void endTransaction(true)}
            >
              Commit
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void endTransaction(false)}
          >
            Roll back
          </Button>
        </div>
      )}
      {(doc.notice || doc.saveError) && (
        <p
          role={doc.saveError ? "alert" : "status"}
          className="border-b bg-muted px-4 py-1.5 text-xs text-muted-foreground"
        >
          {doc.saveError ? `Not saved: ${doc.saveError}` : doc.notice}
        </p>
      )}
      {notebook.connection && (
        <p className="border-b px-4 py-1 text-[11px] text-muted-foreground">
          Written for {notebook.connection.name}
          {notebook.connection.database ? ` · ${notebook.connection.database}` : ""}. Its cells run
          on the connection in front.
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        <div
          ref={cellList}
          className="mx-auto flex max-w-4xl flex-col gap-1 px-4 py-4"
          {...sortable}
        >
          {notebook.cells.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              The notebook is empty. Add a cell to start.
            </p>
          )}
          {notebook.cells.map((cell, index) => (
            <div
              key={cell.id}
              data-sort={cell.id}
              className="flex flex-col gap-1 data-dragged:relative data-dragged:z-10 data-dragged:*:first:shadow-lg"
            >
              <NotebookCellView
                cell={cell}
                index={index}
                count={notebook.cells.length}
                active={active === cell.id}
                running={doc.running === cell.id}
                busy={busy}
                completion={completion}
                actions={actions}
              />
              <AddRow onAdd={(kind) => add(kind, cell.id)} />
            </div>
          ))}
          {notebook.cells.length === 0 && <AddRow always onAdd={(kind) => add(kind, null)} />}
        </div>
      </div>
    </div>
  );
}

/** "+ SQL  + Text" between cells: faint until the pointer or focus is near. */
function AddRow({
  onAdd,
  always = false,
}: {
  onAdd: (kind: NotebookCell["kind"]) => void;
  always?: boolean;
}) {
  return (
    <div
      className={
        always
          ? "flex justify-center gap-1"
          : "flex justify-center gap-1 opacity-30 transition-opacity focus-within:opacity-100 hover:opacity-100"
      }
    >
      <Button type="button" size="xs" variant="ghost" onClick={() => onAdd("sql")}>
        <PlusIcon /> SQL
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={() => onAdd("markdown")}>
        <PlusIcon /> Text
      </Button>
    </div>
  );
}
