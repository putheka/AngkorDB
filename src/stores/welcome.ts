import { create } from "zustand";

import type { ConnectionConfig } from "@/bindings";

/** The dialogs about saved connections. They open over whatever is on screen, from any screen. */
interface WelcomeState {
  /** `"new"` = create, a connection = edit that one, `null` = closed. */
  dialog: "new" | ConnectionConfig | null;
  deleting: ConnectionConfig | null;
  /** Why the last duplicate or delete failed. */
  problem: string | null;
  requestNewConnection: () => void;
  edit: (connection: ConnectionConfig) => void;
  askDelete: (connection: ConnectionConfig) => void;
  setProblem: (problem: string | null) => void;
  done: () => void;
}

export const useWelcome = create<WelcomeState>()((set) => ({
  dialog: null,
  deleting: null,
  problem: null,
  requestNewConnection: () => set({ dialog: "new" }),
  edit: (dialog) => set({ dialog }),
  askDelete: (deleting) => set({ deleting }),
  setProblem: (problem) => set({ problem }),
  done: () => set({ dialog: null, deleting: null }),
}));
