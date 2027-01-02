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
import {
  CELL_COMMANDS,
  canDo,
  cellEntries,
  type CellCommand,
} from "@/features/notebook/cellCommands";
import { NotebookCellView, type CellActions } from "@/features/notebook/NotebookCellView";
import {
  addCell,
  moveCell,
  placeCell,
  removeCell,
  restoreCell,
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
import { keyText } from "@/features/shortcuts/keys";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { useShortcut, useShortcutGroup } from "@/features/shortcuts/registry";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { fileName } from "@/lib/paths";
import { revealFile } from "@/lib/revealFile";
import { commands } from "@/lib/ipc";
import { pickSavePath } from "@/lib/pickFile";
import { queryClient } from "@/lib/queryClient";
import { useSortable } from "@/lib/useSortable";
import { cn } from "@/lib/utils";
import { words } from "@/lib/words";
import type { NotebookTab } from "@/stores/tabs";

/** A notebook: Markdown and SQL cells, each SQL cell with the result it last gave. */
export function NotebookView({ connectionId, tab }: { connectionId: string; tab: NotebookTab }) {
  const doc = useNotebookDocs((s) => s.docs[tab.id]);
  const { load, create, edit, patch } = useNotebookDocs.getState();
  /** The cell that the keys and ⌘K are about, and whether it is written in. */
  const [chosen, setChosen] = useState<{ id: string; editing: boolean } | null>(null);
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

  const add = useCallback(
    (kind: NotebookCell["kind"], after: string | "start" | null) => {
      let created: string | null = null;
      edit(tab.id, (n) => {
        const next = addCell(n, kind, after === "start" ? null : after);
        created = next.id;
        return after === "start" && next.id ? placeCell(next.notebook, next.id, 0) : next.notebook;
      });
      if (created) setChosen({ id: created, editing: true });
    },
    [edit, tab.id],
  );

  const act = useCallback(
    (id: string, command: CellCommand) => {
      const cells = useNotebookDocs.getState().docs[tab.id]?.notebook.cells ?? [];
      const at = cells.findIndex((c) => c.id === id);
      const cell = cells[at];
      if (!cell) return;
      switch (command) {
        case "notebook.runCell":
          return void runCells([id], false);
        case "notebook.runFrom":
          return void runCells(
            cells.slice(at).map((c) => c.id),
            false,
          );
        case "notebook.addSql":
          return add("sql", id);
        case "notebook.addText":
          return add("markdown", id);
        case "notebook.turnInto":
          return edit(tab.id, (n) => setCellKind(n, id, cell.kind === "sql" ? "markdown" : "sql"));
        case "notebook.cellUp":
          return edit(tab.id, (n) => moveCell(n, id, -1));
        case "notebook.cellDown":
          return edit(tab.id, (n) => moveCell(n, id, 1));
        case "notebook.deleteCell":
          edit(tab.id, (n) => removeCell(n, id));
          setChosen((now) => (now?.id === id ? null : now));
          if (cell.text.trim() === "") return;
          return notify(cell.kind === "sql" ? "Deleted a SQL cell" : "Deleted text", {
            action: {
              label: "Undo",
              onClick: () => edit(tab.id, (n) => restoreCell(n, cell, at)),
            },
          });
      }
    },
    [add, edit, runCells, tab.id],
  );

  const actions: CellActions = useMemo(
    () => ({
      choose: (id, editing) => setChosen({ id, editing }),
      setText: (id, text) => edit(tab.id, (n) => setCellText(n, id, text)),
      act,
    }),
    [edit, tab.id, act],
  );

  // The keys and ⌘K are about the chosen cell, and offer only what can be done with it now.
  const cells = doc?.notebook.cells ?? [];
  const chosenAt = cells.findIndex((c) => c.id === chosen?.id);
  const chosenCell = cells[chosenAt];
  const possible = chosenCell
    ? cellEntries(chosenCell, chosenAt, cells.length, (doc?.running ?? null) !== null)
    : [];
  useShortcutGroup(
    CELL_COMMANDS.filter((id) => canDo(possible, id)),
    (id) => {
      const command = CELL_COMMANDS.find((c) => c === id);
      if (!chosenCell || !command) return false;
      act(chosenCell.id, command);
      return true;
    },
    { enabled: possible.length > 0 },
  );
  const canRunAll = doc?.running === null && cells.some((c) => c.kind === "sql");
  const runAll = () =>
    void runCells(
      cells.map((c) => c.id),
      false,
    );
  useShortcut("notebook.runAll", runAll, { enabled: canRunAll });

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
        action: { label: words("Show in Finder"), onClick: () => void revealFile(path) },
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
          disabled={!canRunAll}
          onClick={runAll}
          title={`Run every SQL cell, top to bottom (${shortcutLabel("notebook.runAll")})`}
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
        <Button
          type="button"
          size="sm"
          disabled={doc.saving}
          onClick={save}
          title={keyText("Save (⌘S)")}
        >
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
        <p className="border-b px-4 py-1 text-2xs text-muted-foreground">
          Written for {notebook.connection.name}
          {notebook.connection.database ? `, ${notebook.connection.database}` : ""}. Its cells run
          on the connection in front.
        </p>
      )}

      <div
        className="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-auto [--cell:color-mix(in_oklab,var(--muted)_55%,var(--background))]"
        // A press beside the cells leaves the one that was chosen.
        onPointerDown={(e) => {
          if (!(e.target as Element).closest("[data-sort]")) setChosen(null);
        }}
      >
        <div
          ref={cellList}
          className="mx-auto flex max-w-4xl flex-col px-10 pt-2 pb-16"
          {...sortable}
        >
          {cells.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
              <p>The notebook is empty. Start with a query, or with a few words.</p>
              <AddButtons onAdd={(kind) => add(kind, null)} />
            </div>
          ) : (
            <AddLine onAdd={(kind) => add(kind, "start")} />
          )}
          {cells.map((cell, index) => (
            <div
              key={cell.id}
              data-sort={cell.id}
              className="flex flex-col data-lifted:relative data-lifted:z-20 data-lifted:*:first:bg-background data-lifted:*:first:shadow-md data-lifted:*:first:ring-1 data-lifted:*:first:ring-border"
            >
              <NotebookCellView
                cell={cell}
                index={index}
                count={cells.length}
                chosen={chosen?.id === cell.id}
                editing={chosen?.id === cell.id && chosen.editing}
                running={doc.running === cell.id}
                busy={busy}
                completion={completion}
                actions={actions}
              />
              <AddLine last={index === cells.length - 1} onAdd={(kind) => add(kind, cell.id)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AddButtons({ onAdd }: { onAdd: (kind: NotebookCell["kind"]) => void }) {
  return (
    <div className="flex gap-1">
      <Button type="button" size="xs" variant="outline" onClick={() => onAdd("sql")}>
        <PlusIcon /> SQL
      </Button>
      <Button type="button" size="xs" variant="outline" onClick={() => onAdd("markdown")}>
        <PlusIcon /> Text
      </Button>
    </div>
  );
}

/** The room between two cells: a line with "+" shows when the pointer or the focus gets close. */
function AddLine({
  onAdd,
  last = false,
}: {
  onAdd: (kind: NotebookCell["kind"]) => void;
  /** Below everything: more room to find it. */
  last?: boolean;
}) {
  return (
    <div data-no-drag className={cn("group/add relative h-7", last && "h-16")}>
      <div className="absolute inset-x-0 top-0 flex h-7 items-center gap-2 opacity-0 transition-opacity duration-100 group-hover/add:opacity-100 focus-within:opacity-100">
        <span aria-hidden className="h-px flex-1 bg-primary/50" />
        <AddButtons onAdd={onAdd} />
        <span aria-hidden className="h-px flex-1 bg-primary/50" />
      </div>
    </div>
  );
}
