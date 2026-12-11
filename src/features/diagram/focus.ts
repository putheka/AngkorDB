import { create } from "zustand";

import { useTabsStore } from "@/stores/tabs";

/**
 * A table the diagram should center on once it is drawn (ANG-94). Kept here, not in the tab,
 * because the diagram may still be reading the schema when it is asked.
 */
interface DiagramFocus {
  pending: { schema: string; table: string } | null;
}

export const useDiagramFocus = create<DiagramFocus>()(() => ({ pending: null }));

/** Open the diagram of `schema` (or bring it forward) centered on `table`. */
export function showInDiagram(schema: string, table: string) {
  useDiagramFocus.setState({ pending: { schema, table } });
  useTabsStore.getState().openDiagram(schema);
}
