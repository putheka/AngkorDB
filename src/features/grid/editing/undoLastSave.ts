import { useChangesStore } from "@/features/grid/editing/changeStore";
import { describeUndo, planUndo, undoRefs } from "@/features/grid/editing/undoSave";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { useShortcut } from "@/features/shortcuts/registry";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { notify } from "@/lib/notify";
import { queryClient } from "@/lib/queryClient";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useLastSave } from "@/stores/lastSave";
import { tableTabId, useTabsStore } from "@/stores/tabs";

const databaseOf = (connectionId: string) =>
  useCurrentDatabase.getState().byConnection[connectionId] ?? null;

let working = false;

/**
 * Put the edits that take the last save back into its table, as edits that are not saved yet
 * (ANG-188). It never writes: Save does, and asks as it always does.
 */
export async function undoLastSave(connectionId: string): Promise<void> {
  const { last } = useLastSave.getState();
  if (!last || last.connectionId !== connectionId || working) return;
  if (last.database !== databaseOf(connectionId)) return;
  working = true;
  const { schema, name, undo } = last;
  try {
    const [current, described] = await Promise.all([
      commands.currentRows(connectionId, schema, name, undoRefs(undo)),
      queryClient.fetchQuery({
        queryKey: ["schema", connectionId, "describe", schema, name],
        queryFn: () => commands.describeTable(connectionId, schema, name),
        staleTime: 30_000,
      }),
    ]);
    // A save made meanwhile is the last one now.
    if (useLastSave.getState().last !== last) return;
    // The tab first: edits of a table without one are dropped.
    useTabsStore.getState().openTable({ schema, name, kind: last.objectKind }, true);
    const tabId = tableTabId(schema, name);
    const staged = useChangesStore.getState().byTab[tabId];
    const plan = planUndo(
      undo,
      current,
      described.columns,
      staged ?? { updates: {}, inserts: [], deletes: {} },
      () => crypto.randomUUID(),
    );
    if (plan.rows > 0) useChangesStore.getState().change(tabId, () => plan.changes);
    useLastSave.getState().set(null);
    const { title, description } = describeUndo(plan, undo, shortcutLabel("table.save"));
    notify(title, { description, id: "saved" });
  } catch (error) {
    notify("The save could not be undone", {
      description: errorMessage(error),
      failed: true,
      id: "saved",
    });
  } finally {
    working = false;
  }
}

/** Edit ▸ Undo Last Save, for as long as there is one to undo on this connection. */
export function useUndoLastSave(connectionId: string) {
  const database = useCurrentDatabase((s) => s.byConnection[connectionId] ?? null);
  const enabled = useLastSave(
    ({ last }) => last?.connectionId === connectionId && last.database === database,
  );
  useShortcut("edit.undoSave", () => void undoLastSave(connectionId), { enabled });
}
