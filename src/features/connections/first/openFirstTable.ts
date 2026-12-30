import { firstTable } from "@/features/connections/first/pasted";
import { commands } from "@/lib/ipc";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

/** Schemas looked through for a first table; `public` comes first. */
const SCHEMAS = 5;

/**
 * Show rows right after the first connection: the largest table. Only while that connection is in
 * front with nothing open; a database without tables simply opens empty.
 */
export async function openFirstTable(connectionId: string) {
  const untouched = () =>
    useSessionStore.getState().activeConnectionId === connectionId &&
    useTabsStore.getState().tabs.length === 0;
  if (!untouched()) return;
  try {
    const schemas = (await commands.listSchemas(connectionId, false))
      .map((s) => s.name)
      .sort((a, b) => Number(b === "public") - Number(a === "public"));
    for (const schema of schemas.slice(0, SCHEMAS)) {
      const table = firstTable(await commands.listObjects(connectionId, schema));
      if (!table) continue;
      if (untouched()) useTabsStore.getState().openTable(table);
      return;
    }
  } catch {
    // The explorer reads the same lists and says what is wrong.
  }
}
