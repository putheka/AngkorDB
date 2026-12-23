import { create } from "zustand";

import { dirtyNotebooks, saveNotebook } from "@/features/notebook/notebookDocs";
import { useTabsStore } from "@/stores/tabs";

/** What is about to happen that would lose unsaved notebooks: "close this tab", "quit". */
export interface NotebookRequest {
  notebooks: { id: string; title: string }[];
  verb: string;
}

interface GuardState {
  request: NotebookRequest | null;
  ask: (request: NotebookRequest) => Promise<boolean>;
  answer: (go: boolean) => void;
}

let waiting: ((go: boolean) => void) | null = null;

export const useNotebookGuard = create<GuardState>()((set) => ({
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

/**
 * Before something that would lose unsaved notebooks: `true` at once with none, otherwise a
 * dialog (save, discard or stop). `true` means go ahead.
 */
export async function guardNotebooks(verb: string, only?: readonly string[]): Promise<boolean> {
  const notebooks = dirtyNotebooks(only);
  if (notebooks.length === 0) return true;
  return useNotebookGuard.getState().ask({ notebooks, verb });
}

/** Save every notebook of a request; `false` (with that tab in front) as soon as one isn't. */
export async function saveRequested(request: NotebookRequest): Promise<boolean> {
  for (const { id } of request.notebooks) {
    // A notebook that has to ask for a file name is brought forward first.
    useTabsStore.getState().activate(id);
    const saved = await saveNotebook(id);
    if (!saved.ok) return false;
  }
  return true;
}
