import { create } from "zustand";

import type { ExplorerDialog } from "@/features/explorer/ObjectDialogs";

interface ObjectDialogState {
  /** The dialog the explorer asked for and the connection it is about, which never changes. */
  shown: { connectionId: string; dialog: ExplorerDialog } | null;
  open: (connectionId: string, dialog: ExplorerDialog) => void;
  close: () => void;
}

export const useObjectDialog = create<ObjectDialogState>()((set) => ({
  shown: null,
  open: (connectionId, dialog) => set({ shown: { connectionId, dialog } }),
  close: () => set({ shown: null }),
}));
