import { create } from "zustand";

import type { ObjectKind, UndoData } from "@/bindings";

/** The last save of grid edits, to take it back. In memory only, and only until the next one. */
export interface LastSave {
  connectionId: string;
  /** The database it was in: a table of the same name in another one is another table. */
  database: string | null;
  schema: string;
  name: string;
  objectKind: ObjectKind;
  undo: UndoData;
}

interface LastSaveState {
  last: LastSave | null;
  set: (last: LastSave | null) => void;
}

export const useLastSave = create<LastSaveState>()((set) => ({
  last: null,
  set: (last) => set({ last }),
}));
