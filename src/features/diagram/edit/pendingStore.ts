import { create } from "zustand";

import { useTabsStore } from "@/stores/tabs";

interface PendingState {
  /** Diagram tab id → how many changes are waiting to be applied in it. */
  byTab: Record<string, number>;
  set: (tabId: string, count: number) => void;
}

/** What each open diagram has pending, so closing the tab or quitting can ask first (ANG-112). */
export const usePendingDiagrams = create<PendingState>()((set) => ({
  byTab: {},
  set: (tabId, count) =>
    set((state) => {
      const rest = Object.fromEntries(Object.entries(state.byTab).filter(([id]) => id !== tabId));
      return { byTab: count > 0 ? { ...rest, [tabId]: count } : rest };
    }),
}));

/** The tab id of a schema's diagram. */
export const diagramTabId = (schema: string) => `diagram:${schema}`;

export interface DiagramRequest {
  /** The diagrams that would lose changes: `[schema, count]`. */
  diagrams: [string, number][];
  /** What is about to happen: "close this tab", "quit". */
  verb: string;
}

interface GuardState {
  request: DiagramRequest | null;
  ask: (request: DiagramRequest) => Promise<boolean>;
  answer: (go: boolean) => void;
}

let waiting: ((go: boolean) => void) | null = null;

export const useDiagramGuard = create<GuardState>()((set) => ({
  request: null,
  ask: (request) =>
    new Promise((resolve) => {
      waiting?.(false);
      waiting = resolve;
      set({ request });
    }),
  answer: (go) => {
    const done = waiting;
    waiting = null;
    set({ request: null });
    done?.(go);
  },
}));

/** "3 changes to the diagram of public": for the dialog. */
export function describeDiagrams(diagrams: readonly [string, number][]): string {
  return diagrams
    .map(([schema, n]) => `${n} change${n === 1 ? "" : "s"} to the diagram of ${schema}`)
    .join(" · ");
}

/**
 * Before something that would throw the diagram's pending changes away: `true` at once when
 * there are none, otherwise a dialog; `true` means go ahead (the changes are lost).
 */
export async function guardDiagrams(verb: string, only?: readonly string[]): Promise<boolean> {
  const pending = usePendingDiagrams.getState().byTab;
  const open = new Set(useTabsStore.getState().tabs.map((t) => t.id));
  const diagrams = Object.entries(pending).filter(
    ([id]) => open.has(id) && (!only || only.includes(id)),
  );
  if (diagrams.length === 0) return true;
  return useDiagramGuard
    .getState()
    .ask({ diagrams: diagrams.map(([id, n]) => [id.slice("diagram:".length), n]), verb });
}
