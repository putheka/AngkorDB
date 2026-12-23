import { create } from "zustand";

import { emptyNotebook, serializeNotebook, type Notebook } from "@/features/notebook/notebookFile";
import { chooseNotebookPath, openNotebookAt, saveNotebookAt } from "@/features/notebook/notebookIo";
import type { ConnectionConfig } from "@/bindings";
import { connectionsKey } from "@/features/connections/useConnections";
import { commands } from "@/lib/ipc";
import { errorMessage } from "@/lib/errors";
import { queryClient } from "@/lib/queryClient";
import { useSessionStore } from "@/stores/session";
import { tabTitle, useTabsStore } from "@/stores/tabs";

/** One open notebook tab: what is in it, and what the file on disk holds. */
export interface NotebookDoc {
  status: "loading" | "ready" | "error";
  /** Why the file could not be opened. */
  error: string | null;
  notebook: Notebook;
  /** The text of the file as it was last read or written; "unsaved" is the difference. */
  savedText: string;
  dirty: boolean;
  /** Damaged parts of the file that were left out when it was opened. */
  notice: string | null;
  /** The cell that is running now. */
  running: string | null;
  saving: boolean;
  /** Why the last save failed. */
  saveError: string | null;
}

const EMPTY = emptyNotebook();
const blank = (): NotebookDoc => ({
  status: "loading",
  error: null,
  notebook: EMPTY,
  savedText: "",
  dirty: false,
  notice: null,
  running: null,
  saving: false,
  saveError: null,
});

interface DocsState {
  docs: Record<string, NotebookDoc>;
  /** Read the file of a tab into the store (once). */
  load: (tabId: string, path: string) => Promise<void>;
  /** A new empty notebook for a tab that has none. */
  create: (tabId: string) => void;
  /** Change the notebook with a pure edit; the unsaved mark follows. */
  edit: (tabId: string, change: (notebook: Notebook) => Notebook) => void;
  patch: (tabId: string, patch: Partial<NotebookDoc>) => void;
  drop: (tabIds: readonly string[]) => void;
}

export const useNotebookDocs = create<DocsState>()((set, get) => ({
  docs: {},

  load: async (tabId, path) => {
    if (get().docs[tabId]) return;
    set((s) => ({ docs: { ...s.docs, [tabId]: blank() } }));
    const opened = await openNotebookAt(path);
    // The tab may have been closed while the file was read.
    if (!get().docs[tabId]) return;
    if (!opened.ok) {
      get().patch(tabId, { status: "error", error: opened.error });
      return;
    }
    const left = [
      opened.skippedCells > 0
        ? `${opened.skippedCells} damaged cell${opened.skippedCells === 1 ? " was" : "s were"} left out`
        : null,
      opened.droppedResults > 0
        ? `${opened.droppedResults} damaged saved result${opened.droppedResults === 1 ? " was" : "s were"} left out`
        : null,
    ].filter((part): part is string => part !== null);
    get().patch(tabId, {
      status: "ready",
      notebook: opened.notebook,
      savedText: serializeNotebook(opened.notebook),
      // What was left out is gone from the notebook, so saving would make that permanent.
      dirty: left.length > 0,
      notice:
        left.length > 0
          ? `${left.join(", ")}. Saving the notebook removes them from the file.`
          : null,
    });
  },

  create: (tabId) => {
    if (get().docs[tabId]) return;
    const notebook = emptyNotebook();
    // Nothing typed yet: closing it asks nothing.
    set((s) => ({
      docs: {
        ...s.docs,
        [tabId]: { ...blank(), status: "ready", notebook, savedText: serializeNotebook(notebook) },
      },
    }));
  },

  edit: (tabId, change) =>
    set((s) => {
      const doc = s.docs[tabId];
      if (!doc || doc.status !== "ready") return s;
      const notebook = change(doc.notebook);
      if (notebook === doc.notebook) return s;
      return {
        docs: {
          ...s.docs,
          [tabId]: { ...doc, notebook, dirty: serializeNotebook(notebook) !== doc.savedText },
        },
      };
    }),

  patch: (tabId, patch) =>
    set((s) => {
      const doc = s.docs[tabId];
      return doc ? { docs: { ...s.docs, [tabId]: { ...doc, ...patch } } } : s;
    }),

  drop: (tabIds) =>
    set((s) => ({
      docs: Object.fromEntries(Object.entries(s.docs).filter(([id]) => !tabIds.includes(id))),
    })),
}));

