import { useState } from "react";

import { changesOf } from "@/features/diagram/edit/diagramEdits";
import {
  approvalLines,
  failureText,
  positionsAfterApply,
} from "@/features/diagram/edit/applySupport";
import type { DiagramEdit } from "@/features/diagram/edit/useDiagramEdit";
import type { Card, Point } from "@/features/diagram/layout";
import { useDiagramPositions } from "@/features/diagram/positionsStore";
import { refreshData } from "@/features/grid/useTableData";
import { useWriteApproval } from "@/features/safety/approval";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";

export interface DiagramApply {
  /** Ask (as the connection's safe mode says), then run the pending changes in one transaction. */
  run: () => Promise<void>;
  applying: boolean;
  /**
   * The last try that failed, while the pending changes are still the ones it ran: which
   * statement (`null` when it didn't get as far as one), and what to say.
   */
  failure: { index: number | null; message: string } | null;
}

/**
 * Applying the pending changes of a diagram (ANG-112). What runs is exactly the statements the
 * review shows. After success the schema is read again, the cards stay where they are and the
 * list is empty; after a failure nothing changed and the list is kept to be fixed.
 */
export function useApplyDiagram({
  connectionId,
  diagramId,
  edit,
  cards,
  positions,
}: {
  connectionId: string;
  /** What the places of the cards are kept under. */
  diagramId: string;
  edit: DiagramEdit;
  cards: readonly Card[];
  /** Where the cards are on the canvas now, by id. */
  positions: () => ReadonlyMap<string, Point>;
}): DiagramApply {
  const { approve, name } = useWriteApproval(connectionId);
  const [applying, setApplying] = useState(false);
  const [failed, setFailed] = useState<{
    script: string;
    index: number | null;
    message: string;
  } | null>(null);

  const run = async () => {
    const built = edit.built;
    if (applying || !built.ok || built.statements.length === 0) return;
    const statements = built.statements.map((s) => s.sql);
    const script = built.sql;
    setFailed(null);
    try {
      const approved = await approve({
        title: `Change the tables of ${name}?`,
        ruinous: built.statements.some((s) => s.destructive),
        lines: approvalLines(
          changesOf(edit.list),
          statements.length,
          built.statements.some((s) => s.destructive),
        ),
        confirm: `Change ${name}`,
        reason: `change the tables of ${name}`,
      });
      if (!approved) return;
      setApplying(true);
      const result = await commands.applyDiagramChanges(connectionId, statements);
      if (result.failed) {
        setFailed({
          script,
          index: result.failed.index,
          message: failureText(
            result.failed.index,
            statements.length,
            errorMessage(result.failed.error),
          ),
        });
        return;
      }
      // Keep every card where it is on screen; the tables are read again under their new names.
      useDiagramPositions
        .getState()
        .save(diagramId, positionsAfterApply(positions(), cards, edit.marks));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["schema", connectionId] }),
        queryClient.invalidateQueries({ queryKey: ["schemaDiagram", connectionId] }),
        refreshData(connectionId),
      ]);
      edit.discard();
      notify(
        `Applied ${statements.length === 1 ? "1 change" : `${statements.length} changes`} to ${name}`,
      );
    } catch (error) {
      setFailed({ script, index: null, message: errorMessage(error) });
    } finally {
      setApplying(false);
    }
  };

  return {
    run,
    applying,
    failure:
      failed && failed.script === edit.built.sql
        ? { index: failed.index, message: failed.message }
        : null,
  };
}
