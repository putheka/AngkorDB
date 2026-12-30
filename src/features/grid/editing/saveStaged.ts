import { useChangesStore } from "@/features/grid/editing/changeStore";
import { EMPTY_CHANGES, toTableChanges } from "@/features/grid/editing/changes";
import { describeSaved } from "@/features/grid/editing/describeSaved";
import { undoLastSave } from "@/features/grid/editing/undoLastSave";
import { refreshData } from "@/features/grid/useTableData";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useLastSave } from "@/stores/lastSave";
import type { TableTab } from "@/stores/tabs";

/**
 * Write everything staged for a tab in one transaction. The rows are read again first and only
 * then is the staged copy dropped, so the grid never flashes the old values. If the write fails
 * nothing was written and the staged edits stay, so they can be fixed and tried again.
 */
export async function saveStaged(connectionId: string, tab: TableTab) {
  // Read at the last moment: ⌘S may have just closed a cell editor.
  const staged = useChangesStore.getState().byTab[tab.id] ?? EMPTY_CHANGES;
  const result = await commands.applyChanges(
    connectionId,
    tab.schema,
    tab.name,
    toTableChanges(staged),
  );
  await refreshData(connectionId);
  useChangesStore.getState().discard(tab.id);
  const { title, description } = describeSaved(result);
  const { undo } = result;
  const undoable = undo.updated.length + undo.inserted.length + undo.deleted.length > 0;
  useLastSave.getState().set(
    undoable
      ? {
          connectionId,
          database: useCurrentDatabase.getState().byConnection[connectionId] ?? null,
          schema: tab.schema,
          name: tab.name,
          objectKind: tab.objectKind,
          undo,
        }
      : null,
  );
  notify(title, {
    description,
    id: "saved",
    action: undoable
      ? { label: "Undo", onClick: () => void undoLastSave(connectionId) }
      : undefined,
  });
  return result;
}