function connectionHint(): Notebook["connection"] {
  const id = useSessionStore.getState().activeConnectionId;
  const connections = queryClient.getQueryData<ConnectionConfig[]>(connectionsKey) ?? [];
  const connection = connections.find((c) => c.id === id);
  return connection ? { name: connection.name, database: connection.database } : null;
}

/**
 * Save a notebook tab: to its file, or, with no file yet (or `saveAs`), to one the person
 * picks. `false` when they cancel or the write fails (`error` says why).
 */
export async function saveNotebook(
  tabId: string,
  saveAs = false,
): Promise<{ ok: true } | { ok: false; error: string | null }> {
  const docs = useNotebookDocs.getState();
  const doc = docs.docs[tabId];
  const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
  if (!doc || doc.status !== "ready" || tab?.kind !== "notebook" || doc.saving) {
    return { ok: false, error: null };
  }
  let path = tab.path;
  if (path === null || saveAs) {
    path = await chooseNotebookPath(doc.notebook.title);
    if (path === null) return { ok: false, error: null };
  }
  // The hint names the connection the notebook is saved from, to pick it again later.
  const hint = connectionHint();
  if (hint) docs.edit(tabId, (n) => ({ ...n, connection: hint }));
  const notebook = useNotebookDocs.getState().docs[tabId]?.notebook ?? doc.notebook;
  docs.patch(tabId, { saving: true, saveError: null });
  try {
    await saveNotebookAt(path, notebook);
    const current = useNotebookDocs.getState().docs[tabId];
    // Edits made while the file was being written stay unsaved.
    useNotebookDocs.getState().patch(tabId, {
      saving: false,
      savedText: serializeNotebook(notebook),
      dirty: current ? current.notebook !== notebook : false,
      notice: null,
      saveError: null,
    });
    if (tab.path !== path) useTabsStore.getState().setNotebookPath(tabId, path);
    return { ok: true };
  } catch (e) {
    const message = errorMessage(e);
    useNotebookDocs.getState().patch(tabId, { saving: false, saveError: message });
    return { ok: false, error: message };
  }
}

/** The open notebook tabs with unsaved changes; `only` limits it to some tabs. */
export function dirtyNotebooks(only?: readonly string[]): { id: string; title: string }[] {
  const { docs } = useNotebookDocs.getState();
  return useTabsStore
    .getState()
    .tabs.flatMap((tab) =>
      tab.kind === "notebook" && docs[tab.id]?.dirty && (!only || only.includes(tab.id))
        ? [{ id: tab.id, title: tabTitle(tab) }]
        : [],
    );
}

/** How many open notebooks have unsaved changes, for telling the native side. */
export const useDirtyNotebookCount = () =>
  useNotebookDocs((s) => Object.values(s.docs).filter((d) => d.dirty).length);

// A closed tab takes its notebook with it, and the connection its cells ran on is closed.
useTabsStore.subscribe((state) => {
  const open = new Set(state.tabs.map((t) => t.id));
  const { docs } = useNotebookDocs.getState();
  const gone = Object.keys(docs).filter((id) => !open.has(id));
  if (gone.length === 0) return;
  useNotebookDocs.getState().drop(gone);
  const connectionId = useSessionStore.getState().activeConnectionId;
  if (connectionId) {
    for (const tabId of gone) {
      void commands.closeQueryTab(connectionId, tabId).catch(() => undefined);
    }
  }
});
