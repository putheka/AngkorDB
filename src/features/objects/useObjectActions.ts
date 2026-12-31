import type { DbObject } from "@/bindings";
import { useConnections } from "@/features/connections/useConnections";
import { showInDiagram } from "@/features/diagram/focus";
import { useTableViews } from "@/features/grid/tableViews";
import {
  actionsFor,
  type ObjectActionId,
  type ObjectActionItem,
} from "@/features/objects/objectActions";
import { openQueryWith, queryFor } from "@/features/palette/openObject";
import { openSavedQuery } from "@/features/query/history/openSavedQuery";
import { isPinned, togglePin } from "@/features/sidebar/pinList";
import { usePins } from "@/features/sidebar/pins";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { copyAndNotify } from "@/lib/notify";
import { qualifiedName } from "@/lib/sql";
import { useCompareDialog } from "@/stores/compareDialog";
import { useGenerateDialog } from "@/stores/generateDialog";
import { useHalves } from "@/features/tabs/halvesStore";
import { openTableBeside } from "@/features/tabs/splitTabs";
import { useImportDialog } from "@/stores/importDialog";
import { useLayoutStore } from "@/stores/layout";
import { useObjectDialog } from "@/stores/objectDialog";
import { useSessionStore } from "@/stores/session";
import { tableTabId, useTabsStore } from "@/stores/tabs";

/** The SQL that defines a function or view, in a query tab to read and edit. */
export async function openDefinition(connectionId: string, object: DbObject): Promise<void> {
  const { kind, schema, name, oid } = object;
  const definition = await commands.objectDefinition(connectionId, kind, schema, name, oid);
  // Another connection may have come to the front meanwhile: this SQL is not for it.
  if (useSessionStore.getState().activeConnectionId === connectionId) {
    openSavedQuery(definition.sql);
  }
}

/**
 * What can be done with an object, and doing it. What changes or removes something only opens its
 * dialog, which asks. `onProblem` hears why something did not work.
 */
export function useObjectActions(
  connectionId: string,
  onProblem: (message: string) => void,
): {
  actionsOf: (object: DbObject) => ObjectActionItem[];
  run: (id: ObjectActionId, object: DbObject) => void;
} {
  const { data: connections = [] } = useConnections();
  const { pins, setPins } = usePins(connectionId);
  const writable = connections.find((c) => c.id === connectionId)?.safeMode !== "read-only";

  // The menu asks for its actions when it is drawn: this is up to date by then.
  const room = useHalves((s) => s.fits);
  const besideTab = useTabsStore((s) => s.activeId !== null) && room;

  const run = (id: ObjectActionId, object: DbObject) => {
    const { schema, name, kind } = object;
    const table = { schema, table: name };
    const dialog = useObjectDialog.getState();
    const open = () => {
      useTabsStore.getState().openTable({ schema, name, kind }, true);
      useLayoutStore.getState().closeDrawer();
    };
    switch (id) {
      case "open":
        return open();
      case "beside":
        openTableBeside(object);
        return useLayoutStore.getState().closeDrawer();
      case "structure":
        open();
        return useTableViews.getState().update(tableTabId(schema, name), { mode: "structure" });
      case "pin":
        return setPins(togglePin(pins, { schema, name, kind }));
      case "diagram":
        return showInDiagram(schema, name);
      case "query":
        return openQueryWith(queryFor(object));
      case "compare":
        return useCompareDialog.getState().open(table);
      case "definition":
        return void openDefinition(connectionId, object).catch((error: unknown) =>
          onProblem(errorMessage(error)),
        );
      case "details":
        return dialog.open(connectionId, { kind: "details", object });
      case "copyName":
        return copyAndNotify(name, name);
      case "copyFullName":
        return copyAndNotify(qualifiedName(schema, name), qualifiedName(schema, name));
      case "export":
        return dialog.open(connectionId, { kind: "export", object });
      case "import":
        return useImportDialog.getState().open(table);
      case "generate":
        return useGenerateDialog.getState().open(table);
      case "refresh":
      case "rename":
      case "truncate":
      case "drop":
        return dialog.open(connectionId, { kind: "action", action: id, object });
    }
  };
  return {
    actionsOf: (object) =>
      actionsFor(object, { writable, pinned: isPinned(pins, object), besideTab }),
    run,
  };
}
